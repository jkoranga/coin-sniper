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
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.Locale

object AlertNotifier {

    private val COLOR_BULL = Color.parseColor("#10B981")
    private val COLOR_BEAR = Color.parseColor("#EF4444")
    private val previewHandler = Handler(Looper.getMainLooper())
    private var activePreviewRingtone: Ringtone? = null
    private val stopPreviewRunnable = Runnable { stopPreviewTone() }

    private data class CardTheme(
        val bgRes: Int,
        val badgeRes: Int,
        val dirTextColor: Int,
        val pctColor: Int,
        val patternColor: Int,
        val accentColor: Int
    )

    private fun resolveCardTheme(style: NotificationCardStyle, isBull: Boolean): CardTheme = when (style) {
        NotificationCardStyle.EMERALD_CRIMSON -> if (isBull) {
            CardTheme(R.drawable.bg_notif_up, R.drawable.bg_notif_badge_up, Color.parseColor("#ECFDF5"), Color.parseColor("#A7F3D0"), Color.parseColor("#F0FDF4"), COLOR_BULL)
        } else {
            CardTheme(R.drawable.bg_notif_down, R.drawable.bg_notif_badge_down, Color.parseColor("#FEF2F2"), Color.parseColor("#FECACA"), Color.parseColor("#FEF2F2"), COLOR_BEAR)
        }
        NotificationCardStyle.OBSIDIAN_STRIP -> if (isBull) {
            CardTheme(R.drawable.bg_notif_s2_up, R.drawable.bg_notif_badge_up, Color.parseColor("#6EE7B7"), Color.parseColor("#34D399"), Color.parseColor("#E2E8F0"), COLOR_BULL)
        } else {
            CardTheme(R.drawable.bg_notif_s2_down, R.drawable.bg_notif_badge_down, Color.parseColor("#FCA5A5"), Color.parseColor("#F87171"), Color.parseColor("#E2E8F0"), COLOR_BEAR)
        }
        NotificationCardStyle.NEON_GLOW -> if (isBull) {
            CardTheme(R.drawable.bg_notif_s3_up, R.drawable.bg_notif_badge_up, Color.parseColor("#DCFCE7"), Color.parseColor("#4ADE80"), Color.parseColor("#DCFCE7"), Color.parseColor("#22C55E"))
        } else {
            CardTheme(R.drawable.bg_notif_s3_down, R.drawable.bg_notif_badge_down, Color.parseColor("#FFE4E6"), Color.parseColor("#FB7185"), Color.parseColor("#FFE4E6"), Color.parseColor("#F43F5E"))
        }
        NotificationCardStyle.BRAND_TOPBAR -> if (isBull) {
            CardTheme(R.drawable.bg_notif_s4_up, R.drawable.bg_notif_s4_badge_up, Color.parseColor("#D9F99D"), Color.parseColor("#BEF264"), Color.parseColor("#E2E8F0"), Color.parseColor("#84CC16"))
        } else {
            CardTheme(R.drawable.bg_notif_s4_down, R.drawable.bg_notif_s4_badge_down, Color.parseColor("#FFEDD5"), Color.parseColor("#FDBA74"), Color.parseColor("#E2E8F0"), Color.parseColor("#F97316"))
        }
        NotificationCardStyle.TEAL_GLASS -> if (isBull) {
            CardTheme(R.drawable.bg_notif_s5_up, R.drawable.bg_notif_s5_badge_up, Color.parseColor("#CCFBF1"), Color.parseColor("#5EEAD4"), Color.parseColor("#CCFBF1"), Color.parseColor("#2DD4BF"))
        } else {
            CardTheme(R.drawable.bg_notif_s5_down, R.drawable.bg_notif_s5_badge_down, Color.parseColor("#FFE4E6"), Color.parseColor("#FDA4AF"), Color.parseColor("#FFE4E6"), Color.parseColor("#FB7185"))
        }
    }

    fun stopPreviewTone() {
        previewHandler.removeCallbacks(stopPreviewRunnable)
        runCatching {
            if (activePreviewRingtone?.isPlaying == true) {
                activePreviewRingtone?.stop()
            }
        }
        activePreviewRingtone = null
    }

    fun previewTone(context: Context, tone: AlertTone, customUri: Uri? = null) {
        previewHandler.post {
            stopPreviewTone()
            if (tone == AlertTone.SILENT) return@post
            val uri = resolveSoundUri(context, tone, customUri) ?: return@post
            runCatching {
                val ringtone = RingtoneManager.getRingtone(context.applicationContext, uri) ?: return@runCatching
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    ringtone.isLooping = false
                }
                ringtone.audioAttributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
                activePreviewRingtone = ringtone
                ringtone.play()
                // Guarantee single short preview even for alarm/ringtone default sounds
                previewHandler.postDelayed(stopPreviewRunnable, 2_200L)
            }
        }
    }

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
        else -> "${AppConfig.CHANNEL_ALERTS_PREFIX}v2_${tone.id}"
    }

    private fun resolveSoundUri(context: Context, tone: AlertTone, customUri: Uri?): Uri? {
        val pkg = context.packageName
        return when (tone) {
            AlertTone.SILENT -> null
            AlertTone.RADAR_PING -> Uri.parse("android.resource://$pkg/${R.raw.tone_radar_ping}")
            AlertTone.BULL_CHIME -> Uri.parse("android.resource://$pkg/${R.raw.tone_bull_chime}")
            AlertTone.BEAR_PULSE -> Uri.parse("android.resource://$pkg/${R.raw.tone_bear_pulse}")
            AlertTone.SOFT_BELL -> Uri.parse("android.resource://$pkg/${R.raw.tone_soft_bell}")
            AlertTone.CUSTOM -> customUri ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        }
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
                    val sound = resolveSoundUri(context, tone, customUri)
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
        signal: SignalRecord,
        style: NotificationCardStyle
    ): RemoteViews {
        val isBull = signal.isBull
        val theme = resolveCardTheme(style, isBull)
        val pctText = String.format(Locale.US, "%+.2f%%", signal.changePct)
        val dirText = if (isBull) "▲ UP" else "▼ DOWN"

        return RemoteViews(context.packageName, layoutRes).apply {
            setInt(R.id.notifRoot, "setBackgroundResource", theme.bgRes)
            setInt(R.id.tvNotifDir, "setBackgroundResource", theme.badgeRes)
            setTextViewText(R.id.tvNotifDir, dirText)
            setTextColor(R.id.tvNotifDir, theme.dirTextColor)
            setTextViewText(R.id.tvNotifAsset, signal.symbol)
            setTextViewText(R.id.tvNotifTf, signal.timeframe)
            setTextViewText(R.id.tvNotifChange, pctText)
            setTextColor(R.id.tvNotifChange, theme.pctColor)
            setTextViewText(R.id.tvNotifPattern, signal.pattern)
            setTextColor(R.id.tvNotifPattern, theme.patternColor)
        }
    }

    /**
     * Posts a color-graded notification styled with the user's selected card theme (1 of 5),
     * focused strictly on: Pattern Name, Asset Name, Timeframe, and Change %.
     */
    fun postSignalAlert(context: Context, signal: SignalRecord): Boolean {
        if (!hasNotificationPermission(context)) return false
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val prefs = AlertPreferences(context)
        val style = prefs.cardStyle
        val theme = resolveCardTheme(style, signal.isBull)
        val channelId = ensureAlertChannel(context, nm, prefs.alertTone, prefs.getCustomUriOrNull())

        val dirLabel = if (signal.isBull) "▲ UP" else "▼ DOWN"
        val pctText = String.format(Locale.US, "%+.2f%%", signal.changePct)
        val fallbackTitle = "$dirLabel · ${signal.symbol} (${signal.timeframe})  $pctText"
        val fallbackBody = signal.pattern

        val collapsedView = buildPatternRemoteViews(context, R.layout.notification_pattern_collapsed, signal, style)
        val expandedView = buildPatternRemoteViews(context, R.layout.notification_pattern_expanded, signal, style)

        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_coinsniper)
            .setContentTitle(fallbackTitle)
            .setContentText(fallbackBody)
            .setColor(theme.accentColor)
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
