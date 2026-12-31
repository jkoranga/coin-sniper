package com.jkoranga.coinsniper

import android.content.Context
import android.net.Uri

enum class ScanMode(val id: String, val label: String) {
    WORK_MANAGER_15M("work_15m", "15-min Battery Saver (WorkManager)"),
    FOREGROUND_15S("fg_15s", "15-sec Live Scan (Foreground Service)");

    companion object {
        fun fromId(id: String?): ScanMode = entries.firstOrNull { it.id == id } ?: WORK_MANAGER_15M
    }
}

enum class AlertTone(val id: String, val label: String) {
    RADAR_PING("radar_ping", "Radar Ping"),
    BULL_CHIME("bull_chime", "Bull Chime"),
    BEAR_PULSE("bear_pulse", "Bear Pulse"),
    SOFT_BELL("soft_bell", "Soft Bell"),
    SILENT("silent", "Silent"),
    CUSTOM("custom", "Custom Phone Tone");

    companion object {
        fun fromId(id: String?): AlertTone = entries.firstOrNull { it.id == id } ?: RADAR_PING
    }
}

enum class NotificationCardStyle(val id: String, val label: String) {
    EMERALD_CRIMSON("emerald_crimson", "Emerald / Crimson"),
    OBSIDIAN_STRIP("obsidian_strip", "Obsidian Strip"),
    NEON_GLOW("neon_glow", "Neon Glow"),
    BRAND_TOPBAR("brand_topbar", "Brand Top-Bar"),
    TEAL_GLASS("teal_glass", "Teal / Rose Glass");

    companion object {
        fun fromId(id: String?): NotificationCardStyle = entries.firstOrNull { it.id == id } ?: EMERALD_CRIMSON
    }
}

class AlertPreferences(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var consentAccepted: Boolean
        get() = prefs.getBoolean(KEY_CONSENT_ACCEPTED, false)
        set(value) = prefs.edit().putBoolean(KEY_CONSENT_ACCEPTED, value).putLong(KEY_CONSENT_TS, System.currentTimeMillis()).apply()

    var consentVersion: Int
        get() = prefs.getInt(KEY_CONSENT_VERSION, 0)
        set(value) = prefs.edit().putInt(KEY_CONSENT_VERSION, value).apply()

    var alertsEnabled: Boolean
        get() = prefs.getBoolean(KEY_ALERTS_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_ALERTS_ENABLED, value).apply()

    var scanMode: ScanMode
        get() = ScanMode.fromId(prefs.getString(KEY_SCAN_MODE, ScanMode.WORK_MANAGER_15M.id))
        set(value) = prefs.edit().putString(KEY_SCAN_MODE, value.id).apply()

    var alertTone: AlertTone
        get() = AlertTone.fromId(prefs.getString(KEY_ALERT_TONE, AlertTone.RADAR_PING.id))
        set(value) = prefs.edit().putString(KEY_ALERT_TONE, value.id).apply()

    var cardStyle: NotificationCardStyle
        get() = NotificationCardStyle.fromId(prefs.getString(KEY_CARD_STYLE, NotificationCardStyle.EMERALD_CRIMSON.id))
        set(value) = prefs.edit().putString(KEY_CARD_STYLE, value.id).apply()

    var customToneUri: String?
        get() = prefs.getString(KEY_CUSTOM_TONE_URI, null)
        set(value) = prefs.edit().putString(KEY_CUSTOM_TONE_URI, value).apply()

    var customToneTitle: String
        get() = prefs.getString(KEY_CUSTOM_TONE_TITLE, "Default Ringtone") ?: "Default Ringtone"
        set(value) = prefs.edit().putString(KEY_CUSTOM_TONE_TITLE, value).apply()

    var activeTimeframe: String
        get() = prefs.getString(KEY_ACTIVE_TF, "15m") ?: "15m"
        set(value) = prefs.edit().putString(KEY_ACTIVE_TF, value).apply()

    var minChangeAlertPct: Float
        get() = prefs.getFloat(KEY_MIN_CHANGE_PCT, 5.0f)
        set(value) = prefs.edit().putFloat(KEY_MIN_CHANGE_PCT, value.coerceAtLeast(1.0f)).apply()

    var syncedPatternsJson: String
        get() = prefs.getString(KEY_SYNCED_PATTERNS, "[]") ?: "[]"
        set(value) = prefs.edit().putString(KEY_SYNCED_PATTERNS, value).apply()

    fun getCustomUriOrNull(): Uri? = customToneUri?.takeIf { it.isNotBlank() }?.let { runCatching { Uri.parse(it) }.getOrNull() }

    companion object {
        const val CURRENT_CONSENT_VERSION = 1
        private const val PREFS_NAME = "cs_app_preferences"
        private const val KEY_CONSENT_ACCEPTED = "consent_accepted"
        private const val KEY_CONSENT_TS = "consent_timestamp"
        private const val KEY_CONSENT_VERSION = "consent_version"
        private const val KEY_ALERTS_ENABLED = "alerts_enabled"
        private const val KEY_SCAN_MODE = "scan_mode"
        private const val KEY_ALERT_TONE = "alert_tone"
        private const val KEY_CARD_STYLE = "notification_card_style"
        private const val KEY_CUSTOM_TONE_URI = "custom_tone_uri"
        private const val KEY_CUSTOM_TONE_TITLE = "custom_tone_title"
        private const val KEY_ACTIVE_TF = "active_tf"
        private const val KEY_MIN_CHANGE_PCT = "min_change_pct"
        private const val KEY_SYNCED_PATTERNS = "synced_alert_patterns_json"
    }
}
