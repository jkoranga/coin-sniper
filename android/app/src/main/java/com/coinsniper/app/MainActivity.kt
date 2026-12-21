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
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.coinsniper.app.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var subscriptionManager: SubscriptionManager
    private var webViewInitialized = false
    private var keepScreenOn = true
    private var lastBackPressMillis = 0L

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
            userAgentString = "$userAgentString CoinsSniperAndroid/1.0"
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress in 1..99) {
                    binding.progressBar.visibility = View.VISIBLE
                    binding.progressBar.progress = newProgress
                } else {
                    binding.progressBar.visibility = View.GONE
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                binding.layoutOffline.visibility = View.GONE
                binding.progressBar.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                binding.progressBar.visibility = View.GONE
                CookieManager.getInstance().flush()
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase().orEmpty()

                if (scheme == "http" || scheme == "https") {
                    val host = uri.host?.lowercase().orEmpty()
                    val allowedHost = Uri.parse(AppConfig.webAppUrl).host?.lowercase().orEmpty()
                    // Keep primary scanner and common OAuth/auth flows inside WebView
                    if (host == allowedHost || host.endsWith(".vercel.app") || host.contains("accounts.google")) {
                        return false
                    }
                    openExternalUri(uri)
                    return true
                }

                // Handle upi://, mailto:, tel:, intent:// externally
                openExternalUri(uri)
                return true
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    binding.layoutOffline.visibility = View.VISIBLE
                    binding.progressBar.visibility = View.GONE
                }
            }
        }
    }

    private fun loadScannerUrl() {
        if (!isNetworkAvailable()) {
            binding.layoutOffline.visibility = View.VISIBLE
            return
        }
        binding.layoutOffline.visibility = View.GONE
        binding.webView.loadUrl(AppConfig.webAppUrl)
    }

    private fun reloadScanner() {
        if (!isNetworkAvailable()) {
            binding.layoutOffline.visibility = View.VISIBLE
            Toast.makeText(this, "No internet connection", Toast.LENGTH_SHORT).show()
            return
        }
        binding.layoutOffline.visibility = View.GONE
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
        val items = arrayOf("Manage Subscription / Upgrade", awakeLabel, "Reload Scanner", "Clear Web Cache")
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
                    3 -> {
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
