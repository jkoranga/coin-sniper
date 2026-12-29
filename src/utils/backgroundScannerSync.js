// Send each signed-in user's scanner settings to the configured Cloudflare Worker.
// Preview builds must set VITE_SCANNER_WORKER_URL to the isolated test Worker.
// No fallback to production: this prevents preview builds from writing to live scanner data.
const WORKER_URL = (import.meta.env.VITE_SCANNER_WORKER_URL || '').replace(/\/$/, '')

const DELTA_TFS = ['1m','3m','5m','15m','30m','1h','4h','1d']

const pendingSyncs = new Map()

export function syncBackgroundScanner(firebaseUser, settings) {
  const uid = firebaseUser?.uid
  if (!uid) return Promise.resolve(false)
  const prior = pendingSyncs.get(uid) ?? Promise.resolve()
  const next = prior.then(() => sendBackgroundSettings(firebaseUser, settings))
  pendingSyncs.set(uid, next)
  return next.finally(() => {
    if (pendingSyncs.get(uid) === next) pendingSyncs.delete(uid)
  })
}

async function sendBackgroundSettings(firebaseUser, settings) {
  if (!firebaseUser || !WORKER_URL) {
    if (!WORKER_URL) console.warn('[CoinSniper] Background scanner URL is not configured for this build.')
    return false
  }
  try {
    const idToken = await firebaseUser.getIdToken()
    const patterns = (settings.customPatterns || [])
      .filter(pattern => pattern.enabled === true && pattern.notifyEnabled !== false)
      .map(pattern => ({
        ...pattern,
        notifyEnabled: true,
        conditions: (pattern.conditions || []).filter(condition => condition.enabled === true),
      }))
    const payload = {
      enabled: Boolean(
        (settings.tgOn && settings.tgToken && settings.tgChatId) ||
        (settings.webPushOn && settings.pushToken)
      ),
      tgOn: Boolean(settings.tgOn),
      tgToken: settings.tgOn ? (settings.tgToken || '') : '',
      tgChatId: settings.tgOn ? (settings.tgChatId || '') : '',
      webPushOn: Boolean(settings.webPushOn),
      pushToken: settings.webPushOn ? (settings.pushToken || '') : '',
      patterns,
      timeframes: DELTA_TFS.filter(tf =>
        patterns.some(pattern => Array.isArray(pattern.tfs) && pattern.tfs.includes(tf) && pattern.conditions.length > 0)
      ),
      scanModeByTf: Object.fromEntries(DELTA_TFS.map(tf => [
        tf, settings[`delta_scanMode_${tf}`] ?? settings.scanMode ?? 'all',
      ])),
      customPairs: Array.isArray(settings.customPairs) ? settings.customPairs : [],
      volumeFilter: settings.volumeFilter || 'all',
      symbolSet: settings.symbolSet || 'all',
      scanInterval: settings.scanInterval || '3m',
      autoScan: Boolean(settings.autoScan),
      dedupMsByTf: Object.fromEntries(DELTA_TFS.map(tf => {
        const value = settings[`delta_dedupInt_${tf}`] ?? settings.dedupInterval ?? '3m'
        const ms = { '15s':15000, '30s':30000, '1m':60000, '3m':180000, '5m':300000, '15m':900000, '30m':1800000, '1h':3600000, '4h':14400000, '1d':86400000 }
        return [tf, ms[value] || 180000]
      })),
      updatedAt: Date.now(),
    }

    const response = await fetch(`${WORKER_URL}/sync`, {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      console.warn('[CoinSniper] Background scanner sync rejected:', response.status)
      return false
    }
    return true
  } catch (error) {
    console.warn('[CoinSniper] Background scanner sync failed:', error?.message || error)
    return false
  }
}
