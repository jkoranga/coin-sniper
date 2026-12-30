package com.jkoranga.coinsniper

import android.app.NotificationManager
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * User-toggled 15s Foreground Service (type=dataSync) with:
 * - Silent ongoing notification + live scan stats + Stop action button
 * - Drift-free 15s cadence + adaptive backoff when idle/offline
 * - Android 15/16 onTimeout(startId, fgsType) fallback to WorkManager
 * - Parallel on-device pattern evaluation (enabled == true && notifyEnabled == true)
 * - Zero Cloudflare / zero Vercel dependency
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
            "Starting live parallel scan (60 coins)…"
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
                val prefs = AlertPreferences(applicationContext)
                while (isActive && prefs.alertsEnabled) {
                    val stats = runCatching {
                        BackgroundPatternRunner.runCycle(applicationContext, isLiveService = true)
                    }.getOrNull()

                    if (!isActive || !prefs.alertsEnabled) break

                    val statusText = buildStatusText(stats)
                    updateSilentNotification(statusText)

                    val nextDelayMs = when {
                        stats == null -> OFFLINE_BACKOFF_MS
                        stats.activePatterns == 0 -> IDLE_BACKOFF_MS
                        stats.symbolsScanned == 0 -> OFFLINE_BACKOFF_MS
                        else -> (TARGET_INTERVAL_MS - stats.durationMs).coerceAtLeast(MIN_PAUSE_MS)
                    }
                    delay(nextDelayMs)
                }
                stopSelfCleanly()
            }
        }

        return START_NOT_STICKY
    }

    private fun buildStatusText(stats: ScanCycleStats?): String {
        if (stats == null) return "Market feed error · retrying in 30s"
        if (stats.activePatterns == 0) return "No alert patterns enabled · tap 🔔 on a pattern"
        if (stats.symbolsScanned == 0) return "Waiting for market feed · retrying"
        val sec = String.format(Locale.US, "%.1f", stats.durationMs / 1000.0)
        val ts = SimpleDateFormat("hh:mm:ss a", Locale.getDefault()).format(Date())
        val hitPart = if (stats.firedCount > 0) " · ${stats.firedCount} alert(s)" else ""
        return "Live · ${stats.symbolsScanned} coins · ${sec}s · $ts$hitPart"
    }

    private fun updateSilentNotification(statusText: String) {
        runCatching {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(
                AppConfig.NOTIFICATION_ID_FGS,
                AlertNotifier.buildSilentForegroundNotification(applicationContext, statusText)
            )
        }
    }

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
        private const val TARGET_INTERVAL_MS = 15_000L
        private const val MIN_PAUSE_MS = 2_000L
        private const val IDLE_BACKOFF_MS = 30_000L
        private const val OFFLINE_BACKOFF_MS = 30_000L

        fun start(context: Context) {
            val intent = Intent(context, ScannerForegroundService::class.java)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, ScannerForegroundService::class.java))
        }
    }
}
