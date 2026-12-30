import { useState, useEffect, useCallback, useRef } from 'react'
import { saveSettingsToCloud, loadSettingsFromCloud, savePatternBinToCloud, loadPatternBinFromCloud, saveScanSettings, loadScanSettingsFromCloud, subscribeScanSettings, isScanField } from '../firebase.js'

const STORAGE_KEY = 'cfa_settings_v4'

const DEFAULT_30_PAIRS = [
  'BTCUSDT','ETHUSDT','BNBUSDT','SOLUSDT','XRPUSDT',
  'ADAUSDT','DOGEUSDT','AVAXUSDT','MATICUSDT','DOTUSDT',
  'LINKUSDT','UNIUSDT','LTCUSDT','ATOMUSDT','NEARUSDT',
  'APTUSDT','ARBUSDT','OPUSDT','INJUSDT','SUIUSDT',
  'SHIBUSDT','TRXUSDT','TONUSDT','FETUSDT','RNDRUSDT',
  'WIFUSDT','PEPEUSDT','FLOKIUSDT','TIAUSDT','JUPUSDT',
]

export const DEFAULTS = {
  timeframe:    '15m',
  scanInterval: '3m',
  darkMode:     true,
  symbolSet:    'top250',
  allAssetScope: 'crypto',
  concurrency: 12,
  cacheTtl: '1m',
  scanOnLoad: true,
  loopScan: false,
  customPairs:  DEFAULT_30_PAIRS,
  assetGroups: [],
  scanMode:       'all',
  autoScan:       true,
  viewMode:       'list',
  dedupInterval:  '15m',
  scannerEnabled: {},
  volumeFilter:  'all',
  resultFilter:  'all',
  patternsMode:  'all',
  patternTfs:    {},
  soundEnabled: true,
  tgOn:         false,
  webPushOn:    false,
  tgToken:      '',
  tgChatId:     '',
  wickEnabled:   true,
  wickTouchPct:  1.5,
  scoreFilterEnabled: false,
  scoreMin:           5,
  defaultSort:    'volume',
  defaultSortDir: 'desc',
  // Pattern lists — always present so Firestore full-overwrites never miss them
  customPatterns:  [],
  deletedPatterns: [],
  // Timestamps: track when critical fields were last saved locally
  _customPatternsAt:  0,
  _deletedPatternsAt: 0,
  _scanSettingsAt:    0,
}

// Fields that must be saved to cloud immediately (no debounce)
const CRITICAL_KEYS = new Set([
  // Pattern data
  'customPatterns', 'deletedPatterns',
  '_customPatternsAt', '_deletedPatternsAt',
  // Scanner toggles & TF assignments
  'scannerEnabled', 'patternTfs',
  // Scan settings (Settings tab)
  'symbolSet', 'scanInterval', 'dedupInterval', 'volumeFilter', 'assetGroups', 'selectedAssetGroupIds',
  'resultFilter', 'scanMode', 'patternsMode',
  'defaultSort', 'defaultSortDir',
  // Alert / notification settings
  'soundEnabled', 'tgOn', 'webPushOn', 'pushToken', 'tgToken', 'tgChatId',
  // Appearance
  'darkMode',
  // Signal strength
  'wickEnabled', 'wickTouchPct', 'scoreFilterEnabled', 'scoreMin',
])

function hasCriticalKey(patch) {
  if (typeof patch !== 'object' || patch === null) return false
  return Object.keys(patch).some(k =>
    CRITICAL_KEYS.has(k) ||
    k.startsWith('scannerEnabled_') ||
    k.startsWith('patternTfs_') ||
    k.startsWith('scanMode_') ||
    k.startsWith('dedupInterval_') ||
    k.startsWith('resultFilter_') ||
    k.startsWith('volumeFilter_')
  )
}

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }

// Stamp missing condition ids onto patterns loaded from storage
function normalizeLoadedPatterns(patterns) {
  if (!Array.isArray(patterns)) return []
  return patterns.map(p => ({
    ...p,
    conditions: (p.conditions || []).map(c => ({
      htfTf: null,
      rangeCheck: false,
      rangeMode: 'all',
      ...c,
      id: c.id || uid(),
    })),
  }))
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { settings: DEFAULTS, isFirstVisit: true }
    const parsed = JSON.parse(raw)
    if (parsed.customPatterns) parsed.customPatterns = normalizeLoadedPatterns(parsed.customPatterns)
    const merged = { ...DEFAULTS, ...parsed }
    // Stamp _scanSettingsAt = now so this browser's local scan settings
    // are always treated as "current session" — prevents onSnapshot from
    // overwriting them with stale cloud data on page refresh.
    merged._scanSettingsAt = parsed._scanSettingsAt || 0
    // NOTE: deliberately do NOT stamp _deletedPatternsAt / _customPatternsAt here.
    // Doing so would make a fresh/empty local trash array look "newer" than real
    // cloud data, causing mergeCloud to wrongly prefer the empty local array and
    // wipe out the user's actual trash/patterns on login. Leave these at whatever
    // value localStorage had (0 if this device has never saved anything) so cloud
    // (with a real, non-zero timestamp) correctly wins when this device is fresh.
    return { settings: merged, isFirstVisit: false }
  } catch { return { settings: DEFAULTS, isFirstVisit: true } }
}

export function useSettings(firebaseUser) {
  const loaded = load()
  const [settings, setSettings] = useState(loaded.settings)
  const isFirstVisit = useRef(loaded.isFirstVisit)
  const [cloudSynced, setCloudSynced] = useState(false)
  const [cloudSaving, setCloudSaving] = useState(false)
  const saveTimeoutRef = useRef(null)
  const prevUidRef = useRef(null)
  // Always holds the latest settings — readable synchronously in callbacks
  const settingsRef = useRef(loaded.settings)

  // Keep settingsRef in sync AND persist to localStorage on every state change
  useEffect(() => {
    settingsRef.current = settings
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)) } catch {}
  }, [settings])

  // Sync enabled alert patterns (notifyEnabled === true) directly to the native Android scanner.
  // Zero Cloudflare / server dependency — runs 100% locally on device.
  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.CoinsSniperNative : null
    if (!bridge?.syncPatternsForAlerts) return
    const alertPatterns = (settings.customPatterns || [])
      .filter(pattern => pattern?.enabled === true && pattern?.notifyEnabled === true)
      .map(pattern => ({
        id: pattern.id,
        name: pattern.name || 'Pattern',
        side: pattern.side === 'bear' ? 'bear' : 'bull',
        tfs: Array.isArray(pattern.tfs) ? pattern.tfs : [],
        enabled: true,
        notifyEnabled: true,
        conditions: (pattern.conditions || []).filter(c => c && c.enabled !== false),
      }))
      .filter(pattern => pattern.tfs.length > 0 && pattern.conditions.length > 0)
    try {
      bridge.syncPatternsForAlerts(JSON.stringify(alertPatterns))
    } catch (err) {
      console.warn('[CoinSniper] Android pattern sync failed:', err?.message || err)
    }
  }, [settings.customPatterns])

  // ── Direct cloud save (no debounce) ───────────────────────
  const saveNow = useCallback(async (overrideSettings) => {
    const uid = firebaseUser?.uid
    if (!uid) return false
    clearTimeout(saveTimeoutRef.current)
    const toSave = overrideSettings ?? settingsRef.current
    setCloudSaving(true)
    const ok = await saveSettingsToCloud(uid, toSave)
    if (ok) setCloudSynced(true)
    setCloudSaving(false)
    return ok
  }, [firebaseUser])

  // ── Shared helper: merge cloud snapshot into local state ──────────────────
  // Returns the merged object (does NOT call setSettings — caller does that).
  // Rule: cloud wins unless local timestamp is STRICTLY newer.
  // We do NOT push the merged result back to Firestore here; callers decide
  // whether to do that (login does, tab-focus does not — to avoid a write
  // storm when many tabs are open).
  const mergeCloud = useCallback((prev, cloud) => {
    const { _savedAt: cloudSavedAt, ...clean } = cloud
    const localSavedAt = prev._savedAt || 0

    // If local was saved more recently than cloud, keep local values for
    // all non-pattern settings (scanInterval, volumeFilter, symbolSet, etc.)
    // This prevents cloud overwriting a change the user just made before
    // Firebase had time to sync it.
    const base = localSavedAt > (cloudSavedAt || 0) ? { ...clean, ...prev } : { ...prev, ...clean }
    const merged = { ...base }

    // Per-field protection: if local scan settings are newer, keep them
    const localScanAt = prev._scanSettingsAt || 0
    const cloudScanAt = clean._scanSettingsAt || 0
    if (localScanAt > cloudScanAt) {
      const SF = ['scanOnLoad','loopScan','allAssetScope','concurrency','cacheTtl','defaultSort','defaultSortDir','defaultViewMode','defaultResultFilter','timeframe','scanInterval','symbolSet','customPairs','assetGroups','selectedAssetGroupIds','scanMode','dedupInterval','volumeFilter','resultFilter','patternsMode','autoScan','viewMode','scannerEnabled']
      SF.forEach(k => { merged[k] = prev[k] })
      Object.keys(prev).forEach(k => {
        if (k.startsWith('scanMode_') || k.startsWith('dedupInterval_') ||
            k.startsWith('resultFilter_') || k.startsWith('volumeFilter_') ||
            k.startsWith('scannerEnabled_')) { merged[k] = prev[k] }
      })
      merged._scanSettingsAt = localScanAt
    }

    // Pattern arrays are timestamp-authoritative, including intentional empty arrays.
    // A timestamp of 0 means this device has no local change; a newer non-zero
    // timestamp means the user deliberately changed the list (including clearing it).
    const localAt = prev._customPatternsAt || 0
    const cloudAt = clean._customPatternsAt || 0
    if (localAt > cloudAt) {
      merged.customPatterns = prev.customPatterns ?? []
      merged._customPatternsAt = localAt
    } else {
      merged.customPatterns = clean.customPatterns ?? prev.customPatterns ?? []
      merged._customPatternsAt = cloudAt || localAt
    }

    // Normalize patterns from either source — stamp missing condition ids
    merged.customPatterns = normalizeLoadedPatterns(merged.customPatterns)

    // Trash follows the same rule: an intentionally emptied Bin must stay empty
    // after reload/login; a fresh device (timestamp 0) still receives cloud data.
    const localTrAt = prev._deletedPatternsAt || 0
    const cloudTrAt = clean._deletedPatternsAt || 0
    if (localTrAt > cloudTrAt) {
      merged.deletedPatterns = prev.deletedPatterns ?? []
      merged._deletedPatternsAt = localTrAt
    } else {
      merged.deletedPatterns = clean.deletedPatterns ?? prev.deletedPatterns ?? []
      merged._deletedPatternsAt = cloudTrAt || localTrAt
    }

    return merged
  }, [])

  // ── Cloud load on login ────────────────────────────────────
  useEffect(() => {
    const uid = firebaseUser?.uid
    if (!uid || uid === prevUidRef.current) return
    prevUidRef.current = uid
    setCloudSynced(false)

    Promise.all([loadSettingsFromCloud(uid), loadPatternBinFromCloud(uid), loadScanSettingsFromCloud(uid)]).then(([cloud, binCloud, scanCloud]) => {
      if (!cloud) {
        // Settings doc may be new while the dedicated scan-config already
        // exists (for example after a partial migration). Never discard it.
        const firstSettings = { ...settingsRef.current }
        if (scanCloud) {
          Object.keys(scanCloud).forEach(k => {
            if (k !== '_savedAt' && isScanField(k)) firstSettings[k] = scanCloud[k]
          })
          firstSettings._scanSettingsAt = scanCloud._savedAt || Date.now()
        }
        if (binCloud && Array.isArray(binCloud.deletedPatterns)) {
          firstSettings.deletedPatterns = binCloud.deletedPatterns
          firstSettings._deletedPatternsAt = Math.max(firstSettings._deletedPatternsAt || 0, binCloud.updatedAt || 0)
        } else {
          savePatternBinToCloud(uid, firstSettings.deletedPatterns || [])
        }
        settingsRef.current = firstSettings
        setSettings(firstSettings)
        saveSettingsToCloud(uid, firstSettings).then(() => setCloudSynced(true))
        if (!scanCloud) saveScanSettings(uid, firstSettings)
        return
      }
      // IMPORTANT: compute merged OUTSIDE setSettings so we can pass it
      // directly to saveSettingsToCloud below. setSettings(fn) is async —
      // reading settingsRef.current after calling setSettings but before
      // React processes the updater returns the stale PRE-merge value,
      // which would immediately overwrite Firestore with the old (empty)
      // trash and wipe out patterns that were correctly loaded from cloud.
      const currentLocal = settingsRef.current
      const merged = mergeCloud(currentLocal, cloud)
      // The dedicated scan-config document is the source of truth for scan
      // preferences. Load it explicitly on login; onSnapshot's first event is
      // intentionally ignored to prevent stale initial echoes.
      if (scanCloud) {
        Object.keys(scanCloud).forEach(k => {
          if (k !== '_savedAt' && isScanField(k)) merged[k] = scanCloud[k]
        })
        merged._scanSettingsAt = scanCloud._savedAt || Date.now()
      }
      // Dedicated Bin document is authoritative when it exists.
      if (binCloud && Array.isArray(binCloud.deletedPatterns)) {
        merged.deletedPatterns = binCloud.deletedPatterns
        merged._deletedPatternsAt = Math.max(merged._deletedPatternsAt || 0, binCloud.updatedAt || 0)
      } else {
        // One-time migration for accounts created before the dedicated Bin existed.
        savePatternBinToCloud(uid, merged.deletedPatterns || [])
      }
      settingsRef.current = merged   // sync ref immediately
      setSettings(merged)            // trigger re-render + localStorage persist

      // Push merged state back to Firestore using the local `merged` reference
      // (NOT settingsRef.current — React may not have processed the setState yet).
      saveSettingsToCloud(uid, merged).then(() => setCloudSynced(true))
      if (!scanCloud) saveScanSettings(uid, merged)
    })
  }, [firebaseUser, saveNow, mergeCloud])

  // ── Re-sync from cloud when tab becomes visible ────────────
  // This is the key fix for cross-browser sync: when Chrome regains focus
  // after changes were made in Brave (or any other browser/tab), we silently
  // pull the latest cloud state. If cloud is newer, it wins automatically
  // via mergeCloud's timestamp logic. We do NOT push back to Firestore here
  // (no write storm), and we do NOT show a loading spinner — it's invisible.
  useEffect(() => {
    const uid = firebaseUser?.uid
    if (!uid) return

    function handleVisibilityChange() {
      if (document.visibilityState !== 'visible') return
      Promise.all([loadSettingsFromCloud(uid), loadPatternBinFromCloud(uid), loadScanSettingsFromCloud(uid)]).then(([cloud, binCloud, scanCloud]) => {
        if (!cloud) return
        // Compute merged outside setSettings to avoid reading stale settingsRef
        const visLocal = settingsRef.current
        const visMerged = mergeCloud(visLocal, cloud)
        if (scanCloud) {
          Object.keys(scanCloud).forEach(k => {
            if (k !== '_savedAt' && isScanField(k)) visMerged[k] = scanCloud[k]
          })
          visMerged._scanSettingsAt = scanCloud._savedAt || visMerged._scanSettingsAt || 0
        }
        if (binCloud && Array.isArray(binCloud.deletedPatterns)) {
          visMerged.deletedPatterns = binCloud.deletedPatterns
          visMerged._deletedPatternsAt = Math.max(visMerged._deletedPatternsAt || 0, binCloud.updatedAt || 0)
        }
        const visChanged = Object.keys(visMerged).some(k => visMerged[k] !== visLocal[k])
        if (visChanged) {
          settingsRef.current = visMerged
          setSettings(visMerged)
        }
      })
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [firebaseUser, mergeCloud])

  // ── Real-time scan settings listener ──────────────────────────────────────
  // subscribeScanSettings uses onSnapshot so any change in another browser/tab
  // arrives here instantly without polling. Cloud always wins for scan settings
  // (highest _savedAt wins) because they have no local pending work like patterns do.
  useEffect(() => {
    const uid = firebaseUser?.uid
    if (!uid) return
    // Record when we started the subscription so we can ignore the
    // immediate "echo" snapshot that Firestore fires on subscription open.
    const subStartAt = Date.now()

    const unsub = subscribeScanSettings(uid, (cloudScan) => {
      const cloudAt = cloudScan._savedAt || 0
      // Ignore the initial snapshot echo fired right after subscribe —
      // it always contains the old cloud state and would overwrite
      // settings the user already has loaded locally on this page.
      const elapsed = Date.now() - subStartAt
      if (elapsed < 3000) return // skip first echo (fires within ~200ms)
      setSettings(prev => {
        const localAt = prev._scanSettingsAt || 0
        // Only apply if cloud snapshot is strictly newer than local
        if (cloudAt <= localAt) return prev
        const next = { ...prev }
        Object.keys(cloudScan).forEach(k => {
          if (k !== '_savedAt' && isScanField(k)) next[k] = cloudScan[k]
        })
        next._scanSettingsAt = cloudAt
        settingsRef.current = next
        return next
      })
    })
    return unsub
  }, [firebaseUser])

  useEffect(() => {
    if (!firebaseUser) { prevUidRef.current = null; setCloudSynced(false) }
  }, [firebaseUser])

  // ── update(): the single entry point for all setting changes ──
  // For critical keys (patterns, scanners, etc.) — saves to Firebase immediately.
  // For non-critical — debounces 2 seconds.

  function hasScanKey(p) {
    if (typeof p !== 'object' || p === null) return false
    return Object.keys(p).some(k => isScanField(k))
  }
  const update = useCallback((patch) => {
    // Compute next state — stamp _savedAt so mergeCloud can compare recency
    const now = Date.now()
    const base = typeof patch === 'function'
      ? { ...patch(settingsRef.current), _savedAt: now }
      : { ...settingsRef.current, ...patch, _savedAt: now }
    const isScanPatch = typeof patch !== 'function' && hasScanKey(patch)
    const next = isScanPatch ? { ...base, _scanSettingsAt: now } : base

    // Update ref immediately so subsequent calls in the same tick see latest state
    settingsRef.current = next

    // Update React state (triggers re-render + localStorage persist via useEffect)
    setSettings(next)

    // Cloud save
    const uid = firebaseUser?.uid
    if (!uid) return

    // Save explicit Bin changes to their own Firestore document immediately.
    if (typeof patch === 'object' && patch !== null && Object.prototype.hasOwnProperty.call(patch, 'deletedPatterns')) {
      savePatternBinToCloud(uid, next.deletedPatterns || [])
    }

    const isCritical = isScanPatch || typeof patch === 'function'
      ? true  // function patches always treated as critical (e.g. complex updates)
      : hasCriticalKey(patch)

    if (isScanPatch) {
      // Scan settings → save to dedicated doc immediately for real-time cross-browser sync
      saveScanSettings(uid, next)
    }
    if (isCritical) {
      clearTimeout(saveTimeoutRef.current)
      setCloudSaving(true)
      saveSettingsToCloud(uid, next).then(ok => {
        if (ok) setCloudSynced(true)
        setCloudSaving(false)
      })
    } else {
      clearTimeout(saveTimeoutRef.current)
      setCloudSaving(true)
      saveTimeoutRef.current = setTimeout(() => {
        saveSettingsToCloud(uid, settingsRef.current).then(ok => {
          if (ok) setCloudSynced(true)
          setCloudSaving(false)
        })
      }, 2000)
    }
  }, [firebaseUser])

  // saveNowWithPatch — kept for API compatibility, merges patch and saves immediately
  const saveNowWithPatch = useCallback(async (patch) => {
    const uid = firebaseUser?.uid
    if (!uid) return false
    clearTimeout(saveTimeoutRef.current)
    const merged = { ...settingsRef.current, ...patch }
    settingsRef.current = merged
    setSettings(merged)
    setCloudSaving(true)
    const ok = await saveSettingsToCloud(uid, merged)
    if (ok) setCloudSynced(true)
    setCloudSaving(false)
    return ok
  }, [firebaseUser])

  const updateNested = useCallback((key, patch) => {
    update(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }))
  }, [update])

  const reset = useCallback(() => {
    // Preserve user patterns — reset must never delete them
    const current = settingsRef.current
    const preserved = {
      customPatterns:      current.customPatterns      ?? [],
      deletedPatterns:     current.deletedPatterns     ?? [],
      _customPatternsAt:   current._customPatternsAt   ?? 0,
      _deletedPatternsAt:  current._deletedPatternsAt  ?? 0,
    }
    const next = { ...DEFAULTS, ...preserved, _savedAt: Date.now(), _scanSettingsAt: Date.now() }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    settingsRef.current = next
    setSettings(next)
    if (firebaseUser?.uid) { saveScanSettings(firebaseUser.uid, next); saveSettingsToCloud(firebaseUser.uid, next) }
  }, [firebaseUser])

  // Clear all per-timeframe sort overrides (sortBy_15m, sortDir_15m, etc.)
  // so defaultSort/defaultSortDir from Settings take effect again everywhere.
  const clearSortOverrides = useCallback(() => {
    update(prev => {
      const next = { ...prev }
      Object.keys(next).forEach(k => {
        if (k.startsWith('sortBy_') || k.startsWith('sortDir_')) delete next[k]
      })
      return next
    })
  }, [update])

  return { settings, update, updateNested, reset, clearSortOverrides, cloudSynced, cloudSaving, saveNow, saveNowWithPatch, isFirstVisit: isFirstVisit.current }
}
