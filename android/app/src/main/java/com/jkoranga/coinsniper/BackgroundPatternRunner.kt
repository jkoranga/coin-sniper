package com.jkoranga.coinsniper

import android.content.Context
import android.os.SystemClock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import java.util.concurrent.atomic.AtomicInteger

data class ScanCycleStats(
    val firedCount: Int,
    val symbolsScanned: Int,
    val liveFetches: Int,
    val durationMs: Long,
    val activePatterns: Int
)

/**
 * Shared high-speed on-device background pattern scanner used by both:
 * - BackgroundScannerWorker (15-min WorkManager)
 * - ScannerForegroundService (15s live Foreground Service)
 *
 * Uses bounded parallel HTTPS fetches (no Vercel/Cloudflare), smart per-TF TTL reuse,
 * full multi-timeframe (HTF) candle evaluation, and thread-safe cooldown gating.
 * Strictly evaluates user patterns where enabled == true AND notifyEnabled == true.
 */
object BackgroundPatternRunner {

    private const val MAX_SYMBOLS_PER_CYCLE = 60
    private const val CANDLE_LIMIT = 180
    private const val COOLDOWN_MS = 10 * 60_000L
    private const val LIVE_CONCURRENCY = 6
    private const val WORKER_CONCURRENCY = 4

    internal fun candleTtlMs(tf: String, isLiveService: Boolean): Long {
        if (!isLiveService) return 0L
        return when (tf.lowercase()) {
            "1", "1m", "3", "3m", "5", "5m" -> 0L
            "15", "15m", "30", "30m" -> 25_000L
            "60", "1h" -> 60_000L
            "240", "4h" -> 120_000L
            "d", "1d", "day", "w", "1w" -> 240_000L
            else -> 25_000L
        }
    }

    suspend fun runCycle(context: Context, isLiveService: Boolean = false): ScanCycleStats {
        val startedAt = SystemClock.elapsedRealtime()
        val prefs = AlertPreferences(context)
        if (!prefs.alertsEnabled) {
            return ScanCycleStats(0, 0, 0, SystemClock.elapsedRealtime() - startedAt, 0)
        }

        val patterns = PatternEvaluator.parsePatterns(prefs.syncedPatternsJson)
        if (patterns.isEmpty()) {
            return ScanCycleStats(0, 0, 0, SystemClock.elapsedRealtime() - startedAt, 0)
        }

        val byTf = mutableMapOf<String, MutableList<PatternDef>>()
        for (p in patterns) {
            for (tf in p.tfs) {
                byTf.getOrPut(tf) { mutableListOf() }.add(p)
            }
        }
        if (byTf.isEmpty()) {
            return ScanCycleStats(0, 0, 0, SystemClock.elapsedRealtime() - startedAt, 0)
        }

        val bridge = MarketApiBridge(context)
        val cache = OfflineCacheStore(context)
        val symbols = bridge.fetchSymbolsList(maxAgeMs = if (isLiveService) 60_000L else 0L)
        if (symbols.isEmpty()) {
            return ScanCycleStats(0, 0, 0, SystemClock.elapsedRealtime() - startedAt, patterns.size)
        }

        val topSymbols = symbols.take(MAX_SYMBOLS_PER_CYCLE)
        val htfTfsByPatternId = patterns.associate { it.id to PatternEvaluator.extractHtfTimeframes(it) }
        val allRequiredTfs = buildSet {
            addAll(byTf.keys)
            htfTfsByPatternId.values.forEach { addAll(it) }
        }

        val firedCount = AtomicInteger(0)
        val liveFetches = AtomicInteger(0)
        val semaphore = Semaphore(if (isLiveService) LIVE_CONCURRENCY else WORKER_CONCURRENCY)

        coroutineScope {
            topSymbols.map { coin ->
                async(Dispatchers.IO) {
                    if (!prefs.alertsEnabled) return@async
                    val candlesByTf = HashMap<String, List<Candle>>(allRequiredTfs.size)
                    val isOfflineByTf = HashMap<String, Boolean>(allRequiredTfs.size)

                    for (tf in allRequiredTfs) {
                        if (!prefs.alertsEnabled) return@async
                        val result = semaphore.withPermit {
                            bridge.fetchCandlesWithMeta(
                                symbol = coin.symbol,
                                resolution = tf,
                                limit = CANDLE_LIMIT,
                                maxCacheAgeMs = candleTtlMs(tf, isLiveService)
                            )
                        }
                        if (result.status !in 200..299) continue
                        if (!result.fromCache) liveFetches.incrementAndGet()
                        isOfflineByTf[tf] = (result.source == "offline_cache")

                        val parsed = PatternEvaluator.parseCandlesFromBridgeJson(result.json)
                        if (parsed.size >= 5) {
                            IndicatorCalc.attachIndicators(parsed, coin.change24h)
                            candlesByTf[tf] = parsed
                        }
                    }

                    for ((tf, tfPatterns) in byTf) {
                        val baseCandles = candlesByTf[tf] ?: continue
                        // Never fire alerts off stale offline fallback candles
                        if (isOfflineByTf[tf] == true) continue

                        val changePct = if (baseCandles.size >= 2 && baseCandles[baseCandles.size - 2].close > 0.0) {
                            (baseCandles.last().close / baseCandles[baseCandles.size - 2].close - 1.0) * 100.0
                        } else {
                            coin.change24h
                        }

                        for (pattern in tfPatterns) {
                            val htfTfs = htfTfsByPatternId[pattern.id].orEmpty()
                            if (htfTfs.any { isOfflineByTf[it] == true }) continue

                            if (PatternEvaluator.matches(pattern, baseCandles, candlesByTf)) {
                                val cdKey = "${coin.symbol}_${tf}_${pattern.id}"
                                if (cache.canFireAndMarkAlert(cdKey, COOLDOWN_MS)) {
                                    val signal = SignalRecord(
                                        symbol = coin.symbol,
                                        timeframe = tf,
                                        pattern = pattern.name,
                                        isBull = pattern.isBull,
                                        price = baseCandles.last().close,
                                        changePct = changePct,
                                        timestampMillis = System.currentTimeMillis()
                                    )
                                    cache.recordSignal(signal)
                                    if (AlertNotifier.postSignalAlert(context, signal)) {
                                        firedCount.incrementAndGet()
                                    }
                                }
                            }
                        }
                    }
                }
            }.awaitAll()
        }

        return ScanCycleStats(
            firedCount = firedCount.get(),
            symbolsScanned = topSymbols.size,
            liveFetches = liveFetches.get(),
            durationMs = SystemClock.elapsedRealtime() - startedAt,
            activePatterns = patterns.size
        )
    }
}
