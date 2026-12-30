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
        synchronized(FILE_LOCK) {
            runCatching {
                writeAtomically(File(cacheDir, SYMBOLS_FILE), json)
                prefs.edit().putLong(KEY_SYMBOLS_TS, now).apply()
            }
        }
    }

    fun getSymbolsSnapshot(): CachedSnapshot? = synchronized(FILE_LOCK) {
        val file = File(cacheDir, SYMBOLS_FILE)
        val ts = prefs.getLong(KEY_SYMBOLS_TS, 0L)
        if (!file.exists() || ts <= 0L) return@synchronized null
        runCatching {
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
        val now = System.currentTimeMillis()
        synchronized(FILE_LOCK) {
            runCatching {
                writeAtomically(File(cacheDir, "candles_$safeKey.json"), json)
                prefs.edit().putLong("candles_ts_$safeKey", now).apply()
            }
        }
    }

    fun getCandlesSnapshot(symbol: String, resolution: String): CachedSnapshot? {
        val safeKey = sanitizeKey("${symbol}_${resolution}")
        return synchronized(FILE_LOCK) {
            val file = File(cacheDir, "candles_$safeKey.json")
            val ts = prefs.getLong("candles_ts_$safeKey", 0L)
            if (!file.exists() || ts <= 0L) return@synchronized null
            runCatching {
                CachedSnapshot(file.readText(Charsets.UTF_8), ts)
            }.getOrNull()
        }
    }

    fun recordSignal(signal: SignalRecord) {
        synchronized(PREFS_LOCK) {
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
    }

    fun getRecentSignals(): List<SignalRecord> {
        val raw = synchronized(PREFS_LOCK) { prefs.getString(KEY_RECENT_SIGNALS, null) } ?: return emptyList()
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

    fun canFireAndMarkAlert(key: String, cooldownMs: Long = 10 * 60_000L): Boolean = synchronized(PREFS_LOCK) {
        val now = System.currentTimeMillis()
        val cdKey = "alert_cd_${sanitizeKey(key)}"
        val last = prefs.getLong(cdKey, 0L)
        if (now - last < cooldownMs) return@synchronized false
        prefs.edit().putLong(cdKey, now).apply()
        true
    }

    private fun writeAtomically(target: File, content: String) {
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(content, Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.writeText(content, Charsets.UTF_8)
            tmp.delete()
        }
    }

    companion object {
        private const val PREFS_NAME = "cs_offline_cache_meta"
        private const val SYMBOLS_FILE = "delta_symbols.json"
        private const val KEY_SYMBOLS_TS = "symbols_ts"
        private const val KEY_RECENT_SIGNALS = "recent_signals"
        private val FILE_LOCK = Any()
        private val PREFS_LOCK = Any()

        fun sanitizeKey(raw: String): String =
            raw.uppercase(Locale.US).replace(Regex("[^A-Z0-9_-]"), "_")
    }
}
