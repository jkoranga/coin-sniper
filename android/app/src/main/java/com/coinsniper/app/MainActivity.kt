package com.coinsniper.app

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.coinsniper.app.databinding.ActivityMainBinding
import java.io.IOException

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var subscriptionManager: SubscriptionManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private var webViewInitialized = false
    private var keepScreenOn = true
    private var lastBackPressMillis = 0L
    private var pageErrorOccurred = false
    private val appHost: String by lazy {
        Uri.parse(AppConfig.webAppUrl).host?.lowercase().orEmpty()
    }

    private val slowLoadRunnable = Runnable {
        if (binding.layoutLoading.visibility == View.VISIBLE) {
            binding.layoutSlowActions.visibility = View.VISIBLE
            binding.tvLoadingStatus.text = "Still connecting to scanner…"
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        subscriptionManager = SubscriptionManager(this)
        applyKeepScreenOn(true)

        binding.btnPlanBadge.setOnClickListener { openPaywall() }
        binding.btnPlanBadge.setOnLongClickListener {
            showQuickMenu()
            true
        }
        binding.btnReload.setOnClickListener { reloadScanner() }
        binding.btnRetry.setOnClickListener { reloadScanner() }
        binding.btnSlowRetry.setOnClickListener { reloadScanner() }
        binding.btnOpenBrowser.setOnClickListener {
            openExternalUri(Uri.parse(AppConfig.webAppUrl))
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webViewInitialized && binding.webView.canGoBack()) {
                    binding.webView.goBack()
                    return
                }
                val now = System.currentTimeMillis()
                if (now - lastBackPressMillis < 2000L) {
                    finish()
                } else {
                    lastBackPressMillis = now
                    Toast.makeText(this@MainActivity, "Press back again to exit", Toast.LENGTH_SHORT).show()
                }
            }
        })

        ensureAccessAndLoad()
    }

    override fun onResume() {
        super.onResume()
        ensureAccessAndLoad()
        if (webViewInitialized) {
            binding.webView.onResume()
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
        if (webViewInitialized) {
            binding.webView.destroy()
        }
        super.onDestroy()
    }

    private fun ensureAccessAndLoad() {
        val status = subscriptionManager.getStatus()
        if (!status.hasAccess) {
            openPaywall(clearTask = true)
            return
        }
        updatePlanBadge(status)

        if (!webViewInitialized) {
            setupWebView()
            webViewInitialized = true
            loadScannerUrl()
        }
    }

    private fun updatePlanBadge(status: SubscriptionStatus) {
        when {
            status.accessState == AccessState.TRIAL_ACTIVE -> {
                binding.btnPlanBadge.text = "TRIAL · ${status.daysRemaining}d"
                binding.btnPlanBadge.setBackgroundResource(R.drawable.bg_pill_orange)
                binding.btnPlanBadge.setTextColor(ContextCompat.getColor(this, R.color.brand_orange))
            }
            status.isDemoPurchase -> {
                binding.btnPlanBadge.text = "DEMO PRO"
                binding.btnPlanBadge.setBackgroundResource(R.drawable.bg_pill_orange)
                binding.btnPlanBadge.setTextColor(ContextCompat.getColor(this, R.color.brand_orange))
            }
            else -> {
                binding.btnPlanBadge.text = "PRO · ${status.daysRemaining}d"
                binding.btnPlanBadge.setBackgroundResource(R.drawable.bg_pill_lime)
                binding.btnPlanBadge.setTextColor(ContextCompat.getColor(this, R.color.accent_lime))
            }
        }
    }

    @Suppress("DEPRECATION")
    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val webView = binding.webView
        webView.setBackgroundColor(Color.parseColor("#070B10"))
        webView.isVerticalScrollBarEnabled = true
        webView.isHorizontalScrollBarEnabled = false
        webView.overScrollMode = View.OVER_SCROLL_NEVER

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            javaScriptCanOpenWindowsAutomatically = true
            userAgentString = "$userAgentString CoinsSniperAndroid/1.0.1"
        }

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
                    if (!pageErrorOccurred) {
                        hideLoadingOverlay()
                    }
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {

            // Serve bundled static web shell instantaneously while keeping /api/* and external feeds live
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val uri = request?.url ?: return null
                if (!request.method.equals("GET", ignoreCase = true)) return null
                if (!uri.host.equals(appHost, ignoreCase = true)) return null

                val rawPath = uri.path.orEmpty()
                if (rawPath.startsWith("/api/")) return null

                val assetPath = when {
                    rawPath.isEmpty() || rawPath == "/" || rawPath == "/index.html" -> "web/index.html"
                    rawPath.startsWith("/assets/") || rawPath == "/favicon.svg" || rawPath == "/favicon.png" ->
                        "web$rawPath"
                    else -> return null
                }

                return try {
                    val stream = assets.open(assetPath)
                    val mime = guessMimeType(assetPath)
                    val response = WebResourceResponse(mime, "UTF-8", stream)
                    response.responseHeaders = mapOf(
                        "Access-Control-Allow-Origin" to "*",
                        "Cache-Control" to if (assetPath.startsWith("web/assets/")) {
                            "public, max-age=31536000, immutable"
                        } else {
                            "public, max-age=300"
                        }
                    )
                    response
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
                if (!pageErrorOccurred) {
                    hideLoadingOverlay()
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                binding.progressBar.visibility = View.GONE
                CookieManager.getInstance().flush()
                if (!pageErrorOccurred) {
                    hideLoadingOverlay()
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase().orEmpty()

                if (scheme == "http" || scheme == "https") {
                    val host = uri.host?.lowercase().orEmpty()
                    if (host == appHost || host.endsWith(".vercel.app") || host.contains("accounts.google")) {
                        return false
                    }
                    openExternalUri(uri)
                    return true
                }

                openExternalUri(uri)
                return true
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    pageErrorOccurred = true
                    showErrorState(
                        getString(R.string.offline_title),
                        error?.description?.toString()?.takeIf { it.isNotBlank() }
                            ?: getString(R.string.offline_subtitle)
                    )
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 200) >= 400) {
                    pageErrorOccurred = true
                    showErrorState(
                        "Unable to Load Scanner",
                        "Server returned HTTP ${errorResponse?.statusCode}. Please tap Retry."
                    )
                }
            }

            override fun onReceivedSslError(
                view: WebView?,
                handler: SslErrorHandler?,
                error: SslError?
            ) {
                handler?.cancel()
                pageErrorOccurred = true
                showErrorState(
                    "Secure Connection Failed",
                    "SSL certificate check failed. Check your device date/time or network."
                )
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Toast.makeText(
                        this@MainActivity,
                        "Reloading scanner…",
                        Toast.LENGTH_SHORT
                    ).show()
                }
                recreate()
                return true
            }
        }
    }

    private fun guessMimeType(path: String): String = when {
        path.endsWith(".html") -> "text/html"
        path.endsWith(".js") || path.endsWith(".mjs") -> "application/javascript"
        path.endsWith(".css") -> "text/css"
        path.endsWith(".svg") -> "image/svg+xml"
        path.endsWith(".png") -> "image/png"
        path.endsWith(".json") -> "application/json"
        path.endsWith(".woff2") -> "font/woff2"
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
        if (!isNetworkAvailable()) {
            showErrorState(
                getString(R.string.offline_title),
                getString(R.string.offline_subtitle)
            )
            return
        }
        binding.layoutOffline.visibility = View.GONE
        showLoadingOverlay("Loading scanner…")
        binding.webView.loadUrl(AppConfig.webAppUrl)
    }

    private fun reloadScanner() {
        if (!isNetworkAvailable()) {
            showErrorState(
                getString(R.string.offline_title),
                getString(R.string.offline_subtitle)
            )
            return
        }
        binding.layoutOffline.visibility = View.GONE
        showLoadingOverlay("Reloading scanner…")
        if (binding.webView.url.isNullOrBlank()) {
            binding.webView.loadUrl(AppConfig.webAppUrl)
        } else {
            binding.webView.reload()
        }
    }

    private fun openPaywall(clearTask: Boolean = false) {
        val intent = Intent(this, PaywallActivity::class.java)
        if (clearTask) {
            intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
        }
        startActivity(intent)
        if (clearTask) finish()
    }

    private fun showQuickMenu() {
        val awakeLabel = if (keepScreenOn) "Disable Keep Screen On" else "Enable Keep Screen On"
        val items = arrayOf("Manage Subscription / Upgrade", awakeLabel, "Reload Scanner", "Open in Browser", "Clear Web Cache")
        AlertDialog.Builder(this)
            .setTitle("Coins Sniper Options")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> openPaywall()
                    1 -> {
                        applyKeepScreenOn(!keepScreenOn)
                        Toast.makeText(
                            this,
                            if (keepScreenOn) "Screen will stay awake" else "Normal screen timeout restored",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    2 -> reloadScanner()
                    3 -> openExternalUri(Uri.parse(AppConfig.webAppUrl))
                    4 -> {
                        binding.webView.clearCache(true)
                        reloadScanner()
                    }
                }
            }
            .show()
    }

    private fun applyKeepScreenOn(enable: Boolean) {
        keepScreenOn = enable
        if (enable) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun openExternalUri(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "No app available to open link", Toast.LENGTH_SHORT).show()
        }
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return false
        val capabilities = cm.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
}
