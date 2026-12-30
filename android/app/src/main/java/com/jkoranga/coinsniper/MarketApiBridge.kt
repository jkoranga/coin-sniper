package com.jkoranga.coinsniper

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

data class MarketSymbol(
    val symbol: String,
    val name: String,
    val markPrice: Double,
    val volume: Double,
    val change24h: Double
)

data class CandleFetchResult(
    val status: Int,
    val json: String,
    val fromCache: Boolean,
    val source: String
)

/**
 * Direct public HTTPS market data bridge — 0 Vercel / serverless dependency.
 *
 * Mirrors and upgrades api/delta-symbols.js and api/delta-candles.js locally inside
 * the Android app with timeout, retry, rate-limit circuit breaker (HTTP 429), and offline cache fallback.
 */
class MarketApiBridge(context: Context) {

    private val cacheStore = OfflineCacheStore(context)

    fun fetchSymbolsJson(forceFresh: Boolean = false, maxAgeMs: Long = 45_000L): Pair<Int, String> {
        val cached = cacheStore.getSymbolsSnapshot()
        if (!forceFresh && cached != null && (System.currentTimeMillis() - cached.savedAtMillis) < maxAgeMs) {
            return 200 to cached.json
        }

        val attempts = listOf(
            "https://api.bybit.com/v5/market/tickers?category=linear" to "bybit",
            "https://fapi.binance.com/fapi/v1/ticker/24hr" to "binance",
            "https://api.india.delta.exchange/v2/tickers?contract_types=perpetual_futures" to "delta_tickers",
            "https://api.india.delta.exchange/v2/products?contract_types=perpetual_futures&states=live&page_size=500" to "delta_products"
        )

        val now = System.currentTimeMillis()
        val orderedAttempts = attempts.filterNot { isProviderCoolingDown(providerBucket(it.second), now) }
            .ifEmpty { attempts }

        for ((url, source) in orderedAttempts) {
            val bucket = providerBucket(source)
            val response = httpGetWithRetry(url, provider = bucket, connectTimeoutMs = 4_000, readTimeoutMs = 6_500)
            if (response != null) {
                val parsed = parseSymbolsPayload(source, response)
                if (parsed.isNotEmpty()) {
                    recordProviderSuccess(bucket)
                    val json = JSONObject().apply {
                        put("source", source)
                        put("products", JSONArray().apply {
                            parsed.forEach { p ->
                                put(JSONObject().apply {
                                    put("symbol", p.symbol)
                                    put("name", p.name)
                                    put("markPrice", p.markPrice)
                                    put("volume", p.volume)
                                    put("priceChangePercent", p.change24h)
                                })
                            }
                        })
                    }.toString()
                    cacheStore.saveSymbolsSnapshot(json)
                    return 200 to json
                }
            }
        }

        if (cached != null) {
            return 200 to JSONObject(cached.json).apply {
                put("offline", true)
                put("cachedAt", cached.savedAtMillis)
            }.toString()
        }

        return 200 to JSONObject().apply {
            put("fallback", true)
            put("products", JSONArray().apply {
                FALLBACK_SYMBOLS.forEach { s ->
                    put(JSONObject().apply {
                        put("symbol", s)
                        put("name", s.removeSuffix("USDT"))
                        put("markPrice", 0.0)
                        put("volume", 0.0)
                        put("priceChangePercent", 0.0)
                    })
                }
            })
        }.toString()
    }

    fun fetchSymbolsList(maxAgeMs: Long = 60_000L): List<MarketSymbol> {
        val (_, json) = fetchSymbolsJson(forceFresh = maxAgeMs <= 0L, maxAgeMs = maxAgeMs)
        return runCatching {
            val arr = JSONObject(json).optJSONArray("products") ?: return emptyList()
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    add(
                        MarketSymbol(
                            symbol = o.optString("symbol"),
                            name = o.optString("name"),
                            markPrice = o.optDouble("markPrice", 0.0),
                            volume = o.optDouble("volume", 0.0),
                            change24h = o.optDouble("priceChangePercent", 0.0)
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    fun fetchCandlesJson(symbol: String, resolution: String, limit: Int = 60): Pair<Int, String> {
        val res = fetchCandlesWithMeta(symbol, resolution, limit, maxCacheAgeMs = 0L)
        return res.status to res.json
    }

    /**
     * Fetches candle data with optional TTL cache reuse and explicit live/cached status
     * so background scanners avoid firing duplicate alerts off stale offline snapshots.
     */
    fun fetchCandlesWithMeta(
        symbol: String,
        resolution: String,
        limit: Int = 60,
        maxCacheAgeMs: Long = 0L
    ): CandleFetchResult {
        val cleanSym = symbol.trim().uppercase().replace(Regex("[^A-Z0-9_-]"), "")
        val cleanLimit = limit.coerceIn(10, 500)
        val cached = cacheStore.getCandlesSnapshot(cleanSym, resolution)
        val nowMs = System.currentTimeMillis()
        if (maxCacheAgeMs > 0L && cached != null && (nowMs - cached.savedAtMillis) < maxCacheAgeMs) {
            return CandleFetchResult(200, cached.json, fromCache = true, source = "cache_ttl")
        }

        val bybitIv = mapToBybitInterval(resolution)
        val binanceIv = mapToBinanceInterval(resolution)
        val nowSec = nowMs / 1000L
        val startSec = nowSec - (cleanLimit + 5L) * intervalSeconds(resolution)

        val attempts = listOf(
            "https://api.bybit.com/v5/market/kline?category=linear&symbol=$cleanSym&interval=$bybitIv&limit=$cleanLimit" to "bybit",
            "https://fapi.binance.com/fapi/v1/klines?symbol=$cleanSym&interval=$binanceIv&limit=$cleanLimit" to "binance",
            "https://api.india.delta.exchange/v2/history/candles?symbol=$cleanSym&resolution=$binanceIv&start=$startSec&end=$nowSec" to "delta"
        )

        val orderedAttempts = attempts.filterNot { isProviderCoolingDown(it.second, nowMs) }
            .ifEmpty { attempts }

        for ((url, source) in orderedAttempts) {
            val response = httpGetWithRetry(url, provider = source, connectTimeoutMs = 3_500, readTimeoutMs = 5_000, maxRetries = 1)
            if (response != null) {
                val normalized = normalizeCandles(source, response)
                if (normalized.length() >= 3) {
                    recordProviderSuccess(source)
                    val payload = JSONObject().apply {
                        put("source", source)
                        put("result", normalized)
                    }.toString()
                    cacheStore.saveCandlesSnapshot(cleanSym, resolution, payload)
                    return CandleFetchResult(200, payload, fromCache = false, source = source)
                }
            }
        }

        if (cached != null) {
            val payload = JSONObject(cached.json).apply {
                put("offline", true)
                put("cachedAt", cached.savedAtMillis)
            }.toString()
            return CandleFetchResult(200, payload, fromCache = true, source = "offline_cache")
        }

        return CandleFetchResult(
            502,
            JSONObject().apply {
                put("error", "Public candle APIs unreachable for $cleanSym")
            }.toString(),
            fromCache = false,
            source = "error"
        )
    }

    fun unsupportedKeyedEndpoint(providerName: String): Pair<Int, String> =
        503 to JSONObject().apply {
            put("error", "$providerName requires a personal API key and is disabled in the zero-backend Play Store build.")
        }.toString()

    private fun httpGetWithRetry(
        urlStr: String,
        provider: String,
        connectTimeoutMs: Int,
        readTimeoutMs: Int,
        maxRetries: Int = 1
    ): String? {
        var attempt = 0
        while (attempt <= maxRetries) {
            val conn = runCatching { URL(urlStr).openConnection() as HttpURLConnection }.getOrNull() ?: return null
            try {
                conn.requestMethod = "GET"
                conn.connectTimeout = connectTimeoutMs
                conn.readTimeout = readTimeoutMs
                conn.setRequestProperty("Accept", "application/json")
                conn.setRequestProperty("User-Agent", "CoinsSniperAndroid/2.6")
                conn.setRequestProperty("Connection", "keep-alive")

                val code = conn.responseCode
                if (code in 200..299) {
                    return BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
                }
                if (code == 429) {
                    tripProviderCooldown(provider, RATE_LIMIT_COOLDOWN_MS)
                    return null
                }
                if (code >= 500) {
                    recordProviderFailure(provider)
                    attempt++
                    if (attempt <= maxRetries) Thread.sleep(300L * attempt)
                    continue
                }
                return null
            } catch (_: Exception) {
                recordProviderFailure(provider)
                attempt++
                if (attempt <= maxRetries) runCatching { Thread.sleep(250L) }
            } finally {
                conn.disconnect()
            }
        }
        return null
    }

    companion object {
        private const val RATE_LIMIT_COOLDOWN_MS = 45_000L
        private const val FAILURE_COOLDOWN_MS = 20_000L
        private const val FAILURE_TRIP_THRESHOLD = 4
        private val providerCooldownUntil = java.util.concurrent.ConcurrentHashMap<String, Long>()
        private val providerFailures = java.util.concurrent.ConcurrentHashMap<String, java.util.concurrent.atomic.AtomicInteger>()

        internal fun providerBucket(source: String): String = when {
            source.startsWith("delta") -> "delta"
            else -> source
        }

        internal fun isProviderCoolingDown(provider: String, nowMs: Long = System.currentTimeMillis()): Boolean {
            val until = providerCooldownUntil[provider] ?: return false
            if (nowMs >= until) {
                providerCooldownUntil.remove(provider)
                return false
            }
            return true
        }

        internal fun tripProviderCooldown(provider: String, durationMs: Long, nowMs: Long = System.currentTimeMillis()) {
            providerCooldownUntil[provider] = nowMs + durationMs
            providerFailures.remove(provider)
        }

        internal fun recordProviderFailure(provider: String, nowMs: Long = System.currentTimeMillis()) {
            val count = providerFailures.computeIfAbsent(provider) { java.util.concurrent.atomic.AtomicInteger(0) }.incrementAndGet()
            if (count >= FAILURE_TRIP_THRESHOLD) {
                tripProviderCooldown(provider, FAILURE_COOLDOWN_MS, nowMs)
            }
        }

        internal fun recordProviderSuccess(provider: String) {
            providerFailures.remove(provider)
            providerCooldownUntil.remove(provider)
        }

        internal fun resetCircuitBreakers() {
            providerCooldownUntil.clear()
            providerFailures.clear()
        }

        val FALLBACK_SYMBOLS = listOf(
            "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT", "DOGEUSDT",
            "AVAXUSDT", "DOTUSDT", "LINKUSDT", "LTCUSDT", "NEARUSDT", "APTUSDT", "ARBUSDT",
            "OPUSDT", "INJUSDT", "SUIUSDT", "SHIBUSDT", "TRXUSDT", "FETUSDT", "WIFUSDT",
            "PEPEUSDT", "TIAUSDT", "JUPUSDT", "AAVEUSDT", "LDOUSDT", "STXUSDT", "SEIUSDT",
            "HBARUSDT", "ALGOUSDT", "XLMUSDT", "FILUSDT", "ICPUSDT", "UNIUSDT", "RENDERUSDT",
            "WLDUSDT", "ONDOUSDT", "TONUSDT"
        )

        fun mapToBybitInterval(raw: String): String = when (raw.lowercase()) {
            "1", "1m" -> "1"
            "3", "3m" -> "3"
            "5", "5m" -> "5"
            "15", "15m" -> "15"
            "30", "30m" -> "30"
            "60", "1h" -> "60"
            "240", "4h" -> "240"
            "d", "1d", "day" -> "D"
            "w", "1w" -> "W"
            else -> "15"
        }

        fun mapToBinanceInterval(raw: String): String = when (raw.lowercase()) {
            "1", "1m" -> "1m"
            "3", "3m" -> "3m"
            "5", "5m" -> "5m"
            "15", "15m" -> "15m"
            "30", "30m" -> "30m"
            "60", "1h" -> "1h"
            "240", "4h" -> "4h"
            "d", "1d", "day" -> "1d"
            "w", "1w" -> "1w"
            else -> "15m"
        }

        fun intervalSeconds(raw: String): Long = when (raw.lowercase()) {
            "1", "1m" -> 60L
            "3", "3m" -> 180L
            "5", "5m" -> 300L
            "15", "15m" -> 900L
            "30", "30m" -> 1800L
            "60", "1h" -> 3600L
            "240", "4h" -> 14400L
            "d", "1d", "day" -> 86400L
            "w", "1w" -> 604800L
            else -> 900L
        }

        fun parseSymbolsPayload(source: String, rawJson: String): List<MarketSymbol> = runCatching {
            when (source) {
                "bybit" -> {
                    val root = JSONObject(rawJson)
                    if (root.optInt("retCode", -1) != 0) return emptyList()
                    val list = root.optJSONObject("result")?.optJSONArray("list") ?: return emptyList()
                    buildList {
                        for (i in 0 until list.length()) {
                            val o = list.getJSONObject(i)
                            val sym = o.optString("symbol")
                            if (!sym.endsWith("USDT") || sym.contains("-")) continue
                            val vol = o.optString("turnover24h").toDoubleOrNull() ?: 0.0
                            if (vol <= 0.0) continue
                            add(
                                MarketSymbol(
                                    symbol = sym,
                                    name = sym.removeSuffix("USDT"),
                                    markPrice = o.optString("lastPrice").toDoubleOrNull() ?: 0.0,
                                    volume = vol,
                                    change24h = (o.optString("price24hPcnt").toDoubleOrNull() ?: 0.0) * 100.0
                                )
                            )
                        }
                    }.sortedByDescending { it.volume }
                }
                "binance" -> {
                    val arr = JSONArray(rawJson)
                    buildList {
                        for (i in 0 until arr.length()) {
                            val o = arr.getJSONObject(i)
                            val sym = o.optString("symbol")
                            if (!sym.endsWith("USDT") || sym.contains("_")) continue
                            val vol = o.optString("quoteVolume").toDoubleOrNull() ?: 0.0
                            if (vol <= 0.0) continue
                            add(
                                MarketSymbol(
                                    symbol = sym,
                                    name = sym.removeSuffix("USDT"),
                                    markPrice = o.optString("lastPrice").toDoubleOrNull() ?: 0.0,
                                    volume = vol,
                                    change24h = o.optString("priceChangePercent").toDoubleOrNull() ?: 0.0
                                )
                            )
                        }
                    }.sortedByDescending { it.volume }
                }
                else -> {
                    val list = JSONObject(rawJson).optJSONArray("result") ?: return emptyList()
                    buildList {
                        for (i in 0 until list.length()) {
                            val o = list.getJSONObject(i)
                            val sym = o.optString("symbol")
                            if (!sym.endsWith("USDT")) continue
                            val price = o.optString("close", o.optString("mark_price", "0")).toDoubleOrNull() ?: 0.0
                            val vol = o.optString("volume", o.optString("turnover_usd", "0")).toDoubleOrNull() ?: 0.0
                            add(MarketSymbol(sym, sym.removeSuffix("USDT"), price, vol, 0.0))
                        }
                    }.sortedByDescending { it.volume }
                }
            }
        }.getOrDefault(emptyList())

        fun normalizeCandles(source: String, rawJson: String): JSONArray {
            val out = JSONArray()
            runCatching {
                when (source) {
                    "bybit" -> {
                        val list = JSONObject(rawJson).optJSONObject("result")?.optJSONArray("list") ?: return out
                        val rows = mutableListOf<JSONObject>()
                        for (i in 0 until list.length()) {
                            val c = list.getJSONArray(i)
                            rows.add(JSONObject().apply {
                                put("time", c.optString(0).toLongOrNull() ?: 0L)
                                put("open", c.optString(1).toDoubleOrNull() ?: 0.0)
                                put("high", c.optString(2).toDoubleOrNull() ?: 0.0)
                                put("low", c.optString(3).toDoubleOrNull() ?: 0.0)
                                put("close", c.optString(4).toDoubleOrNull() ?: 0.0)
                                put("volume", c.optString(5).toDoubleOrNull() ?: 0.0)
                            })
                        }
                        rows.sortedBy { it.getLong("time") }.forEach { out.put(it) }
                    }
                    "binance" -> {
                        val arr = JSONArray(rawJson)
                        for (i in 0 until arr.length()) {
                            val c = arr.getJSONArray(i)
                            out.put(JSONObject().apply {
                                put("time", c.optLong(0))
                                put("open", c.optString(1).toDoubleOrNull() ?: 0.0)
                                put("high", c.optString(2).toDoubleOrNull() ?: 0.0)
                                put("low", c.optString(3).toDoubleOrNull() ?: 0.0)
                                put("close", c.optString(4).toDoubleOrNull() ?: 0.0)
                                put("volume", c.optString(5).toDoubleOrNull() ?: 0.0)
                            })
                        }
                    }
                    else -> {
                        val list = JSONObject(rawJson).optJSONArray("result") ?: return out
                        for (i in 0 until list.length()) {
                            val c = list.getJSONObject(i)
                            val t = c.optLong("time", c.optLong("t", 0L))
                            out.put(JSONObject().apply {
                                put("time", if (t > 10_000_000_000L) t else t * 1000L)
                                put("open", c.optDouble("open", c.optDouble("o", 0.0)))
                                put("high", c.optDouble("high", c.optDouble("h", 0.0)))
                                put("low", c.optDouble("low", c.optDouble("l", 0.0)))
                                put("close", c.optDouble("close", c.optDouble("c", 0.0)))
                                put("volume", c.optDouble("volume", c.optDouble("v", 0.0)))
                            })
                        }
                    }
                }
            }
            return out
        }
    }
}
