package com.jkoranga.coinsniper

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.Locale

object AlertNotifier {

    private val COLOR_BULL = Color.parseColor("#22C55E")
    private val COLOR_BEAR = Color.parseColor("#EF4444")

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        // Silent ongoing Foreground Service channel
        val fgsChannel = NotificationChannel(
            AppConfig.CHANNEL_FGS,
            context.getString(R.string.fgs_channel_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = context.getString(R.string.fgs_channel_desc)
            setSound(null, null)
            enableVibration(false)
            setShowBadge(false)
        }
        nm.createNotificationChannel(fgsChannel)

        val prefs = AlertPreferences(context)
        ensureAlertChannel(context, nm, prefs.alertTone, prefs.getCustomUriOrNull())
    }

    fun channelIdFor(tone: AlertTone, customUri: Uri?): String = when (tone) {
        AlertTone.CUSTOM -> "${AppConfig.CHANNEL_ALERTS_PREFIX}custom_${(customUri?.toString() ?: "default").hashCode()}"
        else -> "${AppConfig.CHANNEL_ALERTS_PREFIX}${tone.id}"
    }

    private fun resolveSoundUri(tone: AlertTone, customUri: Uri?): Uri? = when (tone) {
        AlertTone.SILENT -> null
        AlertTone.RADAR_PING -> RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        AlertTone.BULL_CHIME -> RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        AlertTone.BEAR_PULSE -> RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        AlertTone.SOFT_BELL -> RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        AlertTone.CUSTOM -> customUri ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
    }

    private fun ensureAlertChannel(
        context: Context,
        nm: NotificationManager,
        tone: AlertTone,
        customUri: Uri?
    ): String {
        val id = channelIdFor(tone, customUri)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(id) == null) {
            val isSilent = tone == AlertTone.SILENT
            val importance = if (isSilent) NotificationManager.IMPORTANCE_LOW else NotificationManager.IMPORTANCE_HIGH
            val channel = NotificationChannel(id, "${context.getString(R.string.alerts_channel_name)} · ${tone.label}", importance).apply {
                description = context.getString(R.string.alerts_channel_desc)
                if (isSilent) {
                    setSound(null, null)
                    enableVibration(false)
                } else {
                    val sound = resolveSoundUri(tone, customUri)
                    val attrs = AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                    setSound(sound, attrs)
                    enableVibration(true)
                    vibrationPattern = when (tone) {
                        AlertTone.BULL_CHIME -> longArrayOf(0, 120, 80, 120)
                        AlertTone.BEAR_PULSE -> longArrayOf(0, 260, 100, 140)
                        AlertTone.SOFT_BELL -> longArrayOf(0, 100)
                        else -> longArrayOf(0, 180, 100, 180)
                    }
                }
            }
            nm.createNotificationChannel(channel)
        }
        return id
    }

    fun hasNotificationPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else {
            NotificationManagerCompat.from(context).areNotificationsEnabled()
        }
    }

    fun buildChartDeepLinkIntent(context: Context, symbol: String, timeframe: String, pattern: String): PendingIntent {
        val uri = Uri.Builder()
            .scheme("coinsniper")
            .authority("chart")
            .appendQueryParameter("symbol", symbol)
            .appendQueryParameter("tf", timeframe)
            .appendQueryParameter("pattern", pattern)
            .build()
        val intent = Intent(Intent.ACTION_VIEW, uri, context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(AppConfig.EXTRA_CHART_SYMBOL, symbol)
            putExtra(AppConfig.EXTRA_CHART_TF, timeframe)
            putExtra(AppConfig.EXTRA_CHART_PATTERN, pattern)
        }
        val reqCode = (symbol + timeframe + pattern).hashCode()
        return PendingIntent.getActivity(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    /**
     * Posts a clean, zero-clutter colored UP (green) / DOWN (red) alert card.
     * Tapping opens the matched coin's live chart directly inside MainActivity.
     */
    fun postSignalAlert(context: Context, signal: SignalRecord): Boolean {
        if (!hasNotificationPermission(context)) return false
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val prefs = AlertPreferences(context)
        val channelId = ensureAlertChannel(context, nm, prefs.alertTone, prefs.getCustomUriOrNull())

        val directionLabel = if (signal.isBull) "▲ UP" else "▼ DOWN"
        val color = if (signal.isBull) COLOR_BULL else COLOR_BEAR
        val priceText = if (signal.price > 0) String.format(Locale.US, " · $%.4f", signal.price).trimEnd('0').trimEnd('.') else ""
        val pctText = String.format(Locale.US, "%+.2f%%", signal.changePct)

        val title = "$directionLabel · ${signal.symbol} (${signal.timeframe})"
        val body = "${signal.pattern} · $pctText$priceText"

        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_coinsniper)
            .setContentTitle(title)
            .setContentText(body)
            .setColor(color)
            .setColorized(true)
            .setStyle(NotificationCompat.BigTextStyle().bigText("$body\nTap to open live chart."))
            .setPriority(if (prefs.alertTone == AlertTone.SILENT) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(buildChartDeepLinkIntent(context, signal.symbol, signal.timeframe, signal.pattern))
            .build()

        val id = (signal.symbol + signal.timeframe).hashCode() and 0x7FFFFFFF
        nm.notify(id, notification)
        return true
    }

    fun buildSilentForegroundNotification(context: Context, statusText: String): Notification {
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val openPi = PendingIntent.getActivity(
            context,
            AppConfig.NOTIFICATION_ID_FGS,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(context, ScannerForegroundService::class.java).apply {
            action = ScannerForegroundService.ACTION_STOP
        }
        val stopPi = PendingIntent.getService(
            context,
            AppConfig.NOTIFICATION_ID_FGS + 1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(context, AppConfig.CHANNEL_FGS)
            .setSmallIcon(R.drawable.ic_stat_coinsniper)
            .setContentTitle("Coins Sniper · Live Scanner")
            .setContentText(statusText)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPi)
            .addAction(0, context.getString(R.string.fgs_stop), stopPi)
            .build()
    }
}
