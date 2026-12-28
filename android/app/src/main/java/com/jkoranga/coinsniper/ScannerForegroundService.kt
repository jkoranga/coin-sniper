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

/**
 * Optional user-toggled Foreground Service (type=dataSync) with:
 * - Silent ongoing notification + Stop action button
 * - Android 15/16 onTimeout(startId, fgsType) handling for dataSync quota limits
 * - Direct public HTTPS cache sync (0 Vercel dependency)
 *
 * IMPORTANT: Never fires generic price-mover alerts!
 * Alerts are strictly dispatched when an actual enabled user pattern matches.
 */
class ScannerForegroundService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var scanJob: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            AlertPreferences(this).alertsEnabled = false
            stopSelfCleanly()
            return START_NOT_STICKY
        }

        AlertNotifier.ensureChannels(this)
        val notification = AlertNotifier.buildSilentForegroundNotification(
            this,
            "Active · Waiting for matched pattern signals"
        )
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
                val prefs = AlertPreferences(applicationContext)

                while (isActive && prefs.alertsEnabled) {
                    // Refresh public symbol snapshot cache; alerts only fire from matched patterns
                    bridge.fetchSymbolsJson(forceFresh = true)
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
