import React, { useState } from 'react'
import { SectionHeader, Toggle, SettingRow, SectionCard, PillGroup } from '../UI'
import { sendTelegram } from '../../utils/scanner'
import { registerWebPush, sendWebPushTest } from '../../utils/webPush'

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

const NOTIFICATION_CARD_STYLES = [
  {
    id: 'emerald_crimson',
    label: '1. Emerald / Crimson',
    desc: 'Full rich color-graded card',
    up: {
      bg: 'linear-gradient(135deg, #064E3B 0%, #065F46 45%, #047857 100%)',
      border: '1px solid rgba(52, 211, 153, 0.45)',
      badgeBg: 'rgba(52, 211, 153, 0.25)',
      badgeBorder: '1px solid rgba(110, 231, 183, 0.5)',
      dirColor: '#ECFDF5',
      pctColor: '#A7F3D0',
      patternColor: '#F0FDF4',
    },
    dn: {
      bg: 'linear-gradient(135deg, #450A0A 0%, #7F1D1D 45%, #991B1B 100%)',
      border: '1px solid rgba(248, 113, 113, 0.45)',
      badgeBg: 'rgba(248, 113, 113, 0.25)',
      badgeBorder: '1px solid rgba(252, 165, 165, 0.5)',
      dirColor: '#FEF2F2',
      pctColor: '#FECACA',
      patternColor: '#FEF2F2',
    },
  },
  {
    id: 'obsidian_strip',
    label: '2. Obsidian Strip',
    desc: 'Dark terminal with left glow bar',
    up: {
      bg: 'linear-gradient(90deg, #132A24 0%, #0E151E 48%, #0A1017 100%)',
      border: '1px solid #1E2A38',
      borderLeft: '5px solid #10B981',
      badgeBg: 'rgba(16, 185, 129, 0.2)',
      badgeBorder: '1px solid rgba(110, 231, 183, 0.45)',
      dirColor: '#6EE7B7',
      pctColor: '#34D399',
      patternColor: '#E2E8F0',
    },
    dn: {
      bg: 'linear-gradient(90deg, #2B1317 0%, #0E151E 48%, #0A1017 100%)',
      border: '1px solid #1E2A38',
      borderLeft: '5px solid #EF4444',
      badgeBg: 'rgba(239, 68, 68, 0.2)',
      badgeBorder: '1px solid rgba(252, 165, 165, 0.45)',
      dirColor: '#FCA5A5',
      pctColor: '#F87171',
      patternColor: '#E2E8F0',
    },
  },
  {
    id: 'neon_glow',
    label: '3. Neon Glow',
    desc: 'Slate gradient with bright border',
    up: {
      bg: 'linear-gradient(135deg, #022C22 0%, #0F172A 55%, #064E3B 100%)',
      border: '2px solid #22C55E',
      boxShadow: '0 0 12px rgba(34, 197, 94, 0.22)',
      badgeBg: 'rgba(34, 197, 94, 0.22)',
      badgeBorder: '1px solid rgba(74, 222, 128, 0.55)',
      dirColor: '#DCFCE7',
      pctColor: '#4ADE80',
      patternColor: '#DCFCE7',
    },
    dn: {
      bg: 'linear-gradient(135deg, #2A0A0A 0%, #0F172A 55%, #450A0A 100%)',
      border: '2px solid #F43F5E',
      boxShadow: '0 0 12px rgba(244, 63, 94, 0.22)',
      badgeBg: 'rgba(244, 63, 94, 0.22)',
      badgeBorder: '1px solid rgba(251, 113, 133, 0.55)',
      dirColor: '#FFE4E6',
      pctColor: '#FB7185',
      patternColor: '#FFE4E6',
    },
  },
  {
    id: 'brand_topbar',
    label: '4. Brand Top-Bar',
    desc: 'Lime / Orange Coins Sniper theme',
    up: {
      bg: 'linear-gradient(180deg, #131F16 0%, #0B1219 100%)',
      border: '1px solid rgba(132, 204, 22, 0.35)',
      borderTop: '4px solid #84CC16',
      badgeBg: 'rgba(132, 204, 22, 0.18)',
      badgeBorder: '1px solid rgba(163, 230, 53, 0.5)',
      dirColor: '#D9F99D',
      pctColor: '#BEF264',
      patternColor: '#E2E8F0',
    },
    dn: {
      bg: 'linear-gradient(180deg, #1E1410 0%, #0D0A0C 100%)',
      border: '1px solid rgba(249, 115, 22, 0.4)',
      borderTop: '4px solid #F97316',
      badgeBg: 'rgba(249, 115, 22, 0.18)',
      badgeBorder: '1px solid rgba(251, 146, 60, 0.5)',
      dirColor: '#FFEDD5',
      pctColor: '#FDBA74',
      patternColor: '#E2E8F0',
    },
  },
  {
    id: 'teal_glass',
    label: '5. Teal / Rose Glass',
    desc: 'Smooth split-gradient pill card',
    up: {
      bg: 'linear-gradient(135deg, #0F172A 0%, #134E4A 52%, #115E59 100%)',
      border: '1px solid rgba(45, 212, 191, 0.45)',
      badgeBg: 'rgba(45, 212, 191, 0.2)',
      badgeBorder: '1px solid rgba(94, 234, 212, 0.5)',
      dirColor: '#CCFBF1',
      pctColor: '#5EEAD4',
      patternColor: '#CCFBF1',
    },
    dn: {
      bg: 'linear-gradient(135deg, #0F172A 0%, #4C0519 52%, #881337 100%)',
      border: '1px solid rgba(251, 113, 133, 0.45)',
      badgeBg: 'rgba(251, 113, 133, 0.2)',
      badgeBorder: '1px solid rgba(253, 164, 175, 0.5)',
      dirColor: '#FFE4E6',
      pctColor: '#FDA4AF',
      patternColor: '#FFE4E6',
    },
  },
]

const CARD_STYLE_KEY = 'cs_notif_card_style'
const WEB_TONE_KEY = 'cs_alert_tone_web'

function playWebPreviewTone(toneId) {
  if (toneId === 'silent' || typeof window === 'undefined') return
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  if (!AudioCtx) return
  try {
    const ctx = new AudioCtx()
    const playNote = (freq, start, dur, gainPeak = 0.14) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, ctx.currentTime + start)
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + start)
      gain.gain.linearRampToValueAtTime(gainPeak, ctx.currentTime + start + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(ctx.currentTime + start)
      osc.stop(ctx.currentTime + start + dur + 0.03)
    }
    if (toneId === 'radar_ping') {
      playNote(1046.5, 0, 0.16)
      playNote(1318.5, 0.22, 0.22)
    } else if (toneId === 'bull_chime') {
      playNote(523.25, 0, 0.14)
      playNote(659.25, 0.14, 0.14)
      playNote(783.99, 0.28, 0.30)
    } else if (toneId === 'bear_pulse') {
      playNote(440, 0, 0.18)
      playNote(311.13, 0.25, 0.28)
    } else if (toneId === 'soft_bell') {
      playNote(587.33, 0, 0.55, 0.12)
      playNote(1174.66, 0, 0.35, 0.05)
    }
    setTimeout(() => { try { ctx.close() } catch (_) {} }, 900)
  } catch (_) {}
}

function NotifPreviewCard({ styleDef, isBull }) {
  const t = isBull ? styleDef.up : styleDef.dn
  return (
    <div style={{
      borderRadius: 14,
      padding: '10px 12px',
      background: t.bg,
      borderTop: t.borderTop || t.border,
      borderRight: t.border,
      borderBottom: t.border,
      borderLeft: t.borderLeft || t.border,
      boxShadow: t.boxShadow || '0 6px 18px rgba(0,0,0,0.3)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{
          fontSize: 9, fontWeight: 800, fontFamily: 'var(--mono)',
          padding: '2px 7px', borderRadius: 999,
          background: t.badgeBg, border: t.badgeBorder, color: t.dirColor,
          whiteSpace: 'nowrap',
        }}>{isBull ? '▲ UP' : '▼ DOWN'}</span>
        <span style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', letterSpacing: '-.01em' }}>
          {isBull ? 'BTCUSDT' : 'ETHUSDT'}
        </span>
        <span style={{
          fontSize: 9, fontWeight: 700, fontFamily: 'var(--mono)',
          padding: '1px 6px', borderRadius: 6,
          background: 'rgba(255,255,255,0.12)', color: '#E2E8F0',
        }}>15m</span>
        <span style={{
          marginLeft: 'auto', fontSize: 12, fontWeight: 800, fontFamily: 'var(--mono)',
          color: t.pctColor,
        }}>{isBull ? '+3.42%' : '-2.85%'}</span>
      </div>
      <div style={{
        marginTop: 5, fontSize: 11, fontWeight: 700,
        color: t.patternColor, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }}>
        {isBull ? 'EMA 9/20 Bullish Cross' : 'RSI Overbought Rejection'}
      </div>
    </div>
  )
}

export function AlertsSection({ cfg, set, update, user, saveNowWithPatch }) {
  const nativeBridge = typeof window !== 'undefined' ? window.CoinsSniperNative : null
  const isAndroid = Boolean(nativeBridge)

  const [tgToken, setTgToken] = React.useState(cfg.tgToken || '')
  const [tgChatId, setTgChatId] = React.useState(cfg.tgChatId || '')
  const [notificationSync, setNotificationSync] = React.useState(false)
  const [pushTestStatus, setPushTestStatus] = React.useState('idle')

  // Native Android Background Service, Tone & Notification Card state
  const [bgEnabled, setBgEnabled] = React.useState(() => Boolean(nativeBridge?.isBackgroundAlertsEnabled?.()))
  const [scanMode, setScanMode] = React.useState(() => nativeBridge?.getScanMode?.() || 'work_15m')
  const [alertTone, setAlertTone] = React.useState(() => {
    if (nativeBridge?.getAlertTone) return nativeBridge.getAlertTone() || 'radar_ping'
    try { return localStorage.getItem(WEB_TONE_KEY) || 'radar_ping' } catch { return 'radar_ping' }
  })
  const [customToneTitle, setCustomToneTitle] = React.useState(() => nativeBridge?.getCustomToneTitle?.() || 'Default Ringtone')
  const [cardStyleId, setCardStyleId] = React.useState(() => {
    if (nativeBridge?.getNotificationCardStyle) return nativeBridge.getNotificationCardStyle() || 'emerald_crimson'
    try { return localStorage.getItem(CARD_STYLE_KEY) || 'emerald_crimson' } catch { return 'emerald_crimson' }
  })

  const selectedCardStyle = NOTIFICATION_CARD_STYLES.find(s => s.id === cardStyleId) || NOTIFICATION_CARD_STYLES[0]

  React.useEffect(() => {
    const onCustomTone = (e) => {
      if (e?.detail?.title) setCustomToneTitle(String(e.detail.title))
    }
    window.addEventListener('coinsniper:custom-tone', onCustomTone)
    return () => window.removeEventListener('coinsniper:custom-tone', onCustomTone)
  }, [])

  const applyNotificationPatch = async patch => {
    setNotificationSync(true)
    try {
      update?.(patch)
      if (user && saveNowWithPatch) {
        const saved = await saveNowWithPatch(patch)
        if (!saved) throw new Error('Could not save notification settings to your account. Please retry.')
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

  const selectTone = (toneId) => {
    if (toneId === 'custom') {
      if (isAndroid) {
        nativeBridge.pickCustomTone?.()
        setAlertTone('custom')
      }
      return
    }
    setAlertTone(toneId)
    try { localStorage.setItem(WEB_TONE_KEY, toneId) } catch {}
    if (isAndroid && nativeBridge?.setAlertTone) {
      // Android automatically saves AND plays the tone once
      nativeBridge.setAlertTone(toneId)
    } else {
      playWebPreviewTone(toneId)
    }
  }

  const selectCardStyle = (styleId) => {
    setCardStyleId(styleId)
    try { localStorage.setItem(CARD_STYLE_KEY, styleId) } catch {}
    if (isAndroid && nativeBridge?.setNotificationCardStyle) {
      nativeBridge.setNotificationCardStyle(styleId)
    }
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
      <SectionHeader title="Alerts & Notifications" sub="Pattern-signal alerts · Tone preview · 5 notification card designs" />

      {/* Option 1: Sound & Tone Alert */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)' }}>1. Sound Alert</span>
            <span style={badgeStyle}>ALERT</span>
          </div>
          <Toggle checked={!!cfg.soundEnabled} onChange={v => set('soundEnabled', v)} />
        </div>
        <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: 8 }}>
          {cfg.soundEnabled ? 'Tap any tone below to hear it once & select' : 'Silent mode'}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
          <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text2)' }}>🔊 Alert Tone (tap to preview once):</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {NATIVE_TONES.filter(t => isAndroid || t.id !== 'custom').map(t => {
              const active = alertTone === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTone(t.id)}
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
      </div>

      {/* Notification Card Style Picker (5 styles + live Preview Card) */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)' }}>Notification Card Design</span>
          <span style={{ ...badgeStyle, background: 'rgba(16,185,129,0.12)', color: '#10b981', border: '1px solid rgba(16,185,129,0.35)' }}>
            5 STYLES
          </span>
        </div>
        <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: 10 }}>
          Choose a card style · Live preview updates instantly (Asset, TF, Pattern & Change %)
        </div>

        {/* 5 style selector chips */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          {NOTIFICATION_CARD_STYLES.map(s => {
            const active = cardStyleId === s.id
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => selectCardStyle(s.id)}
                style={{
                  padding: '6px 10px',
                  borderRadius: 7,
                  fontSize: 10,
                  fontFamily: 'var(--mono)',
                  fontWeight: active ? 700 : 500,
                  cursor: 'pointer',
                  border: `1px solid ${active ? '#10b981' : 'var(--border2)'}`,
                  background: active ? 'rgba(16,185,129,0.15)' : 'var(--bg1)',
                  color: active ? '#10b981' : 'var(--text2)',
                }}
              >
                {s.label}
              </button>
            )
          })}
        </div>

        {/* Live Preview Box */}
        <div style={{
          background: 'rgba(0,0,0,0.28)',
          border: '1px dashed var(--border2)',
          borderRadius: 12,
          padding: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 9, fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--text3)', letterSpacing: '.08em' }}>
              PREVIEW · {selectedCardStyle.label.toUpperCase()}
            </span>
            <span style={{ fontSize: 9, fontFamily: 'var(--mono)', color: 'var(--text3)' }}>
              {selectedCardStyle.desc}
            </span>
          </div>
          <NotifPreviewCard styleDef={selectedCardStyle} isBull={true} />
          <NotifPreviewCard styleDef={selectedCardStyle} isBull={false} />
        </div>

        {isAndroid && (
          <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
            <button
              type="button"
              onClick={() => nativeBridge.sendTestPatternAlert?.(true)}
              style={{
                flex: 1, padding: '8px', borderRadius: 7, cursor: 'pointer',
                border: '1px solid rgba(16,185,129,0.5)', background: 'rgba(16,185,129,0.12)',
                color: '#10b981', fontFamily: 'var(--mono)', fontSize: 10, fontWeight: 700,
              }}
            >
              Preview UP on Phone
            </button>
            <button
              type="button"
              onClick={() => nativeBridge.sendTestPatternAlert?.(false)}
              style={{
                flex: 1, padding: '8px', borderRadius: 7, cursor: 'pointer',
                border: '1px solid rgba(239,68,68,0.5)', background: 'rgba(239,68,68,0.12)',
                color: '#ef4444', fontFamily: 'var(--mono)', fontSize: 10, fontWeight: 700,
              }}
            >
              Preview DOWN on Phone
            </button>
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

      {/* Option 3: Android / Web Push Alert */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)' }}>3. Push Alert</span>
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
                  if (nativeBridge?.setBackgroundAlertsEnabled) nativeBridge.setBackgroundAlertsEnabled(false)
                  patch = { webPushOn: false }
                }
                await applyNotificationPatch(patch)
              } catch (error) {
                window.alert(error?.message || 'Could not update Push Alert settings.')
              }
            }}
          />
        </div>
        <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: 8 }}>
          {cfg.webPushOn ? 'Enabled · On-device pattern alerts (Pattern, Asset, TF, Change %)' : 'Enable colored UP/DOWN alerts for matched patterns (🔔 ON)'}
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
          {!cfg.webPushOn ? 'TURN ON PUSH ALERT FIRST' : pushTestStatus === 'sending' ? 'SENDING TEST ALERT…' : pushTestStatus === 'ok' ? '✓ TEST ALERT SENT' : pushTestStatus === 'fail' ? '✗ TRY AGAIN' : 'SEND TEST PATTERN ALERT'}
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
