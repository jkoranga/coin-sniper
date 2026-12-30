package com.jkoranga.coinsniper

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class CachedSnapshot(
    val json: String,
    val savedAtMillis: Long
) {
    val formattedTime: String
        get() = SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault()).format(Date(savedAtMillis))
}

data class SignalRecord(
    val symbol: String,
    val timeframe: String,
    val pattern: String,
    val isBull: Boolean,
    val price: Double,
    val changePct: Double,
    val timestampMillis: Long
)

/**
 * Lightweight, zero-overhead offline-first snapshot cache storing:
 * - Last scanned Delta/Bybit/Binance symbol list + timestamp
 * - Per-symbol/timeframe candle snapshots
 * - Recent pattern alert signal records
 */
class OfflineCacheStore(context: Context) {

    private val cacheDir = File(context.applicationContext.filesDir, "offline_cache").apply { mkdirs() }
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun saveSymbolsSnapshot(json: String) {
        val now = System.currentTimeMillis()
        runCatching {
            File(cacheDir, SYMBOLS_FILE).writeText(json, Charsets.UTF_8)
            prefs.edit().putLong(KEY_SYMBOLS_TS, now).apply()
        }
    }

    fun getSymbolsSnapshot(): CachedSnapshot? {
        val file = File(cacheDir, SYMBOLS_FILE)
        val ts = prefs.getLong(KEY_SYMBOLS_TS, 0L)
        if (!file.exists() || ts <= 0L) return null
        return runCatching {
            CachedSnapshot(file.readText(Charsets.UTF_8), ts)
        }.getOrNull()
    }

    fun getLastSyncTimestamp(): Long = prefs.getLong(KEY_SYMBOLS_TS, 0L)

    fun getLastSyncFormatted(): String {
        val ts = getLastSyncTimestamp()
        if (ts <= 0L) return "Never"
        return SimpleDateFormat("dd MMM, hh:mm a", Locale.getDefault()).format(Date(ts))
    }

    fun saveCandlesSnapshot(symbol: String, resolution: String, json: String) {
        val safeKey = sanitizeKey("${symbol}_${resolution}")
        runCatching {
            File(cacheDir, "candles_$safeKey.json").writeText(json, Charsets.UTF_8)
            prefs.edit().putLong("candles_ts_$safeKey", System.currentTimeMillis()).apply()
        }
    }

    fun getCandlesSnapshot(symbol: String, resolution: String): CachedSnapshot? {
        val safeKey = sanitizeKey("${symbol}_${resolution}")
        val file = File(cacheDir, "candles_$safeKey.json")
        val ts = prefs.getLong("candles_ts_$safeKey", 0L)
        if (!file.exists() || ts <= 0L) return null
        return runCatching {
            CachedSnapshot(file.readText(Charsets.UTF_8), ts)
        }.getOrNull()
    }

    fun recordSignal(signal: SignalRecord) {
        val existing = getRecentSignals().toMutableList()
        existing.removeAll { it.symbol == signal.symbol && it.timeframe == signal.timeframe && it.pattern == signal.pattern }
        existing.add(0, signal)
        val trimmed = existing.take(30)
        val arr = JSONArray()
        for (item in trimmed) {
            arr.put(JSONObject().apply {
                put("symbol", item.symbol)
                put("timeframe", item.timeframe)
                put("pattern", item.pattern)
                put("isBull", item.isBull)
                put("price", item.price)
                put("changePct", item.changePct)
                put("timestampMillis", item.timestampMillis)
            })
        }
        prefs.edit().putString(KEY_RECENT_SIGNALS, arr.toString()).apply()
    }

    fun getRecentSignals(): List<SignalRecord> {
        val raw = prefs.getString(KEY_RECENT_SIGNALS, null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    add(
                        SignalRecord(
                            symbol = o.optString("symbol"),
                            timeframe = o.optString("timeframe"),
                            pattern = o.optString("pattern"),
                            isBull = o.optBoolean("isBull", true),
                            price = o.optDouble("price", 0.0),
                            changePct = o.optDouble("changePct", 0.0),
                            timestampMillis = o.optLong("timestampMillis", 0L)
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    fun canFireAndMarkAlert(key: String, cooldownMs: Long = 10 * 60_000L): Boolean {
        val now = System.currentTimeMillis()
        val last = prefs.getLong("alert_cd_${sanitizeKey(key)}", 0L)
        if (now - last < cooldownMs) return false
        prefs.edit().putLong("alert_cd_${sanitizeKey(key)}", now).apply()
        return true
    }

    companion object {
        private const val PREFS_NAME = "cs_offline_cache_meta"
        private const val SYMBOLS_FILE = "delta_symbols.json"
        private const val KEY_SYMBOLS_TS = "symbols_ts"
        private const val KEY_RECENT_SIGNALS = "recent_signals"

        fun sanitizeKey(raw: String): String =
            raw.uppercase(Locale.US).replace(Regex("[^A-Z0-9_-]"), "_")
    }
}
