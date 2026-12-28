package com.jkoranga.coinsniper

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/**
 * Play-Store-friendly 15-minute background scanner using WorkManager.
 * Calls direct public HTTPS feeds via MarketApiBridge (0 Vercel dependency).
 */
class BackgroundScannerWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val prefs = AlertPreferences(applicationContext)
        if (!prefs.alertsEnabled) return@withContext Result.success()

        val bridge = MarketApiBridge(applicationContext)
        val cache = OfflineCacheStore(applicationContext)
        val symbols = bridge.fetchSymbolsList()
        if (symbols.isEmpty()) return@withContext Result.retry()

        val threshold = prefs.minChangeAlertPct.toDouble()
        val tf = prefs.activeTimeframe

        // Pick top movers from direct public feed (zero clutter: max 2 alerts per run)
        val candidates = symbols
            .filter { it.volume >= 1_000_000.0 && abs(it.change24h) >= threshold }
            .sortedByDescending { abs(it.change24h) }
            .take(2)

        for (coin in candidates) {
            val isBull = coin.change24h >= 0
            val signal = SignalRecord(
                symbol = coin.symbol,
                timeframe = tf,
                pattern = if (isBull) "Momentum Breakout" else "Momentum Pullback",
                isBull = isBull,
                price = coin.markPrice,
                changePct = coin.change24h,
                timestampMillis = System.currentTimeMillis()
            )
            cache.recordSignal(signal)
            AlertNotifier.postSignalAlert(applicationContext, signal)
        }

        Result.success()
    }

    companion object {
        private const val WORK_NAME = "coins_sniper_periodic_scan"

        fun schedule(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val request = PeriodicWorkRequestBuilder<BackgroundScannerWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context.applicationContext)
                .enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, request)
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context.applicationContext).cancelUniqueWork(WORK_NAME)
        }
    }
}
