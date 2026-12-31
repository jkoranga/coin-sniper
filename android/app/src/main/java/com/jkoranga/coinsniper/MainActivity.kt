package com.jkoranga.coinsniper

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.app.DownloadManager
import android.graphics.Bitmap
import android.graphics.Color
import android.media.MediaScannerConnection
import android.media.RingtoneManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.provider.MediaStore
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.jkoranga.coinsniper.databinding.ActivityMainBinding
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var alertPrefs: AlertPreferences
    private lateinit var offlineCache: OfflineCacheStore
    private lateinit var marketApiBridge: MarketApiBridge
    private val mainHandler = Handler(Looper.getMainLooper())

    private var webViewInitialized = false
    private var keepScreenOn = true
    private var lastBackPressMillis = 0L
    private var pageErrorOccurred = false
    private var authDialog: Dialog? = null
    private var authWebView: WebView? = null
    private data class PendingDeepLink(
        val symbol: String,
        val tf: String,
        val pattern: String,
        val side: String,
        val changePct: Double?,
        val time: Long
    ) {
        fun toJsonString(): String = org.json.JSONObject().apply {
            put("symbol", symbol)
            put("tf", tf)
            put("pattern", pattern)
            put("side", side)
            if (changePct != null && changePct.isFinite()) put("changePct", changePct)
            put("time", time)
        }.toString()
    }

    private var pendingDeepLink: PendingDeepLink? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            callback.onReceiveValue(null)
            return@registerForActivityResult
        }
        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i).uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }
        callback.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }

    private val appHost: String by lazy {
        Uri.parse(AppConfig.webAppUrl).host?.lowercase().orEmpty()
    }

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            alertPrefs.alertsEnabled = true
            applyBackgroundScanState()
            Toast.makeText(this, "Background alerts enabled", Toast.LENGTH_SHORT).show()
        } else {
            alertPrefs.alertsEnabled = false
            Toast.makeText(this, "Notification permission denied", Toast.LENGTH_LONG).show()
        }
    }

    private val ringtonePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val uri: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                result.data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                result.data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI)
            }
            if (uri != null) {
                val title = runCatching { RingtoneManager.getRingtone(this, uri)?.getTitle(this) }.getOrNull() ?: "Custom Tone"
                alertPrefs.alertTone = AlertTone.CUSTOM
                alertPrefs.customToneUri = uri.toString()
                alertPrefs.customToneTitle = title
                AlertNotifier.ensureChannels(this)
                AlertNotifier.previewTone(this, AlertTone.CUSTOM, uri)
                if (webViewInitialized) {
                    val safeTitle = org.json.JSONObject.quote(title)
                    binding.webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('coinsniper:custom-tone',{detail:{title:$safeTitle}}));",
                        null
                    )
                }
                Toast.makeText(this, "Alert tone set: $title", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private val slowLoadRunnable = Runnable {
        if (binding.layoutLoading.visibility == View.VISIBLE) {
            binding.layoutSlowActions.visibility = View.VISIBLE
            binding.tvLoadingStatus.text = "Still loading scanner…"
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        alertPrefs = AlertPreferences(this)
        offlineCache = OfflineCacheStore(this)
        marketApiBridge = MarketApiBridge(this)

        // First-launch Consent & Notice gate (strictly required before using app)
        if (!alertPrefs.consentAccepted || alertPrefs.consentVersion < AlertPreferences.CURRENT_CONSENT_VERSION) {
            startActivity(Intent(this, ConsentActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
            })
            finish()
            return
        }

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        applySystemBarInsets()
        applyKeepScreenOn(true)
        extractDeepLink(intent)

        binding.btnAlerts.setOnClickListener { showAlertsDialog() }
        binding.btnReload.setOnClickListener { reloadScanner() }
        binding.btnBannerRetry.setOnClickListener { reloadScanner() }
        binding.btnRetry.setOnClickListener { reloadScanner() }
        binding.btnSlowRetry.setOnClickListener { reloadScanner() }
        binding.btnOpenBrowser.setOnClickListener { openExternalUri(Uri.parse(AppConfig.webAppUrl)) }

        binding.btnReload.setOnLongClickListener {
            showQuickMenu()
            true
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (authDialog?.isShowing == true) {
                    if (authWebView?.canGoBack() == true) authWebView?.goBack() else closeAuthDialog()
                    return
                }
                // Close open chart/signal details or any modal first so Back returns cleanly to the pattern list
                if (webViewInitialized) {
                    binding.webView.evaluateJavascript(
                        "(function(){" +
                            "var sel='[data-chart-close], .signal-detail-screen .result-card-close, [aria-label=\"Close details\"], [aria-label=\"Close\"], [aria-label^=\"Close \"], .modal-close, .result-card-close';" +
                            "var list=document.querySelectorAll(sel);" +
                            "for(var i=list.length-1;i>=0;i--){" +
                            "  var el=list[i]; if(el.offsetParent!==null){ el.click(); return 'closed'; }" +
                            "}" +
                            "return 'none';" +
                            "})()"
                    ) { result ->
                        val res = result?.trim('"') ?: "none"
                        if (res == "none") {
                            if (binding.webView.canGoBack()) {
                                binding.webView.goBack()
                            } else {
                                handleDoubleBackExit()
                            }
                        }
                    }
                    return
                }
                handleDoubleBackExit()
            }
        })

        registerNetworkObserver()
        AdConfig.requestUmpConsentIfNeeded(this) {
            initAndLoadScanner()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractDeepLink(intent)
        deliverPendingDeepLinkIfReady()
    }

    private fun normalizeChartTimeframe(raw: String?): String = when (raw?.trim()?.lowercase()) {
        "1", "1m" -> "1m"
        "3", "3m" -> "3m"
        "5", "5m" -> "5m"
        "15", "15m" -> "15m"
        "30", "30m" -> "30m"
        "60", "1h" -> "1h"
        "240", "4h" -> "4h"
        "d", "1d", "day" -> "1d"
        else -> "15m"
    }

    private fun extractDeepLink(intent: Intent?) {
        if (intent == null) return
        val extraSym = intent.getStringExtra(AppConfig.EXTRA_CHART_SYMBOL)
        if (!extraSym.isNullOrBlank()) {
            val sideRaw = intent.getStringExtra(AppConfig.EXTRA_CHART_SIDE) ?: "bull"
            val hasPct = intent.hasExtra(AppConfig.EXTRA_CHART_CHANGE_PCT)
            pendingDeepLink = PendingDeepLink(
                symbol = extraSym.trim().uppercase(),
                tf = normalizeChartTimeframe(intent.getStringExtra(AppConfig.EXTRA_CHART_TF)),
                pattern = intent.getStringExtra(AppConfig.EXTRA_CHART_PATTERN).orEmpty().ifBlank { "Signal Alert" },
                side = if (sideRaw.equals("bear", true) || sideRaw.equals("sell", true) || sideRaw.equals("down", true)) "bear" else "bull",
                changePct = if (hasPct) intent.getDoubleExtra(AppConfig.EXTRA_CHART_CHANGE_PCT, 0.0) else null,
                time = intent.getLongExtra(AppConfig.EXTRA_CHART_TIME, System.currentTimeMillis())
            )
            return
        }
        val data = intent.data
        if (data?.scheme == "coinsniper" && data.host == "chart") {
            val sym = data.getQueryParameter("symbol")
            if (!sym.isNullOrBlank()) {
                val sideRaw = data.getQueryParameter("side") ?: "bull"
                val pct = data.getQueryParameter("changePct")?.toDoubleOrNull()
                val time = data.getQueryParameter("time")?.toLongOrNull() ?: System.currentTimeMillis()
                pendingDeepLink = PendingDeepLink(
                    symbol = sym.trim().uppercase(),
                    tf = normalizeChartTimeframe(data.getQueryParameter("tf")),
                    pattern = data.getQueryParameter("pattern").orEmpty().ifBlank { "Signal Alert" },
                    side = if (sideRaw.equals("bear", true) || sideRaw.equals("sell", true) || sideRaw.equals("down", true)) "bear" else "bull",
                    changePct = pct,
                    time = time
                )
            }
        }
    }

    private fun deliverPendingDeepLinkIfReady() {
        val link = pendingDeepLink ?: return
        if (!webViewInitialized) return

        val jsonLiteral = link.toJsonString()
        // Keep pendingDeepLink queued until React confirms __COINS_SNIPER_READY (or consumes via bridge)
        val js = """
            (function(){
              var payload = $jsonLiteral;
              window.__COINS_SNIPER_DEEPLINK = payload;
              if (window.__COINS_SNIPER_READY) {
                window.dispatchEvent(new CustomEvent('coinsniper:open-chart', { detail: payload }));
                return 'dispatched';
              }
              return 'queued';
            })();
        """.trimIndent()
        binding.webView.post {
            binding.webView.evaluateJavascript(js) { res ->
                if (res != null && res.contains("dispatched")) {
                    pendingDeepLink = null
                }
            }
        }
    }

    private fun handleDoubleBackExit() {
        val now = System.currentTimeMillis()
        if (now - lastBackPressMillis < 2000L) {
            finish()
        } else {
            lastBackPressMillis = now
            Toast.makeText(this, "Press back again to exit", Toast.LENGTH_SHORT).show()
        }
    }

    private fun applySystemBarInsets() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, binding.root).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            windowInsets
        }
        ViewCompat.requestApplyInsets(binding.root)
    }

    private fun initAndLoadScanner() {
        if (!webViewInitialized) {
            setupWebView()
            webViewInitialized = true
            loadScannerUrl()
        }
        updateOfflineBanner()
    }

    private fun registerNetworkObserver() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                mainHandler.post { binding.bannerOffline.visibility = View.GONE }
            }

            override fun onLost(network: Network) {
                mainHandler.post { updateOfflineBanner() }
            }
        }
        runCatching {
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        }
    }

    private fun updateOfflineBanner() {
        if (!isNetworkAvailable()) {
            val ts = offlineCache.getLastSyncFormatted()
            binding.tvOfflineBanner.text = "Offline · Cached snapshot ($ts)"
            binding.bannerOffline.visibility = View.VISIBLE
        } else {
            binding.bannerOffline.visibility = View.GONE
        }
    }

    override fun onResume() {
        super.onResume()
        if (webViewInitialized) {
            binding.webView.onResume()
            updateOfflineBanner()
        }
    }

    override fun onPause() {
        if (webViewInitialized) {
            binding.webView.onPause()
            CookieManager.getInstance().flush()
        }
        super.onPause()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(slowLoadRunnable)
        AlertNotifier.stopPreviewTone()
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        closeAuthDialog()
        networkCallback?.let { cb ->
            runCatching {
                (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(cb)
            }
        }
        if (webViewInitialized) {
            binding.webView.destroy()
        }
        super.onDestroy()
    }

    private fun buildCleanUserAgent(defaultUa: String): String =
        defaultUa
            .replace(Regex(";\\s*wv\\b"), "")
            .replace(Regex("\\bVersion/\\d+(?:\\.\\d+)*\\s*"), "")
            .replace(Regex("\\s{2,}"), " ")
            .trim()

    @Suppress("DEPRECATION")
    @SuppressLint("SetJavaScriptEnabled")
    private fun configureCommonSettings(settings: WebSettings) {
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            setSupportMultipleWindows(true)
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            javaScriptCanOpenWindowsAutomatically = true
            userAgentString = buildCleanUserAgent(userAgentString)
        }
    }

    @SuppressLint("JavascriptInterface")
    private fun setupWebView() {
        val webView = binding.webView
        webView.setBackgroundColor(Color.parseColor("#070B10"))
        webView.isVerticalScrollBarEnabled = true
        webView.isHorizontalScrollBarEnabled = false
        webView.overScrollMode = View.OVER_SCROLL_NEVER

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        configureCommonSettings(webView.settings)
        webView.addJavascriptInterface(NativeBridge(), "CoinsSniperNative")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress in 1..99) {
                    binding.progressBar.visibility = View.VISIBLE
                    binding.progressBar.progress = newProgress
                    if (binding.layoutLoading.visibility == View.VISIBLE) {
                        binding.tvLoadingStatus.text = "Loading scanner… $newProgress%"
                    }
                } else {
                    binding.progressBar.visibility = View.GONE
                    if (!pageErrorOccurred) hideLoadingOverlay()
                }
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                openInAppAuthDialog(transport, resultMsg)
                return true
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                if (filePathCallback == null) return false

                val allowMultiple = fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                val openDocIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    // Use */* so .json backups reported as octet-stream/text-plain remain selectable on all OEMs
                    type = "*/*"
                    if (allowMultiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }

                return try {
                    fileChooserLauncher.launch(openDocIntent)
                    true
                } catch (_: ActivityNotFoundException) {
                    val fallback = fileChooserParams?.createIntent()
                    if (fallback != null) {
                        runCatching {
                            fileChooserLauncher.launch(fallback)
                            return true
                        }
                    }
                    this@MainActivity.filePathCallback = null
                    filePathCallback.onReceiveValue(null)
                    Toast.makeText(this@MainActivity, "No file picker found on device", Toast.LENGTH_SHORT).show()
                    false
                }
            }
        }

        webView.setDownloadListener { url, _, contentDisposition, mimeType, _ ->
            if (url.isNullOrBlank()) return@setDownloadListener
            val guessedName = URLUtil.guessFileName(url, contentDisposition, mimeType)
            if (url.startsWith("data:")) {
                handleDataUrlDownload(url, guessedName, mimeType)
                return@setDownloadListener
            }
            if (url.startsWith("http://") || url.startsWith("https://")) {
                runCatching {
                    val req = DownloadManager.Request(Uri.parse(url)).apply {
                        setMimeType(mimeType)
                        setTitle(guessedName)
                        setDescription("Downloading from Coins Sniper")
                        setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                        setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, guessedName)
                    }
                    val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                    dm.enqueue(req)
                    Toast.makeText(this@MainActivity, "Downloading: $guessedName", Toast.LENGTH_SHORT).show()
                }.onFailure {
                    Toast.makeText(this@MainActivity, "Download failed", Toast.LENGTH_SHORT).show()
                }
            } else {
                Toast.makeText(this@MainActivity, "Use app export button to save file", Toast.LENGTH_SHORT).show()
            }
        }

        webView.webViewClient = object : WebViewClient() {

            // ZERO VERCEL DEPENDENCY:
            // 1. Serves the bundled React/Vite dist/ directly from APK assets/web/
            // 2. Intercepts /api/delta-symbols and /api/delta-candles natively over direct public HTTPS
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val uri = request?.url ?: return null
                if (!request.method.equals("GET", ignoreCase = true)) return null
                if (!uri.host.equals(appHost, ignoreCase = true)) return null

                val rawPath = uri.path.orEmpty()

                if (rawPath.startsWith("/api/")) {
                    val (status, json) = when (rawPath) {
                        "/api/delta-symbols" -> marketApiBridge.fetchSymbolsJson()
                        "/api/delta-candles" -> {
                            val sym = uri.getQueryParameter("symbol").orEmpty()
                            val res = uri.getQueryParameter("resolution") ?: "15m"
                            val limit = uri.getQueryParameter("limit")?.toIntOrNull() ?: 60
                            marketApiBridge.fetchCandlesJson(sym, res, limit)
                        }
                        "/api/commodity-candles" -> marketApiBridge.unsupportedKeyedEndpoint("iTick commodities")
                        "/api/stock-candles" -> marketApiBridge.unsupportedKeyedEndpoint("Twelve Data stocks")
                        else -> 404 to "{\"error\":\"Endpoint not bundled\"}"
                    }
                    return WebResourceResponse(
                        "application/json",
                        "UTF-8",
                        status,
                        if (status in 200..299) "OK" else "Error",
                        mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-store"),
                        ByteArrayInputStream(json.toByteArray(Charsets.UTF_8))
                    )
                }

                val assetPath = when {
                    rawPath.isEmpty() || rawPath == "/" || rawPath == "/index.html" -> "web/index.html"
                    rawPath.startsWith("/assets/") ||
                        rawPath == "/favicon.svg" ||
                        rawPath == "/favicon.png" ||
                        rawPath == "/firebase-messaging-sw.js" -> "web$rawPath"
                    else -> return null
                }

                return try {
                    val stream = assets.open(assetPath)
                    val mime = guessMimeType(assetPath)
                    WebResourceResponse(mime, "UTF-8", stream).apply {
                        responseHeaders = mapOf(
                            "Access-Control-Allow-Origin" to "*",
                            "Cache-Control" to if (assetPath.startsWith("web/assets/")) {
                                "public, max-age=31536000, immutable"
                            } else {
                                "public, max-age=300"
                            }
                        )
                    }
                } catch (_: IOException) {
                    null
                }
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                pageErrorOccurred = false
                binding.layoutOffline.visibility = View.GONE
                binding.progressBar.visibility = View.VISIBLE
                showLoadingOverlay("Loading scanner…")
            }

            override fun onPageCommitVisible(view: WebView?, url: String?) {
                if (!pageErrorOccurred) hideLoadingOverlay()
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                binding.progressBar.visibility = View.GONE
                CookieManager.getInstance().flush()
                if (!pageErrorOccurred) {
                    hideLoadingOverlay()
                    deliverPendingDeepLinkIfReady()
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase().orEmpty()
                if (scheme == "http" || scheme == "https") {
                    val h = uri.host?.lowercase().orEmpty()
                    if (h == appHost || h.endsWith(".vercel.app") || h.endsWith(".firebaseapp.com") ||
                        h.endsWith(".web.app") || h.contains("google") || h.endsWith(".youtube.com") ||
                        h.endsWith(".github.io")
                    ) {
                        return false
                    }
                    openExternalUri(uri)
                    return true
                }
                openExternalUri(uri)
                return true
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame == true) {
                    if (offlineCache.getSymbolsSnapshot() != null) {
                        updateOfflineBanner()
                        hideLoadingOverlay()
                    } else {
                        pageErrorOccurred = true
                        showErrorState(getString(R.string.offline_title), getString(R.string.offline_subtitle))
                    }
                }
            }

            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                handler?.cancel()
                pageErrorOccurred = true
                showErrorState("Secure Connection Failed", "SSL check failed. Check your device date/time or network.")
            }

            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                recreate()
                return true
            }
        }
    }

    private fun openInAppAuthDialog(transport: WebView.WebViewTransport, resultMsg: Message) {
        closeAuthDialog()
        val dp = resources.displayMetrics.density
        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#070B10"))
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#0A1017"))
            setPadding((14 * dp).toInt(), (8 * dp).toInt(), (8 * dp).toInt(), (8 * dp).toInt())
        }

        val titleStack = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val titleView = TextView(this).apply {
            text = "Sign in to Coins Sniper"
            setTextColor(Color.parseColor("#F1F5F9"))
            textSize = 14f
        }
        val hostView = TextView(this).apply {
            text = "Connecting securely…"
            setTextColor(Color.parseColor("#64748B"))
            textSize = 11f
            maxLines = 1
        }
        titleStack.addView(titleView)
        titleStack.addView(hostView)

        val closeBtn = ImageButton(this).apply {
            setImageResource(R.drawable.ic_close)
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription = "Close sign in"
            setPadding((8 * dp).toInt(), (8 * dp).toInt(), (8 * dp).toInt(), (8 * dp).toInt())
            setOnClickListener { closeAuthDialog() }
        }
        header.addView(titleStack)
        header.addView(closeBtn)

        val authProgress = android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressDrawable = ContextCompat.getDrawable(this@MainActivity, R.drawable.bg_progress_orange)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, (2 * dp).toInt())
        }

        val popupWebView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#070B10"))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(popupWebView, true)
        configureCommonSettings(popupWebView.settings)

        var handedBack = false
        fun finishAuth(returnUrl: String?) {
            if (handedBack) return
            handedBack = true
            CookieManager.getInstance().flush()
            dialog.hide()
            if (!returnUrl.isNullOrBlank()) binding.webView.loadUrl(returnUrl)
            mainHandler.postDelayed({
                if (!isFinishing && !isDestroyed && authDialog === dialog) closeAuthDialog()
            }, 500L)
        }

        popupWebView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase().orEmpty()
                if (scheme == "http" || scheme == "https") {
                    if (uri.host.equals(appHost, ignoreCase = true) && !uri.path.orEmpty().startsWith("/__/auth/")) {
                        finishAuth(uri.toString())
                        return true
                    }
                    return false
                }
                if (scheme == "intent") {
                    runCatching {
                        val fallback = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).getStringExtra("browser_fallback_url")
                        if (!fallback.isNullOrBlank() && (fallback.startsWith("https://") || fallback.startsWith("http://"))) {
                            view?.loadUrl(fallback)
                        }
                    }
                }
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                url?.let { Uri.parse(it).host }?.takeIf { it.isNotBlank() }?.let { hostView.text = it }
                authProgress.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                authProgress.visibility = View.GONE
                CookieManager.getInstance().flush()
                if (url != null) {
                    val uri = Uri.parse(url)
                    if (uri.host.equals(appHost, ignoreCase = true) && !uri.path.orEmpty().startsWith("/__/auth/")) {
                        finishAuth(url)
                    }
                }
            }
        }

        popupWebView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                authProgress.visibility = if (newProgress in 1..99) View.VISIBLE else View.GONE
                authProgress.progress = newProgress
            }

            override fun onCloseWindow(window: WebView?) {
                finishAuth(null)
            }
        }

        root.addView(header)
        root.addView(authProgress)
        root.addView(popupWebView)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, wi ->
            val ins = wi.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(ins.left, ins.top, ins.right, ins.bottom)
            wi
        }
        dialog.setContentView(root)
        dialog.window?.let { win ->
            WindowCompat.setDecorFitsSystemWindows(win, false)
            WindowInsetsControllerCompat(win, root).apply {
                isAppearanceLightStatusBars = false
                isAppearanceLightNavigationBars = false
            }
        }
        dialog.setOnDismissListener {
            CookieManager.getInstance().flush()
            authWebView?.destroy()
            authWebView = null
            authDialog = null
        }
        authDialog = dialog
        authWebView = popupWebView
        dialog.show()
        transport.webView = popupWebView
        resultMsg.sendToTarget()
    }

    private fun closeAuthDialog() {
        runCatching { authDialog?.dismiss() }
        authDialog = null
        authWebView = null
    }

    private fun showAlertsDialog() {
        val statusText = if (alertPrefs.alertsEnabled) "ON · ${alertPrefs.scanMode.label}" else "OFF (Tap to enable)"
        val toneLabel = if (alertPrefs.alertTone == AlertTone.CUSTOM) {
            "Custom (${alertPrefs.customToneTitle})"
        } else {
            alertPrefs.alertTone.label
        }
        val items = arrayOf(
            "Background Alerts: $statusText",
            "Scan Mode: ${alertPrefs.scanMode.label}",
            "Alert Tone: $toneLabel",
            "Notification Card: ${alertPrefs.cardStyle.label}",
            "Pick Custom Phone Tone",
            "Send Test UP Alert",
            "Send Test DOWN Alert"
        )
        AlertDialog.Builder(this)
            .setTitle("Alerts & Tones")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> toggleBackgroundAlerts()
                    1 -> showScanModePicker()
                    2 -> showTonePicker()
                    3 -> showCardStylePicker()
                    4 -> launchCustomTonePicker()
                    5 -> sendTestAlert(isBull = true)
                    6 -> sendTestAlert(isBull = false)
                }
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun showCardStylePicker() {
        val styles = NotificationCardStyle.entries
        val labels = styles.map { it.label }.toTypedArray()
        val checked = styles.indexOf(alertPrefs.cardStyle).coerceAtLeast(0)
        AlertDialog.Builder(this)
            .setTitle("Notification Card Style")
            .setSingleChoiceItems(labels, checked) { dialog, idx ->
                val chosen = styles[idx]
                alertPrefs.cardStyle = chosen
                Toast.makeText(this, "Card style: ${chosen.label}", Toast.LENGTH_SHORT).show()
                dialog.dismiss()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun toggleBackgroundAlerts() {
        if (!alertPrefs.alertsEnabled) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !AlertNotifier.hasNotificationPermission(this)) {
                notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                return
            }
            alertPrefs.alertsEnabled = true
            applyBackgroundScanState()
            Toast.makeText(this, "Background alerts enabled", Toast.LENGTH_SHORT).show()
        } else {
            alertPrefs.alertsEnabled = false
            applyBackgroundScanState()
            Toast.makeText(this, "Background alerts stopped", Toast.LENGTH_SHORT).show()
        }
    }

    private fun applyBackgroundScanState() {
        if (!alertPrefs.alertsEnabled) {
            BackgroundScannerWorker.cancel(this)
            ScannerForegroundService.stop(this)
            return
        }
        if (alertPrefs.scanMode == ScanMode.FOREGROUND_15S) {
            BackgroundScannerWorker.cancel(this)
            ScannerForegroundService.start(this)
        } else {
            ScannerForegroundService.stop(this)
            BackgroundScannerWorker.schedule(this)
        }
    }

    private fun showScanModePicker() {
        val modes = ScanMode.entries
        val labels = modes.map { it.label }.toTypedArray()
        val checked = modes.indexOf(alertPrefs.scanMode).coerceAtLeast(0)
        AlertDialog.Builder(this)
            .setTitle("Background Scan Mode")
            .setSingleChoiceItems(labels, checked) { dialog, idx ->
                alertPrefs.scanMode = modes[idx]
                applyBackgroundScanState()
                Toast.makeText(this, "Mode: ${modes[idx].label}", Toast.LENGTH_SHORT).show()
                dialog.dismiss()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showTonePicker() {
        val tones = AlertTone.entries
        val labels = tones.map { it.label }.toTypedArray()
        val checked = tones.indexOf(alertPrefs.alertTone).coerceAtLeast(0)
        AlertDialog.Builder(this)
            .setTitle("Alert Tone (tap to hear)")
            .setSingleChoiceItems(labels, checked) { dialog, idx ->
                val chosen = tones[idx]
                if (chosen == AlertTone.CUSTOM) {
                    AlertNotifier.stopPreviewTone()
                    dialog.dismiss()
                    launchCustomTonePicker()
                } else {
                    alertPrefs.alertTone = chosen
                    AlertNotifier.ensureChannels(this)
                    AlertNotifier.previewTone(this, chosen, alertPrefs.getCustomUriOrNull())
                }
            }
            .setPositiveButton("Done") { _, _ ->
                AlertNotifier.stopPreviewTone()
                Toast.makeText(this, "Tone saved: ${alertPrefs.alertTone.label}", Toast.LENGTH_SHORT).show()
            }
            .setOnDismissListener { AlertNotifier.stopPreviewTone() }
            .show()
    }

    private fun launchCustomTonePicker() {
        val intent = Intent(RingtoneManager.ACTION_RINGTONE_PICKER).apply {
            putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_NOTIFICATION)
            putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Select Alert Tone")
            putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, true)
            putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true)
            alertPrefs.getCustomUriOrNull()?.let { putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, it) }
        }
        runCatching { ringtonePickerLauncher.launch(intent) }
            .onFailure { Toast.makeText(this, "No tone picker available", Toast.LENGTH_SHORT).show() }
    }

    private fun sendTestAlert(isBull: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !AlertNotifier.hasNotificationPermission(this)) {
            notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }
        val signal = SignalRecord(
            symbol = if (isBull) "BTCUSDT" else "ETHUSDT",
            timeframe = "15m",
            pattern = if (isBull) "Bullish Breakout (Test)" else "Bearish Rejection (Test)",
            isBull = isBull,
            price = if (isBull) 98420.5 else 3412.2,
            changePct = if (isBull) 4.25 else -3.80,
            timestampMillis = System.currentTimeMillis()
        )
        offlineCache.recordSignal(signal)
        AlertNotifier.postSignalAlert(this, signal)
        Toast.makeText(this, "Test ${if (isBull) "UP" else "DOWN"} alert sent", Toast.LENGTH_SHORT).show()
    }

    private fun showQuickMenu() {
        val awakeLabel = if (keepScreenOn) "Disable Keep Screen On" else "Enable Keep Screen On"
        val items = arrayOf(
            "Background Alerts & Tones",
            "Privacy Policy",
            "Review Consent",
            awakeLabel,
            "Clear Web Cache"
        )
        AlertDialog.Builder(this)
            .setTitle("Coins Sniper")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> showAlertsDialog()
                    1 -> PrivacyPolicyDialog.show(this)
                    2 -> startActivity(Intent(this, ConsentActivity::class.java).putExtra(ConsentActivity.EXTRA_REVIEW_MODE, true))
                    3 -> {
                        applyKeepScreenOn(!keepScreenOn)
                        Toast.makeText(this, if (keepScreenOn) "Screen stays awake" else "Default screen timeout", Toast.LENGTH_SHORT).show()
                    }
                    4 -> {
                        binding.webView.clearCache(true)
                        reloadScanner()
                    }
                }
            }
            .show()
    }

    private fun guessMimeType(path: String): String = when {
        path.endsWith(".html") -> "text/html"
        path.endsWith(".js") || path.endsWith(".mjs") -> "application/javascript"
        path.endsWith(".css") -> "text/css"
        path.endsWith(".svg") -> "image/svg+xml"
        path.endsWith(".png") -> "image/png"
        path.endsWith(".json") -> "application/json"
        else -> "application/octet-stream"
    }

    private fun showLoadingOverlay(message: String) {
        mainHandler.removeCallbacks(slowLoadRunnable)
        binding.tvLoadingStatus.text = message
        binding.layoutSlowActions.visibility = View.GONE
        binding.layoutLoading.alpha = 1f
        binding.layoutLoading.visibility = View.VISIBLE
        mainHandler.postDelayed(slowLoadRunnable, 8_000L)
    }

    private fun hideLoadingOverlay() {
        mainHandler.removeCallbacks(slowLoadRunnable)
        if (binding.layoutLoading.visibility != View.VISIBLE) return
        binding.layoutLoading.animate()
            .alpha(0f)
            .setDuration(180L)
            .withEndAction {
                binding.layoutLoading.visibility = View.GONE
                binding.layoutLoading.alpha = 1f
            }
            .start()
    }

    private fun showErrorState(title: String, subtitle: String) {
        mainHandler.removeCallbacks(slowLoadRunnable)
        binding.layoutLoading.visibility = View.GONE
        binding.progressBar.visibility = View.GONE
        binding.tvOfflineTitle.text = title
        binding.tvOfflineSubtitle.text = subtitle
        binding.layoutOffline.visibility = View.VISIBLE
    }

    private fun loadScannerUrl() {
        updateOfflineBanner()
        showLoadingOverlay("Loading scanner…")
        // Loaded directly from bundled APK assets/web/ via shouldInterceptRequest (0 Vercel dependency)
        binding.webView.loadUrl(AppConfig.webAppUrl)
    }

    private fun reloadScanner() {
        updateOfflineBanner()
        showLoadingOverlay("Reloading scanner…")
        if (binding.webView.url.isNullOrBlank()) {
            binding.webView.loadUrl(AppConfig.webAppUrl)
        } else {
            binding.webView.reload()
        }
    }

    private fun applyKeepScreenOn(enable: Boolean) {
        keepScreenOn = enable
        if (enable) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    private fun openExternalUri(uri: Uri) {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
            .onFailure { Toast.makeText(this, "No app available to open link", Toast.LENGTH_SHORT).show() }
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    inner class NativeBridge {
        @JavascriptInterface
        fun openPrivacyPolicy() {
            mainHandler.post { PrivacyPolicyDialog.show(this@MainActivity) }
        }

        @JavascriptInterface
        fun reviewConsent() {
            mainHandler.post {
                startActivity(
                    Intent(this@MainActivity, ConsentActivity::class.java)
                        .putExtra(ConsentActivity.EXTRA_REVIEW_MODE, true)
                )
            }
        }

        @JavascriptInterface
        fun openAlertsSettings() {
            mainHandler.post { showAlertsDialog() }
        }

        @JavascriptInterface
        fun isBackgroundAlertsEnabled(): Boolean = alertPrefs.alertsEnabled

        @JavascriptInterface
        fun setBackgroundAlertsEnabled(enabled: Boolean) {
            mainHandler.post {
                if (enabled) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                        !AlertNotifier.hasNotificationPermission(this@MainActivity)
                    ) {
                        notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                        return@post
                    }
                    alertPrefs.alertsEnabled = true
                    applyBackgroundScanState()
                    Toast.makeText(this@MainActivity, "Background service notification enabled", Toast.LENGTH_SHORT).show()
                } else {
                    alertPrefs.alertsEnabled = false
                    applyBackgroundScanState()
                    Toast.makeText(this@MainActivity, "Background service notification disabled", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun getScanMode(): String = alertPrefs.scanMode.id

        @JavascriptInterface
        fun setScanMode(mode: String) {
            mainHandler.post {
                alertPrefs.scanMode = ScanMode.fromId(mode)
                applyBackgroundScanState()
            }
        }

        @JavascriptInterface
        fun getAlertTone(): String = alertPrefs.alertTone.id

        @JavascriptInterface
        fun setAlertTone(tone: String) {
            mainHandler.post {
                val chosen = AlertTone.fromId(tone)
                alertPrefs.alertTone = chosen
                AlertNotifier.ensureChannels(this@MainActivity)
                AlertNotifier.previewTone(this@MainActivity, chosen, alertPrefs.getCustomUriOrNull())
                Toast.makeText(this@MainActivity, "Alert tone: ${chosen.label}", Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun previewAlertTone(tone: String) {
            mainHandler.post {
                val chosen = AlertTone.fromId(tone)
                AlertNotifier.previewTone(this@MainActivity, chosen, alertPrefs.getCustomUriOrNull())
            }
        }

        @JavascriptInterface
        fun getNotificationCardStyle(): String = alertPrefs.cardStyle.id

        @JavascriptInterface
        fun setNotificationCardStyle(styleId: String) {
            mainHandler.post {
                val chosen = NotificationCardStyle.fromId(styleId)
                alertPrefs.cardStyle = chosen
                Toast.makeText(this@MainActivity, "Card style: ${chosen.label}", Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun getCustomToneTitle(): String = alertPrefs.customToneTitle

        @JavascriptInterface
        fun pickCustomTone() {
            mainHandler.post { launchCustomTonePicker() }
        }

        @JavascriptInterface
        fun notifyPatternSignal(
            symbol: String,
            timeframe: String,
            side: String,
            patternName: String,
            price: Double,
            changePct: Double
        ): Boolean {
            if (symbol.isBlank() || patternName.isBlank()) return false
            val signal = SignalRecord(
                symbol = symbol.uppercase(),
                timeframe = timeframe.ifBlank { "15m" },
                pattern = patternName,
                isBull = side.equals("bull", ignoreCase = true) || side.equals("up", ignoreCase = true) || side.equals("buy", ignoreCase = true),
                price = if (price.isFinite()) price else 0.0,
                changePct = if (changePct.isFinite()) changePct else 0.0,
                timestampMillis = System.currentTimeMillis()
            )
            offlineCache.recordSignal(signal)
            return AlertNotifier.postSignalAlert(this@MainActivity, signal)
        }

        @JavascriptInterface
        fun sendTestPatternAlert(isBull: Boolean) {
            mainHandler.post { sendTestAlert(isBull) }
        }

        @JavascriptInterface
        fun syncPatternsForAlerts(json: String) {
            alertPrefs.syncedPatternsJson = json
        }

        @JavascriptInterface
        fun getSyncedPatternCount(): Int = PatternEvaluator.parsePatterns(alertPrefs.syncedPatternsJson).size

        @JavascriptInterface
        fun getNotificationPermissionState(): Boolean = AlertNotifier.hasNotificationPermission(this@MainActivity)

        @JavascriptInterface
        fun getLastSyncTime(): String = offlineCache.getLastSyncFormatted()

        @JavascriptInterface
        fun consumePendingDeepLink(): String {
            val link = pendingDeepLink ?: return ""
            pendingDeepLink = null
            return link.toJsonString()
        }

        @JavascriptInterface
        fun isAdsEnabled(): Boolean = AdConfig.isAdsEnabled

        @JavascriptInterface
        fun showToast(message: String) {
            if (message.isBlank()) return
            mainHandler.post {
                Toast.makeText(this@MainActivity, message, Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun saveExportFile(
            fileName: String,
            mimeType: String,
            base64Data: String,
            notifyUser: Boolean
        ): Boolean {
            if (base64Data.isBlank()) return false
            val bytes = runCatching {
                val cleaned = base64Data.substringAfter("base64,", base64Data)
                Base64.decode(cleaned, Base64.DEFAULT)
            }.getOrNull() ?: return false
            return saveExportBytesToDownloads(fileName, mimeType, bytes, notifyUser)
        }
    }

    private fun handleDataUrlDownload(dataUrl: String, fallbackName: String, fallbackMime: String?) {
        val commaIdx = dataUrl.indexOf(',')
        if (commaIdx <= 0) return
        val header = dataUrl.substring(5, commaIdx)
        val payload = dataUrl.substring(commaIdx + 1)
        val mime = header.substringBefore(';').ifBlank { fallbackMime ?: "application/octet-stream" }
        val bytes = if (header.contains(";base64")) {
            runCatching { Base64.decode(payload, Base64.DEFAULT) }.getOrNull()
        } else {
            runCatching { Uri.decode(payload).toByteArray(Charsets.UTF_8) }.getOrNull()
        } ?: return
        saveExportBytesToDownloads(fallbackName, mime, bytes, notifyUser = true)
    }

    private fun saveExportBytesToDownloads(
        rawName: String,
        rawMime: String?,
        bytes: ByteArray,
        notifyUser: Boolean
    ): Boolean {
        val safeName = sanitizeExportFileName(rawName)
        val mime = rawMime?.takeIf { it.isNotBlank() } ?: "application/octet-stream"

        val saved = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IOException("MediaStore insert returned null")
                contentResolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                    out.flush()
                } ?: throw IOException("Failed to open output stream")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                contentResolver.update(uri, values, null, null)
            } else {
                val publicDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                val targetDir = if (runCatching { publicDir.mkdirs(); publicDir.canWrite() }.getOrDefault(false)) {
                    publicDir
                } else {
                    getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir
                }
                val target = resolveUniqueFile(targetDir, safeName)
                target.writeBytes(bytes)
                MediaScannerConnection.scanFile(
                    this@MainActivity,
                    arrayOf(target.absolutePath),
                    arrayOf(mime),
                    null
                )
            }
            true
        }.getOrElse { false }

        if (notifyUser) {
            mainHandler.post {
                val msg = if (saved) "Saved to Downloads: $safeName" else "Export failed — could not save file"
                Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show()
            }
        }
        return saved
    }

    private fun resolveUniqueFile(dir: File, name: String): File {
        var candidate = File(dir, name)
        if (!candidate.exists()) return candidate
        val dot = name.lastIndexOf('.')
        val stem = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var i = 1
        while (candidate.exists() && i < 1000) {
            candidate = File(dir, "$stem ($i)$ext")
            i++
        }
        return candidate
    }

    private fun sanitizeExportFileName(raw: String): String {
        val base = raw.substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[^a-zA-Z0-9._-]"), "_")
            .trimStart('.')
            .take(100)
        return base.ifBlank { "coins_sniper_export.dat" }
    }
}
