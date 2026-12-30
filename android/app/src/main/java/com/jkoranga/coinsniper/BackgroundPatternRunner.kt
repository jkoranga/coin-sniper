package com.jkoranga.coinsniper

import android.content.Context

/**
 * Shared on-device background pattern scan runner used by both:
 * - BackgroundScannerWorker (15-min WorkManager)
 * - ScannerForegroundService (15s live Foreground Service)
 *
 * Strictly evaluates user patterns where enabled == true AND notifyEnabled == true.
 * Zero Cloudflare / zero Vercel dependency.
 */
object BackgroundPatternRunner {

    private const val MAX_SYMBOLS_PER_CYCLE = 35
    private const val CANDLE_LIMIT = 180
    private const val COOLDOWN_MS = 10 * 60_000L

    fun runCycle(context: Context): Int {
        val prefs = AlertPreferences(context)
        if (!prefs.alertsEnabled) return 0

        val patterns = PatternEvaluator.parsePatterns(prefs.syncedPatternsJson)
        val bridge = MarketApiBridge(context)
        val cache = OfflineCacheStore(context)

        val symbols = bridge.fetchSymbolsList()
        if (symbols.isEmpty() || patterns.isEmpty()) return 0

        // Group enabled alert patterns by timeframe
        val byTf = mutableMapOf<String, MutableList<PatternDef>>()
        for (p in patterns) {
            for (tf in p.tfs) {
                byTf.getOrPut(tf) { mutableListOf() }.add(p)
            }
        }
        if (byTf.isEmpty()) return 0

        val topSymbols = symbols.take(MAX_SYMBOLS_PER_CYCLE)
        var firedCount = 0

        for ((tf, tfPatterns) in byTf) {
            for (coin in topSymbols) {
                if (!prefs.alertsEnabled) return firedCount
                val (status, json) = bridge.fetchCandlesJson(coin.symbol, tf, CANDLE_LIMIT)
                if (status !in 200..299) continue

                val candles = PatternEvaluator.parseCandlesFromBridgeJson(json)
                if (candles.size < 5) continue
                IndicatorCalc.attachIndicators(candles, coin.change24h)

                val changePct = if (candles.size >= 2 && candles[candles.size - 2].close > 0.0) {
                    (candles.last().close / candles[candles.size - 2].close - 1.0) * 100.0
                } else {
                    coin.change24h
                }

                for (pattern in tfPatterns) {
                    if (PatternEvaluator.matches(pattern, candles)) {
                        val cdKey = "${coin.symbol}_${tf}_${pattern.id}"
                        if (cache.canFireAndMarkAlert(cdKey, COOLDOWN_MS)) {
                            val signal = SignalRecord(
                                symbol = coin.symbol,
                                timeframe = tf,
                                pattern = pattern.name,
                                isBull = pattern.isBull,
                                price = candles.last().close,
                                changePct = changePct,
                                timestampMillis = System.currentTimeMillis()
                            )
                            cache.recordSignal(signal)
                            if (AlertNotifier.postSignalAlert(context, signal)) {
                                firedCount++
                            }
                        }
                    }
                }
            }
        }
        return firedCount
    }
}
