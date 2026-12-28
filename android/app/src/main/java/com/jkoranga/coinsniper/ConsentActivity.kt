package com.jkoranga.coinsniper

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.jkoranga.coinsniper.databinding.ActivityConsentBinding

class ConsentActivity : AppCompatActivity() {

    private lateinit var binding: ActivityConsentBinding
    private lateinit var prefs: AlertPreferences

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityConsentBinding.inflate(layoutInflater)
        setContentView(binding.root)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, binding.root).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            windowInsets
        }
        ViewCompat.requestApplyInsets(binding.root)

        prefs = AlertPreferences(this)
        val isReview = intent.getBooleanExtra(EXTRA_REVIEW_MODE, false)

        binding.tvConsentSummary.text = PrivacyPolicyDialog.buildPolicyText()
        binding.btnReadFullPolicy.setOnClickListener {
            runCatching {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(AppConfig.privacyUrl)))
            }
        }

        if (isReview) {
            binding.btnAcceptConsent.text = "Close & Keep Using App"
            binding.btnDeclineConsent.text = "Revoke Consent & Exit"
        }

        binding.btnAcceptConsent.setOnClickListener {
            prefs.consentAccepted = true
            prefs.consentVersion = AlertPreferences.CURRENT_CONSENT_VERSION
            if (isReview) {
                finish()
            } else {
                startActivity(Intent(this, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
                })
                finish()
            }
        }

        binding.btnDeclineConsent.setOnClickListener {
            prefs.consentAccepted = false
            prefs.alertsEnabled = false
            BackgroundScannerWorker.cancel(this)
            ScannerForegroundService.stop(this)
            finishAffinity()
        }
    }

    companion object {
        const val EXTRA_REVIEW_MODE = "extra_review_mode"
    }
}
