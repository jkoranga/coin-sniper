package com.jkoranga.coinsniper

object AppConfig {
    val webAppUrl: String = BuildConfig.WEB_APP_URL
    val privacyUrl: String = BuildConfig.PRIVACY_URL
    val contactEmail: String = BuildConfig.CONTACT_EMAIL
    val adsEnabled: Boolean = BuildConfig.ADS_ENABLED
    val admobBannerId: String = BuildConfig.ADMOB_BANNER_ID
    val enablePaywall: Boolean = BuildConfig.ENABLE_PAYWALL

    // Notification channel IDs
    const val CHANNEL_ALERTS_PREFIX = "cs_alerts_"
    const val CHANNEL_FGS = "cs_scanner_fgs"
    const val NOTIFICATION_ID_FGS = 9001

    // Deep-link extras
    const val EXTRA_CHART_SYMBOL = "chart_symbol"
    const val EXTRA_CHART_TF = "chart_tf"
    const val EXTRA_CHART_PATTERN = "chart_pattern"
    const val EXTRA_CHART_SIDE = "chart_side"
    const val EXTRA_CHART_CHANGE_PCT = "chart_change_pct"
    const val EXTRA_CHART_TIME = "chart_time"
}
