import { getApp } from 'firebase/app'
import { getMessaging, getToken, onMessage } from 'firebase/messaging'

const VAPID_PUBLIC_KEY = 'BOFx8esZCZ5pxJXzZjsnaARvY43sCM8xK-yYQst0LjDeEAKQhCc25FbUvmjWyxhr0l7RycnTW0v247tI_U_hvHw'

export async function registerWebPush() {
  // Inside Coins Sniper Android APK, enable native POST_NOTIFICATIONS + on-device pattern alerts (0 Cloudflare dependency).
  if (typeof window !== 'undefined' && window.CoinsSniperNative?.setBackgroundAlertsEnabled) {
    window.CoinsSniperNative.setBackgroundAlertsEnabled(true)
    return 'android-native-pattern-alerts'
  }

  if (!('serviceWorker' in navigator) || !('Notification' in window)) {
    throw new Error('This browser does not support notifications.')
  }
  if (Notification.permission !== 'granted') {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') throw new Error('Notification permission was not granted.')
  }
  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js')
  await navigator.serviceWorker.ready
  try {
    const messaging = getMessaging(getApp())
    const token = await getToken(messaging, {
      vapidKey: VAPID_PUBLIC_KEY,
      serviceWorkerRegistration: registration,
    })
    return token || 'local-sw-notifications'
  } catch {
    return 'local-sw-notifications'
  }
}

export async function sendWebPushTest() {
  if (typeof window !== 'undefined' && window.CoinsSniperNative?.sendTestPatternAlert) {
    window.CoinsSniperNative.sendTestPatternAlert(true)
    return { ok: true, mode: 'android-native' }
  }
  const ok = await showLocalScannerNotification({
    symbol: 'BTCUSDT',
    timeframe: '15m',
    side: 'bull',
    scannerName: 'EMA 9/20 Cross (Test)',
    dailyChangePct: 3.42,
    hourlyChangePct: 1.15,
    time: Date.now(),
  }, () => true)
  if (!ok) throw new Error('Enable notifications permission first.')
  return { ok: true, mode: 'local-sw' }
}

export async function listenForForegroundMessages() {
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return () => {}

  try {
    const messaging = getMessaging(getApp())
    const unsubscribe = onMessage(messaging, async payload => {
      const data = payload.data || {}
      const patternName = data.scannerName || data.pattern || ''
      if (typeof window !== 'undefined' && window.CoinsSniperNative?.notifyPatternSignal && data.symbol && patternName) {
        window.CoinsSniperNative.notifyPatternSignal(
          String(data.symbol),
          String(data.timeframe || '15m'),
          String(data.side || 'bull'),
          String(patternName),
          Number(data.price || 0),
          Number(data.changePct || data.dailyChangePct || 0)
        )
        return
      }

      if (Notification.permission !== 'granted' || !data.symbol || !patternName) return
      await showLocalScannerNotification({
        symbol: data.symbol,
        timeframe: data.timeframe || '15m',
        side: data.side || 'bull',
        scannerName: patternName,
        dailyChangePct: data.changePct ?? data.dailyChangePct,
        time: Number(data.time) || Date.now(),
      }, () => true)
    })
    return unsubscribe
  } catch {
    return () => {}
  }
}

// Pattern-signal notification: focused strictly on Pattern Name, Asset, Timeframe, and Change %.
export async function showLocalScannerNotification(alert, enabled = () => true) {
  if (!enabled() || !alert?.symbol || !alert?.scannerName) return false

  const price = Number(alert.price || alert.entryPrice || alert.close || 0)
  const changePct = Number(alert.dailyChangePct ?? alert.gain ?? alert.hourlyChangePct ?? 0)
  if (typeof window !== 'undefined' && window.CoinsSniperNative?.notifyPatternSignal) {
    return Boolean(window.CoinsSniperNative.notifyPatternSignal(
      String(alert.symbol),
      String(alert.timeframe || '15m'),
      String(alert.side || 'bull'),
      String(alert.scannerName),
      Number.isFinite(price) ? price : 0,
      Number.isFinite(changePct) ? changePct : 0
    ))
  }

  if (!('Notification' in window) || Notification.permission !== 'granted' || !('serviceWorker' in navigator)) return false
  const registration = await navigator.serviceWorker.getRegistration() || await navigator.serviceWorker.register('/firebase-messaging-sw.js')
  if (!enabled()) return false
  const pctStr = Number.isFinite(changePct) ? (changePct >= 0 ? '+' : '') + changePct.toFixed(2) + '%' : ''
  const dir = alert.side === 'bull' ? '▲ UP' : '▼ DOWN'
  const title = `${dir} · ${alert.symbol} (${alert.timeframe})${pctStr ? '  ' + pctStr : ''}`
  await registration.showNotification(title, {
    body: String(alert.scannerName),
    icon: '/favicon.png', badge: '/favicon.png',
    data: { symbol: alert.symbol, timeframe: alert.timeframe, side: alert.side, scannerName: alert.scannerName, time: alert.time },
    tag: [alert.symbol, alert.timeframe, alert.side, alert.scannerName].join('-'),
    renotify: true, timestamp: alert.time || Date.now(),
    actions: [{ action: 'chart', title: 'Open Chart' }],
  })
  return true
}
