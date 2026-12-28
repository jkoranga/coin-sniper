import React, { useState } from 'react'
import { SectionHeader, Toggle, SettingRow, SectionCard, PillGroup } from '../UI'
import { sendTelegram } from '../../utils/scanner'
import { registerWebPush, sendWebPushTest } from '../../utils/webPush'
import { syncBackgroundScanner } from '../../utils/backgroundScannerSync'

// ── Appearance ────────────────────────────────────────────────────────────────
export function AppearanceSection({ cfg, set }) {
  return (
    <div>
      <SectionHeader title="Appearance" sub="Visual theme" />
      <SectionCard>
        <SettingRow label="Dark Mode" sub={cfg.darkMode ? 'Dark theme active' : 'Light theme active'}>
          <Toggle checked={!!cfg.darkMode} onChange={v => set('darkMode', v)} />
        </SettingRow>
      </SectionCard>
    </div>
  )
}

// ── Timeframe ─────────────────────────────────────────────────────────────────
export function TimeframeSection({ cfg, set }) {
  const TFS = ['5m', '15m', '1h', '4h']
  return (
    <div>
      <SectionHeader title="Timeframe" sub="Select candle timeframe for signal detection" />
      <SectionCard>
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: 10 }}>Candle Timeframe</div>
          <div style={{ display: 'flex', gap: 6 }}>
            {TFS.map(tf => (
              <button key={tf} onClick={() => set('timeframe', tf)} style={{
                flex: 1, padding: '10px 4px', borderRadius: 7,
                border: `2px solid ${cfg.timeframe === tf ? 'var(--accent)' : 'var(--border)'}`,
                background: cfg.timeframe === tf ? 'var(--accent-dim)' : 'var(--bg2)',
                color: cfg.timeframe === tf ? 'var(--accent)' : 'var(--text3)',
                fontFamily: 'var(--mono)', fontSize: 13, fontWeight: cfg.timeframe === tf ? 800 : 400,
                cursor: 'pointer', transition: 'all .2s',
              }}>{tf}</button>
            ))}
          </div>
          <div style={{ fontSize: 9, fontFamily: 'var(--mono)', color: 'var(--text3)', marginTop: 8 }}>
            Changing timeframe affects all pattern detection · Save persists across sessions
          </div>
        </div>

        <SettingRow label="Scan Interval" sub="How often auto-scan repeats">
          <div style={{ display: 'flex', gap: 4 }}>
            {[['15s','15s'],['30s','30s'],['1m','1m'],['5m','5m'],['15m','15m'],['1h','1h']].map(([v, l]) => (
              <button key={v} onClick={() => set('scanInterval', v)} style={{
                padding: '5px 10px', borderRadius: 6,
                border: `1px solid ${cfg.scanInterval === v ? 'var(--green2)' : 'var(--border)'}`,
                background: cfg.scanInterval === v ? 'var(--green-dim)' : 'var(--bg2)',
                color: cfg.scanInterval === v ? 'var(--green)' : 'var(--text3)',
                fontFamily: 'var(--mono)', fontSize: 11, fontWeight: cfg.scanInterval === v ? 700 : 400, cursor: 'pointer',
              }}>{l}</button>
            ))}
          </div>
        </SettingRow>
      </SectionCard>
    </div>
  )
}

// ── Default Result Sort ─────────────────────────────────────────────────────
export function DefaultSortSection({ cfg, set, clearSortOverrides }) {
  const SORT_OPTS = [['time','Time'],['symbol','Symbol'],['pattern','Pattern'],['gain','Gain'],['volume','Volume']]
  return (
    <div>
      <SectionHeader title="Result Sort" sub="Default sort applied to fresh scan results" />
      <SectionCard>
        <SettingRow label="Sort By" sub="Column used to order results by default">
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {SORT_OPTS.map(([v, l]) => (
              <button key={v} onClick={() => set('defaultSort', v)} style={{
                padding: '5px 10px', borderRadius: 6,
                border: `1px solid ${cfg.defaultSort === v ? 'var(--accent)' : 'var(--border)'}`,
                background: cfg.defaultSort === v ? 'var(--accent-dim)' : 'var(--bg2)',
                color: cfg.defaultSort === v ? 'var(--accent)' : 'var(--text3)',
                fontFamily: 'var(--mono)', fontSize: 11, fontWeight: cfg.defaultSort === v ? 700 : 400, cursor: 'pointer',
              }}>{l}</button>
            ))}
          </div>
        </SettingRow>

        <SettingRow label="Sort Direction" sub="Order applied with the column above">
          <div style={{ display: 'flex', gap: 4 }}>
            {[['desc','High → Low'],['asc','Low → High']].map(([v, l]) => (
              <button key={v} onClick={() => set('defaultSortDir', v)} style={{
                padding: '5px 10px', borderRadius: 6,
                border: `1px solid ${cfg.defaultSortDir === v ? 'var(--accent)' : 'var(--border)'}`,
                background: cfg.defaultSortDir === v ? 'var(--accent-dim)' : 'var(--bg2)',
                color: cfg.defaultSortDir === v ? 'var(--accent)' : 'var(--text3)',
                fontFamily: 'var(--mono)', fontSize: 11, fontWeight: cfg.defaultSortDir === v ? 700 : 400, cursor: 'pointer',
              }}>{l}</button>
            ))}
          </div>
        </SettingRow>

        <div style={{ marginTop: 4 }}>
          <button onClick={clearSortOverrides} style={{
            width: '100%', padding: '10px', borderRadius: 8, cursor: 'pointer',
            border: '1.5px solid rgba(255,200,0,0.5)', background: 'rgba(255,200,0,0.08)',
            color: '#ffc800', fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 700,
          }}>Reset Sort On All Timeframes</button>
          <div style={{ fontSize: 9, fontFamily: 'var(--mono)', color: 'var(--text3)', marginTop: 6 }}>
            Once you tap a sort column in a scanner tab, that tab remembers your choice and
            stops following the default above. Use this to clear those per-tab overrides.
          </div>
        </div>
      </SectionCard>
    </div>
  )
}

// ── Alerts & Notifications ────────────────────────────────────────────────────
function TgTestBtn({ token, chatId, onSave }) {
  const [st, setSt] = useState('idle')
  const send = async () => {
    if (!token || !chatId) { setSt('fail'); setTimeout(() => setSt('idle'), 3000); return }
    onSave?.() // flush buffered values to settings before test
    setSt('sending')
    try {
      await sendTelegram(token, chatId, '✅ Candle Alert — Telegram connected successfully!')
      setSt('ok')
    } catch { setSt('fail') }
    setTimeout(() => setSt('idle'), 4000)
  }
  const col = st === 'ok' ? 'var(--green)' : st === 'fail' ? 'var(--red)' : 'var(--accent)'
  const label = st === 'sending' ? 'SENDING…' : st === 'ok' ? '✓ SENT!' : st === 'fail' ? '✗ FAILED' : 'SEND TEST MSG'
  return (
    <button onClick={send} disabled={st === 'sending'} style={{
      width: '100%', marginTop: 8, marginBottom: 4, padding: '9px 12px',
      border: `1px solid ${col}55`, background: `${col}10`, color: col,
      fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 700, cursor: 'pointer',
      borderRadius: 6, transition: 'all .2s',
    }}>{label}</button>
  )
}

const NATIVE_TONES = [
  { id: 'radar_ping', label: 'Radar Ping' },
  { id: 'bull_chime', label: 'Bull Chime' },
  { id: 'bear_pulse', label: 'Bear Pulse' },
  { id: 'soft_bell', label: 'Soft Bell' },
  { id: 'silent', label: 'Silent' },
  { id: 'custom', label: 'Custom Phone Tone' },
]

export function AlertsSection({ cfg, set, update, user, saveNowWithPatch }) {
  const nativeBridge = typeof window !== 'undefined' ? window.CoinsSniperNative : null
  const isAndroid = Boolean(nativeBridge)

  const [tgToken, setTgToken] = React.useState(cfg.tgToken || '')
  const [tgChatId, setTgChatId] = React.useState(cfg.tgChatId || '')
  const [notificationSync, setNotificationSync] = React.useState(false)
  const [pushTestStatus, setPushTestStatus] = React.useState('idle')

  // Native Android Background Service & Tone state
  const [bgEnabled, setBgEnabled] = React.useState(() => Boolean(nativeBridge?.isBackgroundAlertsEnabled?.()))
  const [scanMode, setScanMode] = React.useState(() => nativeBridge?.getScanMode?.() || 'work_15m')
  const [alertTone, setAlertTone] = React.useState(() => nativeBridge?.getAlertTone?.() || 'radar_ping')
  const [customToneTitle, setCustomToneTitle] = React.useState(() => nativeBridge?.getCustomToneTitle?.() || 'Default Ringtone')

  const applyNotificationPatch = async patch => {
    setNotificationSync(true)
    try {
      update?.(patch)
      if (user && saveNowWithPatch) {
        const [saved, synced] = await Promise.all([saveNowWithPatch(patch), syncBackgroundScanner(user, { ...cfg, ...patch })])
        if (!saved || !synced) throw new Error('Notification settings sync failed. Please retry; background alerts may still be active.')
      }
    } finally { setNotificationSync(false) }
  }

  const runPushTest = async () => {
    setPushTestStatus('sending')
    try { await sendWebPushTest(); setPushTestStatus('ok') }
    catch (error) { window.alert(error?.message || 'Test push failed.'); setPushTestStatus('fail') }
    setTimeout(() => setPushTestStatus('idle'), 4000)
  }

  const toggleBackgroundService = () => {
    const next = !bgEnabled
    if (nativeBridge?.setBackgroundAlertsEnabled) {
      nativeBridge.setBackgroundAlertsEnabled(next)
    }
    setBgEnabled(next)
  }

  React.useEffect(() => { setTgToken(cfg.tgToken || '') }, [cfg.tgToken])
  React.useEffect(() => { setTgChatId(cfg.tgChatId || '') }, [cfg.tgChatId])

  const cardStyle = {
    background: 'var(--bg2)',
    border: '1px solid var(--border)',
    borderRadius: 10,
    padding: '12px 14px',
    marginBottom: 10,
  }
  const badgeStyle = {
    fontSize: 9,
    fontFamily: 'var(--mono)',
    fontWeight: 700,
    letterSpacing: '.06em',
    padding: '2px 7px',
    borderRadius: 999,
    background: 'rgba(255,107,0,0.12)',
    color: '#ff6b00',
    border: '1px solid rgba(255,107,0,0.35)',
  }

  return (
    <div>
      <SectionHeader title="Alerts" sub="Pattern-signal alerts only · 3 alert options + Background Service controls" />

      {/* Option 1: Sound & Tone Alert */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)' }}>1. Sound Alert</span>
            <span style={badgeStyle}>ALERT</span>
          </div>
          <Toggle checked={!!cfg.soundEnabled} onChange={v => set('soundEnabled', v)} />
        </div>
        <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: isAndroid ? 8 : 0 }}>
          {cfg.soundEnabled ? 'Plays tone only when a pattern signal matches' : 'Silent mode'}
        </div>
        {isAndroid && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
            <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text2)' }}>Alert Tone:</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {NATIVE_TONES.map(t => {
                const active = alertTone === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      if (t.id === 'custom') {
                        nativeBridge.pickCustomTone?.()
                        setAlertTone('custom')
                        setTimeout(() => setCustomToneTitle(nativeBridge.getCustomToneTitle?.() || 'Custom Tone'), 800)
                      } else {
                        nativeBridge.setAlertTone?.(t.id)
                        setAlertTone(t.id)
                      }
                    }}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 7,
                      fontSize: 10,
                      fontFamily: 'var(--mono)',
                      fontWeight: active ? 700 : 500,
                      cursor: 'pointer',
                      border: `1px solid ${active ? '#ff6b00' : 'var(--border2)'}`,
                      background: active ? 'rgba(255,107,0,0.16)' : 'var(--bg1)',
                      color: active ? '#ff6b00' : 'var(--text2)',
                    }}
                  >
                    {t.id === 'custom' && alertTone === 'custom' ? `Custom (${customToneTitle})` : t.label}
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {/* Option 2: Telegram Alert */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)' }}>2. Telegram Alert</span>
            <span style={badgeStyle}>ALERT</span>
          </div>
          <Toggle checked={!!cfg.tgOn} onChange={async v => { if (notificationSync) return; try { await applyNotificationPatch({ tgOn: v }) } catch (error) { window.alert(error.message) } }} />
        </div>
        <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)' }}>
          {notificationSync ? 'Syncing notification settings…' : cfg.tgOn ? 'Sends matched pattern signals to your Telegram bot' : 'Disabled'}
        </div>
        {cfg.tgOn && (
          <div style={{ paddingTop: 10 }}>
            <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: 5 }}>Bot Token:</div>
            <input
              className="field"
              placeholder="123456789:AAF..."
              value={tgToken}
              onChange={e => setTgToken(e.target.value)}
              onBlur={() => set('tgToken', tgToken)}
              style={{ marginBottom: 10 }}
            />
            <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: 5 }}>Chat ID:</div>
            <input
              className="field"
              placeholder="Your chat ID (use @userinfobot)"
              value={tgChatId}
              onChange={e => setTgChatId(e.target.value)}
              onBlur={() => set('tgChatId', tgChatId)}
            />
            <TgTestBtn token={tgToken} chatId={tgChatId} onSave={() => { set('tgToken', tgToken); set('tgChatId', tgChatId) }} />
            <div style={{ fontSize: 9, fontFamily: 'var(--mono)', color: 'var(--text3)' }}>
              Get token from @BotFather · Get ID from @userinfobot
            </div>
          </div>
        )}
      </div>

      {/* Option 3: Web Push / Pattern Signal Alert */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)' }}>3. Web Push Alert</span>
            <span style={badgeStyle}>ALERT</span>
          </div>
          <Toggle
            checked={!!cfg.webPushOn}
            onChange={async v => {
              if (notificationSync) return
              try {
                let patch
                if (v) {
                  const token = await registerWebPush()
                  patch = { pushToken: token, webPushOn: true }
                } else {
                  patch = { webPushOn: false }
                }
                await applyNotificationPatch(patch)
              } catch (error) {
                window.alert(error?.message || 'Could not update Web Push settings.')
              }
            }}
          />
        </div>
        <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: 8 }}>
          {cfg.webPushOn ? 'Enabled · Fires strictly for matched pattern signals' : 'Receive UP/DOWN pattern alerts on this device'}
        </div>
        <button
          type="button"
          onClick={runPushTest}
          disabled={!cfg.webPushOn || pushTestStatus === 'sending'}
          style={{
            width: '100%', padding: '9px', borderRadius: 7,
            border: '1px solid var(--green)', background: 'var(--green-dim)', color: 'var(--green)',
            fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 700,
            cursor: !cfg.webPushOn || pushTestStatus === 'sending' ? 'not-allowed' : 'pointer',
            opacity: !cfg.webPushOn ? 0.55 : 1,
          }}
        >
          {!cfg.webPushOn ? 'TURN ON WEB PUSH FIRST' : pushTestStatus === 'sending' ? 'SENDING TEST ALERT…' : pushTestStatus === 'ok' ? '✓ TEST ALERT SENT' : pushTestStatus === 'fail' ? '✗ TRY AGAIN' : 'TEST PATTERN ALERT'}
        </button>
      </div>

      {/* Background Service Notification Enable / Disable Control */}
      <div style={{ ...cardStyle, borderColor: bgEnabled ? 'rgba(0,230,118,0.45)' : 'var(--border)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)' }}>Background Service Notification</div>
            <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)', marginTop: 2 }}>
              {isAndroid
                ? (bgEnabled ? `Active · ${scanMode === 'fg_15s' ? '15s Live Service (silent status)' : '15-min Battery Saver'}` : 'Disabled · Tap Enable to keep pattern alerts active')
                : 'Available inside the Coins Sniper Android APK'}
            </div>
          </div>
          <button
            type="button"
            disabled={!isAndroid}
            onClick={toggleBackgroundService}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: `1px solid ${bgEnabled ? 'var(--red)' : 'var(--green)'}`,
              background: bgEnabled ? 'var(--red-dim)' : 'var(--green-dim)',
              color: bgEnabled ? 'var(--red)' : 'var(--green)',
              fontFamily: 'var(--mono)',
              fontSize: 11,
              fontWeight: 700,
              cursor: isAndroid ? 'pointer' : 'not-allowed',
              opacity: isAndroid ? 1 : 0.5,
              whiteSpace: 'nowrap',
            }}
          >
            {bgEnabled ? 'Disable' : 'Enable'}
          </button>
        </div>

        {isAndroid && (
          <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
            {[
              { id: 'work_15m', label: '15-min WorkManager' },
              { id: 'fg_15s', label: '15s Foreground Service' },
            ].map(m => {
              const active = scanMode === m.id
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    nativeBridge.setScanMode?.(m.id)
                    setScanMode(m.id)
                  }}
                  style={{
                    flex: 1,
                    padding: '7px 8px',
                    borderRadius: 7,
                    fontSize: 10,
                    fontFamily: 'var(--mono)',
                    fontWeight: active ? 700 : 500,
                    cursor: 'pointer',
                    border: `1px solid ${active ? '#ff6b00' : 'var(--border2)'}`,
                    background: active ? 'rgba(255,107,0,0.14)' : 'var(--bg1)',
                    color: active ? '#ff6b00' : 'var(--text2)',
                  }}
                >
                  {m.label}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
