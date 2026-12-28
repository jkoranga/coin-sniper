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

/**
 * Play-Store-friendly 15-minute background keep-alive & cache refresh worker.
 *
 * IMPORTANT: Never fires generic price-mover alerts!
 * Alerts are strictly dispatched when an actual enabled user pattern matches
 * via MainActivity.NativeBridge.notifyPatternSignal(...) or FCM pattern push.
 */
class BackgroundScannerWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val prefs = AlertPreferences(applicationContext)
        if (!prefs.alertsEnabled) return@withContext Result.success()

        // Keep offline snapshot cache warm using direct public HTTPS feeds (0 Vercel dependency).
        // Pattern-signal alerts are fired exclusively by real pattern matches from the pattern engine.
        val bridge = MarketApiBridge(applicationContext)
        bridge.fetchSymbolsJson(forceFresh = true)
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
