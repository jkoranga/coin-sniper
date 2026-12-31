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
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.Locale

object AlertNotifier {

    private val COLOR_BULL = Color.parseColor("#10B981")
    private val COLOR_BEAR = Color.parseColor("#EF4444")

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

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

    fun buildChartDeepLinkIntent(
        context: Context,
        symbol: String,
        timeframe: String,
        pattern: String,
        isBull: Boolean = true,
        changePct: Double = 0.0,
        timestampMillis: Long = System.currentTimeMillis()
    ): PendingIntent {
        val side = if (isBull) "bull" else "bear"
        val uri = Uri.Builder()
            .scheme("coinsniper")
            .authority("chart")
            .appendQueryParameter("symbol", symbol)
            .appendQueryParameter("tf", timeframe)
            .appendQueryParameter("pattern", pattern)
            .appendQueryParameter("side", side)
            .appendQueryParameter("changePct", changePct.toString())
            .appendQueryParameter("time", timestampMillis.toString())
            .build()
        val intent = Intent(Intent.ACTION_VIEW, uri, context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(AppConfig.EXTRA_CHART_SYMBOL, symbol)
            putExtra(AppConfig.EXTRA_CHART_TF, timeframe)
            putExtra(AppConfig.EXTRA_CHART_PATTERN, pattern)
            putExtra(AppConfig.EXTRA_CHART_SIDE, side)
            putExtra(AppConfig.EXTRA_CHART_CHANGE_PCT, changePct)
            putExtra(AppConfig.EXTRA_CHART_TIME, timestampMillis)
        }
        val reqCode = (symbol + timeframe + pattern + side).hashCode()
        return PendingIntent.getActivity(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildPatternRemoteViews(
        context: Context,
        layoutRes: Int,
        signal: SignalRecord
    ): RemoteViews {
        val isBull = signal.isBull
        val pctText = String.format(Locale.US, "%+.2f%%", signal.changePct)
        val dirText = if (isBull) "▲ UP" else "▼ DOWN"
        val bgRes = if (isBull) R.drawable.bg_notif_up else R.drawable.bg_notif_down
        val badgeRes = if (isBull) R.drawable.bg_notif_badge_up else R.drawable.bg_notif_badge_down
        val pctColor = if (isBull) Color.parseColor("#A7F3D0") else Color.parseColor("#FECACA")
        val patternColor = if (isBull) Color.parseColor("#F0FDF4") else Color.parseColor("#FEF2F2")

        return RemoteViews(context.packageName, layoutRes).apply {
            setInt(R.id.notifRoot, "setBackgroundResource", bgRes)
            setInt(R.id.tvNotifDir, "setBackgroundResource", badgeRes)
            setTextViewText(R.id.tvNotifDir, dirText)
            setTextViewText(R.id.tvNotifAsset, signal.symbol)
            setTextViewText(R.id.tvNotifTf, signal.timeframe)
            setTextViewText(R.id.tvNotifChange, pctText)
            setTextColor(R.id.tvNotifChange, pctColor)
            setTextViewText(R.id.tvNotifPattern, signal.pattern)
            setTextColor(R.id.tvNotifPattern, patternColor)
        }
    }

    /**
     * Posts a color-graded emerald (UP) / crimson (DOWN) notification focused strictly on:
     * Pattern Name, Asset Name, Timeframe, and Change %.
     */
    fun postSignalAlert(context: Context, signal: SignalRecord): Boolean {
        if (!hasNotificationPermission(context)) return false
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val prefs = AlertPreferences(context)
        val channelId = ensureAlertChannel(context, nm, prefs.alertTone, prefs.getCustomUriOrNull())

        val dirLabel = if (signal.isBull) "▲ UP" else "▼ DOWN"
        val pctText = String.format(Locale.US, "%+.2f%%", signal.changePct)
        val fallbackTitle = "$dirLabel · ${signal.symbol} (${signal.timeframe})  $pctText"
        val fallbackBody = signal.pattern

        val collapsedView = buildPatternRemoteViews(context, R.layout.notification_pattern_collapsed, signal)
        val expandedView = buildPatternRemoteViews(context, R.layout.notification_pattern_expanded, signal)

        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_coinsniper)
            .setContentTitle(fallbackTitle)
            .setContentText(fallbackBody)
            .setColor(if (signal.isBull) COLOR_BULL else COLOR_BEAR)
            .setCustomContentView(collapsedView)
            .setCustomBigContentView(expandedView)
            .setCustomHeadsUpContentView(collapsedView)
            .setStyle(NotificationCompat.DecoratedCustomViewStyle())
            .setPriority(if (prefs.alertTone == AlertTone.SILENT) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(
                buildChartDeepLinkIntent(
                    context = context,
                    symbol = signal.symbol,
                    timeframe = signal.timeframe,
                    pattern = signal.pattern,
                    isBull = signal.isBull,
                    changePct = signal.changePct,
                    timestampMillis = signal.timestampMillis
                )
            )
            .build()

        val id = (signal.symbol + signal.timeframe + signal.pattern).hashCode() and 0x7FFFFFFF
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
            .setContentTitle("Coins Sniper · Background Pattern Alerts")
            .setContentText(statusText)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPi)
            .addAction(0, context.getString(R.string.fgs_stop), stopPi)
            .build()
    }
}
