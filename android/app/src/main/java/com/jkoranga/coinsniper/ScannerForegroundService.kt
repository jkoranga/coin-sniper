package com.jkoranga.coinsniper

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.abs

/**
 * Optional user-toggled 15s Foreground Service (type=dataSync) with:
 * - Silent ongoing notification + Stop action button
 * - Android 15/16 onTimeout(startId, fgsType) handling for dataSync quota limits
 * - Direct public HTTPS market feeds (0 Vercel dependency)
 */
class ScannerForegroundService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var scanJob: Job? = null
    private val lastAlerted = mutableMapOf<String, Long>()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            AlertPreferences(this).alertsEnabled = false
            stopSelfCleanly()
            return START_NOT_STICKY
        }

        AlertNotifier.ensureChannels(this)
        val notification = AlertNotifier.buildSilentForegroundNotification(this, "Scanning Delta pairs every 15s…")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                AppConfig.NOTIFICATION_ID_FGS,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(AppConfig.NOTIFICATION_ID_FGS, notification)
        }

        if (scanJob?.isActive != true) {
            scanJob = scope.launch {
                val bridge = MarketApiBridge(applicationContext)
                val cache = OfflineCacheStore(applicationContext)
                val prefs = AlertPreferences(applicationContext)

                while (isActive && prefs.alertsEnabled) {
                    val symbols = bridge.fetchSymbolsList()
                    val threshold = prefs.minChangeAlertPct.toDouble()
                    val now = System.currentTimeMillis()
                    val tf = prefs.activeTimeframe

                    val topMover = symbols
                        .filter { it.volume >= 1_000_000.0 && abs(it.change24h) >= threshold }
                        .maxByOrNull { abs(it.change24h) }

                    if (topMover != null) {
                        val lastTs = lastAlerted[topMover.symbol] ?: 0L
                        if (now - lastTs > 10 * 60_000L) {
                            lastAlerted[topMover.symbol] = now
                            val isBull = topMover.change24h >= 0
                            val signal = SignalRecord(
                                symbol = topMover.symbol,
                                timeframe = tf,
                                pattern = if (isBull) "Live UP Breakout" else "Live DOWN Breakdown",
                                isBull = isBull,
                                price = topMover.markPrice,
                                changePct = topMover.change24h,
                                timestampMillis = now
                            )
                            cache.recordSignal(signal)
                            AlertNotifier.postSignalAlert(applicationContext, signal)
                        }
                    }

                    delay(15_000L)
                }
                stopSelfCleanly()
            }
        }

        return START_NOT_STICKY
    }

    /**
     * Mandatory Android 15/16 (API 35/36) timeout handler for dataSync foreground services.
     * Gracefully falls back to WorkManager 15-min background scheduling.
     */
    override fun onTimeout(startId: Int, fgsType: Int) {
        BackgroundScannerWorker.schedule(applicationContext)
        stopSelfCleanly()
    }

    private fun stopSelfCleanly() {
        scanJob?.cancel()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        scanJob?.cancel()
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        const val ACTION_STOP = "com.jkoranga.coinsniper.ACTION_STOP_SCANNER"

        fun start(context: Context) {
            val intent = Intent(context, ScannerForegroundService::class.java)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, ScannerForegroundService::class.java))
        }
    }
}
