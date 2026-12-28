package com.jkoranga.coinsniper

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat

object PrivacyPolicyDialog {

    fun buildPolicyText(): String = """
1. Read-Only Public Market Feeds
Coins Sniper reads publicly available, unauthenticated market data directly over HTTPS from public cryptocurrency exchanges (Bybit, Binance Futures, and Delta Exchange India) strictly for chart viewing and pattern scanning. The app never requests exchange API keys, wallet private keys, or trading/withdrawal permissions.

2. Firebase Usage (Optional Sign-In & Cloud Sync)
If you optionally sign in via Google or Email/Password, Firebase Authentication (Google LLC) processes your email address, display name, and authentication UID. Cloud Firestore stores your custom patterns, scanner preferences, and alert cooldown metadata so they sync across devices.

3. Local Storage & Offline Cache
The app stores consent status, notification tone preferences, custom patterns, and a timestamped offline snapshot of the last scanned market symbols and candles locally on your device so the app remains usable when your connection drops.

4. Optional Notifications & Background Scanning
Background pattern alerts are OFF by default and strictly opt-in. When enabled on Android 13+, the app requests POST_NOTIFICATIONS permission. You can choose between a 15-minute WorkManager battery-saver scan or a user-toggled 15-second dataSync Foreground Service (with a silent ongoing notification and Stop button).

5. Ads & Future UMP Consent
The initial Closed Testing build (12 testers / 14 days) is completely ad-free. Future production builds may integrate Google AdMob with Google User Messaging Platform (UMP) consent management before loading personalized ads.

6. Children's Privacy
Coins Sniper is a financial market analytics tool intended for adults (18+) and is not directed to children under 13. We do not knowingly collect personal data from children.

7. Contact Email & Data Deletion
For privacy inquiries, support, or account/cloud data deletion requests, contact:
${AppConfig.contactEmail}

8. Not Financial Advice & Delta Exchange Disclaimer
Coins Sniper is provided solely for informational and educational pattern-scanning purposes. It does not provide financial, investment, or trading advice, and does not guarantee profits. Coins Sniper is an independent tool and is NOT affiliated with, endorsed by, or officially connected to Delta Exchange, Bybit, or Binance.

Full hosted policy:
${AppConfig.privacyUrl}
""".trimIndent()

    fun show(context: Context) {
        val pad = (18 * context.resources.displayMetrics.density).toInt()
        val textView = TextView(context).apply {
            text = buildPolicyText()
            setTextColor(ContextCompat.getColor(context, R.color.text_secondary))
            textSize = 13f
            setLineSpacing(4f, 1.15f)
            setPadding(pad, pad / 2, pad, pad)
        }
        val scroll = ScrollView(context).apply {
            addView(textView)
        }

        AlertDialog.Builder(context)
            .setTitle("Privacy Policy & Notice")
            .setView(scroll)
            .setPositiveButton("Close", null)
            .setNeutralButton("Open Online") { _, _ ->
                runCatching {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(AppConfig.privacyUrl)))
                }
            }
            .show()
    }
}
