import { getApp } from 'firebase/app'
import { getMessaging, getToken, onMessage } from 'firebase/messaging'

const VAPID_PUBLIC_KEY = 'BOFx8esZCZ5pxJXzZjsnaARvY43sCM8xK-yYQst0LjDeEAKQhCc25FbUvmjWyxhr0l7RycnTW0v247tI_U_hvHw'

export async function registerWebPush() {
  // Inside Coins Sniper Android APK, use native POST_NOTIFICATIONS + colored UP/DOWN alert channels
  if (typeof window !== 'undefined' && window.CoinsSniperNative?.setBackgroundAlertsEnabled) {
    window.CoinsSniperNative.setBackgroundAlertsEnabled(true)
    return 'android-native-pattern-alerts'
  }

  if (!('serviceWorker' in navigator) || !('Notification' in window)) {
    throw new Error('This browser does not support Web Push.')
  }
  if (Notification.permission !== 'granted') {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') throw new Error('Notification permission was not granted.')
  }
  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js')
  await navigator.serviceWorker.ready
  const messaging = getMessaging(getApp())
  const token = await getToken(messaging, {
    vapidKey: VAPID_PUBLIC_KEY,
    serviceWorkerRegistration: registration,
  })
  if (!token) throw new Error('Could not create a push registration token.')
  return token
}

export async function sendWebPushTest() {
  if (typeof window !== 'undefined' && window.CoinsSniperNative?.sendTestPatternAlert) {
    window.CoinsSniperNative.sendTestPatternAlert(true)
    return { ok: true, mode: 'android-native' }
  }
  const { getAuth } = await import('firebase/auth')
  const user = getAuth(getApp()).currentUser
  if (!user) throw new Error('Please sign in first.')
  const workerUrl = (import.meta.env.VITE_SCANNER_WORKER_URL || '').replace(/\/$/, '')
  if (!workerUrl) {
    // Fallback to local pattern-based Service Worker test notification when no worker URL is configured
    const ok = await showLocalScannerNotification({
      symbol: 'BTCUSDT',
      timeframe: '15m',
      side: 'bull',
      scannerName: 'Test Pattern Signal',
      price: 0,
      dailyChangePct: 2.5,
      hourlyChangePct: 0.8,
      time: Date.now(),
    }, () => true)
    if (!ok) throw new Error('Enable notifications permission first.')
    return { ok: true, mode: 'local-sw' }
  }
  const idToken = await user.getIdToken()
  const response = await fetch(workerUrl + '/test-push', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + idToken },
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || !result.ok) throw new Error(result.error || 'Test push failed.')
  return result
}

export async function listenForForegroundMessages() {
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return () => {}

  const messaging = getMessaging(getApp())
  const unsubscribe = onMessage(messaging, async payload => {
    const data = payload.data || {}
    // Only display alerts that carry a real pattern signal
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

    if (Notification.permission !== 'granted') return
    const title = payload.notification?.title || data.title || 'Coin Sniper Pattern Alert'
    const body = payload.notification?.body || data.body || 'A matched pattern signal is available.'
    const options = {
      body,
      icon: '/favicon.png',
      badge: '/favicon.png',
      data: { ...data },
      tag: [data.symbol, data.timeframe, data.side, patternName].filter(Boolean).join('-') || 'coin-sniper-alert',
      renotify: true,
      timestamp: Number(data.time) || Date.now(),
      actions: [{ action: 'chart', title: 'Open Chart' }],
    }

    try {
      const registration = await navigator.serviceWorker.getRegistration()
        || await navigator.serviceWorker.register('/firebase-messaging-sw.js')
      await registration.showNotification(title, options)
    } catch (error) {
      console.warn('[CoinSniper] Could not show foreground push notification:', error?.message || error)
    }
  })

  return unsubscribe
}

// Local pattern-signal notifications: only fires for actual matched patterns.
// Routes to native colored UP/DOWN Android alert cards when inside the APK.
export async function showLocalScannerNotification(alert, enabled = () => true) {
  if (!enabled() || !alert?.symbol || !alert?.scannerName) return false

  if (typeof window !== 'undefined' && window.CoinsSniperNative?.notifyPatternSignal) {
    const price = Number(alert.price || alert.entryPrice || alert.close || 0)
    const changePct = Number(alert.dailyChangePct ?? alert.hourlyChangePct ?? 0)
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
  const change = value => value != null && Number.isFinite(Number(value)) ? (Number(value) >= 0 ? '+' : '') + Number(value).toFixed(2) + '%' : 'N/A'
  const title = (alert.side === 'bull' ? '🟢 UP' : '🔴 DOWN') + ' · ' + alert.symbol + ' (' + alert.timeframe + ')'
  await registration.showNotification(title, {
    body: [alert.scannerName, '24h: ' + change(alert.dailyChangePct) + ' | 1h: ' + change(alert.hourlyChangePct)].join('\n'),
    icon: '/favicon.png', badge: '/favicon.png',
    data: { symbol: alert.symbol, timeframe: alert.timeframe, side: alert.side, scannerName: alert.scannerName, time: alert.time },
    tag: [alert.symbol, alert.timeframe, alert.side, alert.scannerName].join('-'),
    renotify: true, timestamp: alert.time || Date.now(),
    actions: [{ action: 'chart', title: 'Open Chart' }],
  })
  return true
}
