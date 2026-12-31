import React, { useState, useCallback, useEffect, Component } from 'react'
import { useSettings } from './hooks/useSettings.js'
import DeltaScannerTab from './components/DeltaScannerTab.jsx'
import SettingsTab from './components/SettingsTab.jsx'
import PatternBuilderTab from './components/PatternBuilder.jsx'
import { onAuthChanged, checkConfigured, getGoogleRedirectResult } from './firebase.js'
import { historyLoad, historySave, historyAddAlerts, fmtHistoryDate, exportHistoryCSV, tvUrl, TF_COLORS, HISTORY_CAP } from './utils/history.js'
import { listenForForegroundMessages } from './utils/webPush.js'

const ORANGE       = '#ff6b00'
const ORANGE_DIM   = 'rgba(255,107,0,0.12)'
const ORANGE_BORDER= 'rgba(255,107,0,0.4)'

// ── Error Boundary ─────────────────────────────────────────────────────────────
class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error, info) { console.error('[ErrBnd]', error, info) }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding:'24px 20px',margin:'16px',borderRadius:12,
          background:'rgba(255,71,87,0.08)',border:'1.5px solid rgba(255,71,87,0.4)',fontFamily:'var(--mono)' }}>
          <div style={{ fontSize:18,marginBottom:8 }}>⚠️ Error</div>
          <div style={{ fontSize:12,color:'var(--red)',marginBottom:12,wordBreak:'break-word' }}>{this.state.error.message}</div>
          <button onClick={()=>this.setState({error:null})} style={{ padding:'7px 18px',borderRadius:6,cursor:'pointer',
            border:'1px solid var(--red)',background:'var(--red-dim)',color:'var(--red)',fontSize:12,fontWeight:700 }}>↺ Retry</button>
        </div>
      )
    }
    return this.props.children
  }
}

// ── Coins Sniper Logo ──────────────────────────────────────────────────────────
function CoinSniperLogo({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect width="64" height="64" rx="14" fill="#0a0f14"/>
      {/* Coin rings */}
      <circle cx="32" cy="32" r="20" stroke={ORANGE} strokeWidth="3.5"/>
      <circle cx="32" cy="32" r="14" fill={ORANGE_DIM} stroke={ORANGE} strokeWidth="1.5"/>
      {/* Delta triangle */}
      <polygon points="32,19 44,43 20,43" fill="none" stroke={ORANGE} strokeWidth="2.5" strokeLinejoin="round"/>
      {/* Crosshair top-right */}
      <line x1="46" y1="6" x2="46" y2="22" stroke={ORANGE} strokeWidth="2.5" strokeLinecap="round"/>
      <line x1="38" y1="14" x2="54" y2="14" stroke={ORANGE} strokeWidth="2.5" strokeLinecap="round"/>
      <circle cx="46" cy="14" r="2.5" fill={ORANGE}/>
      {/* Center dot */}
      <circle cx="32" cy="32" r="2" fill={ORANGE} opacity="0.9"/>
    </svg>
  )
}

// ── Login Modal ────────────────────────────────────────────────────────────────
function LoginModal({ onClose, onUserChange }) {
  const [tab,     setTab]     = React.useState('signin')
  const [email,   setEmail]   = React.useState('')
  const [pass,    setPass]    = React.useState('')
  const [name,    setName]    = React.useState('')
  const [confirm, setConfirm] = React.useState('')
  const [err,     setErr]     = React.useState('')
  const [loading, setLoading] = React.useState(false)

  React.useEffect(() => {
    const fn = e => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', fn)
    return () => document.removeEventListener('keydown', fn)
  }, [onClose])

  function switchTab(t) { setTab(t); setErr(''); setEmail(''); setPass(''); setName(''); setConfirm('') }

  async function handleGoogle() {
    setErr(''); setLoading(true)
    try {
      const { loginWithGoogle, checkConfigured } = await import('./firebase.js')
      if (!checkConfigured()) { setErr('Firebase not configured.'); return }
      const u = await loginWithGoogle()
      // u is null when signInWithRedirect was used (WebView/app build) —
      // the page is navigating away to Google right now, so there's nothing
      // more to do here. onAuthChanged/getGoogleRedirectResult in App.jsx
      // will pick up the logged-in user once the page comes back.
      if (u) { onUserChange(u); onClose() }
    } catch(e) { setErr(e.message) }
    finally { setLoading(false) }
  }

  async function handleSignIn(e) {
    e.preventDefault(); setErr(''); setLoading(true)
    try {
      const { loginWithEmail, checkConfigured } = await import('./firebase.js')
      if (!checkConfigured()) { setErr('Firebase not configured.'); return }
      const u = await loginWithEmail(email, pass)
      onUserChange(u); onClose()
    } catch(e) { setErr(e.message) }
    finally { setLoading(false) }
  }

  async function handleSignUp(e) {
    e.preventDefault(); setErr('')
    if (!name.trim())     { setErr('Please enter your name.'); return }
    if (pass.length < 6)  { setErr('Password must be at least 6 characters.'); return }
    if (pass !== confirm) { setErr('Passwords do not match.'); return }
    setLoading(true)
    try {
      const { signUpWithEmail, checkConfigured } = await import('./firebase.js')
      if (!checkConfigured()) { setErr('Firebase not configured.'); return }
      const u = await signUpWithEmail(email, pass, name)
      onUserChange(u); onClose()
    } catch(e) { setErr(e.message) }
    finally { setLoading(false) }
  }

  const isSignIn = tab === 'signin'
  const accent = isSignIn ? ORANGE : 'var(--accent)'

  const inputStyle = {
    width: '100%', boxSizing: 'border-box', padding: '9px 11px',
    borderRadius: 8, border: '1px solid var(--border2)',
    background: 'var(--bg3)', color: 'var(--text)',
    fontSize: 13, fontFamily: 'inherit', outline: 'none',
  }

  return (
    <div style={{
      position:'fixed', inset:0, zIndex:1000,
      display:'flex', alignItems:'center', justifyContent:'center',
      background:'rgba(0,0,0,0.72)', backdropFilter:'blur(5px)',
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background:'var(--bg2)', border:'1px solid var(--border2)',
        borderRadius:18, padding:'24px 22px', width:'min(360px, 94vw)',
        boxShadow:'0 16px 56px rgba(0,0,0,0.75)',
      }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:20 }}>
          <div>
            <div style={{ fontWeight:800, fontSize:17, color:'var(--text)' }}>
              {isSignIn ? 'Welcome Back' : 'Create Account'}
            </div>
            <div style={{ fontSize:11, color:'var(--text3)', fontFamily:'var(--mono)', marginTop:2 }}>
              Coins Sniper · Delta India
            </div>
          </div>
          <button onClick={onClose} style={{ background:'none',border:'none',cursor:'pointer',fontSize:20,color:'var(--text3)',lineHeight:1 }}>✕</button>
        </div>

        {/* Tab switcher */}
        <div style={{ display:'flex', gap:6, marginBottom:18, background:'var(--bg3)', borderRadius:10, padding:4 }}>
          {['signin','signup'].map(id => (
            <button key={id} onClick={() => switchTab(id)} style={{
              flex:1, padding:'7px', borderRadius:7, cursor:'pointer', fontSize:12,
              fontWeight:700, fontFamily:'var(--mono)', border:'none',
              background: tab===id ? accent : 'transparent',
              color: tab===id ? '#000' : 'var(--text3)',
              transition:'all .15s',
            }}>{id === 'signin' ? 'Sign In' : 'Sign Up'}</button>
          ))}
        </div>

        {err && (
          <div style={{ padding:'8px 10px', borderRadius:8, background:'rgba(255,60,60,0.1)',
            border:'1px solid rgba(255,60,60,0.3)', color:'var(--red)', fontSize:11,
            fontFamily:'var(--mono)', marginBottom:12 }}>{err}</div>
        )}

        <button onClick={handleGoogle} disabled={loading} style={{
          width:'100%', padding:'10px', borderRadius:9, cursor:'pointer',
          border:'1px solid var(--border2)', background:'var(--bg3)',
          color:'var(--text)', fontSize:13, fontWeight:600, marginBottom:14,
          display:'flex', alignItems:'center', justifyContent:'center', gap:8,
        }}>
          <svg width="16" height="16" viewBox="0 0 24 24"><path fill="#4285f4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34a853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#fbbc05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#ea4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
          Continue with Google
        </button>

        <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:14 }}>
          <div style={{ flex:1, height:1, background:'var(--border)' }}/>
          <span style={{ fontSize:10, color:'var(--text3)', fontFamily:'var(--mono)' }}>or</span>
          <div style={{ flex:1, height:1, background:'var(--border)' }}/>
        </div>

        <form onSubmit={isSignIn ? handleSignIn : handleSignUp} style={{ display:'flex', flexDirection:'column', gap:10 }}>
          {!isSignIn && (
            <input style={inputStyle} placeholder="Full name" value={name} onChange={e=>setName(e.target.value)} autoComplete="name"/>
          )}
          <input style={inputStyle} type="email" placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email"/>
          <input style={inputStyle} type="password" placeholder="Password" value={pass} onChange={e=>setPass(e.target.value)} autoComplete={isSignIn?'current-password':'new-password'}/>
          {!isSignIn && (
            <input style={inputStyle} type="password" placeholder="Confirm password" value={confirm} onChange={e=>setConfirm(e.target.value)} autoComplete="new-password"/>
          )}
          <button type="submit" disabled={loading} style={{
            width:'100%', padding:'11px', borderRadius:9, cursor:'pointer',
            border:`1.5px solid ${ORANGE_BORDER}`, background: ORANGE_DIM,
            color: ORANGE, fontSize:13, fontWeight:800, fontFamily:'var(--mono)', marginTop:2,
          }}>
            {loading ? '…' : isSignIn ? 'Sign In' : 'Create Account'}
          </button>
        </form>

        <div style={{ textAlign:'center', marginTop:14, fontSize:11, color:'var(--text3)' }}>
          {isSignIn
            ? <>No account? <span onClick={()=>switchTab('signup')} style={{color:ORANGE,cursor:'pointer',fontWeight:700}}>Sign up free</span></>
            : <>Have an account? <span onClick={()=>switchTab('signin')} style={{color:ORANGE,cursor:'pointer',fontWeight:700}}>Sign in</span></>
          }
        </div>
      </div>
    </div>
  )
}

// ── UserMenu ───────────────────────────────────────────────────────────────────
function UserMenu({ user, onLogout, onGoToSettings }) {
  const [open, setOpen] = React.useState(false)
  if (!user) return null
  return (
    <div style={{ position:'relative' }}>
      <button onClick={()=>setOpen(v=>!v)} style={{
        background:'none', border:`1.5px solid ${ORANGE_BORDER}`, borderRadius:20,
        padding:'3px 10px 3px 5px', cursor:'pointer',
        display:'flex', alignItems:'center', gap:6,
        color: ORANGE, fontSize:11, fontFamily:'var(--mono)', fontWeight:700,
      }}>
        <div style={{
          width:22, height:22, borderRadius:'50%', background: ORANGE_DIM,
          border:`1.5px solid ${ORANGE_BORDER}`, display:'flex', alignItems:'center',
          justifyContent:'center', fontSize:11, fontWeight:800, color: ORANGE, flexShrink:0,
        }}>
          {(user.displayName||user.email||'U')[0].toUpperCase()}
        </div>
        {(user.displayName||user.email||'').split(/[\s@]/)[0].slice(0,10)}
      </button>
      {open && (
        <>
          <div onClick={()=>setOpen(false)} style={{ position:'fixed',inset:0,zIndex:299 }}/>
          <div style={{
            position:'absolute', right:0, top:'calc(100% + 6px)', zIndex:300,
            background:'var(--bg2)', border:'1px solid var(--border2)',
            borderRadius:12, padding:8, minWidth:160,
            boxShadow:'0 8px 32px rgba(0,0,0,0.6)',
          }}>
            <div style={{ fontSize:10, fontFamily:'var(--mono)', color:'var(--text3)', padding:'4px 8px 8px' }}>
              {user.email || `User ID: ${user.uid}`}
            </div>
            <button onClick={()=>{setOpen(false);onGoToSettings()}} style={{
              display:'block', width:'100%', padding:'8px 10px', borderRadius:8,
              border:'none', background:'none', cursor:'pointer', textAlign:'left',
              fontSize:12, fontWeight:600, color:'var(--text2)',
            }}>⚙ Settings</button>
            <button onClick={()=>{setOpen(false);onLogout()}} style={{
              display:'block', width:'100%', padding:'8px 10px', borderRadius:8,
              border:'none', background:'none', cursor:'pointer', textAlign:'left',
              fontSize:12, fontWeight:600, color:'var(--red)',
            }}>↩ Sign out</button>
          </div>
        </>
      )}
    </div>
  )
}

// ── Nav tabs config ────────────────────────────────────────────────────────────
// Coins Sniper: TF tabs + builder + settings (no Binance tabs)
const CS_TABS = [
  { id: '1m',  label: '1m',  color: '#ff6b6b' },
  { id: '3m',  label: '3m',  color: '#ffa94d' },
  { id: '5m',  label: '5m',  color: '#ffd43b' },
  { id: '15m', label: '15m', color: '#69db7c' },
  { id: '30m', label: '30m', color: '#38d9a9' },
  { id: '1h',  label: '1h',  color: '#4dabf7' },
  { id: '4h',  label: '4h',  color: '#9775fa' },
  { id: '1d',  label: 'D', color: '#f783ac' },
  { id: 'clear', label: 'Clear results', color: '#ff4757', isClear: true },
  { id: 'builder',  label: 'Pattern Builder', color: 'var(--lime)', isBuilder: true },
  { id: 'settings', label: 'settings', color: ORANGE, isSettings: true },
]


// ── History Tab ────────────────────────────────────────────────────────────────
function HistoryTab() {
  const [history,   setHistory]   = React.useState(() => historyLoad())
  const [tfFilter,  setTfFilter]  = React.useState('all')
  const [sortCol,   setSortCol]   = React.useState('time')
  const [sortDir,   setSortDir]   = React.useState('desc')
  const [sideFilter,setSideFilter]= React.useState('all')

  // Refresh from storage whenever tab becomes visible
  React.useEffect(() => { setHistory(historyLoad()) }, [])

  const allTfs = React.useMemo(() =>
    ['1m','3m','5m','15m','30m','1h','4h','1d'].filter(tf => (history[tf]||[]).length > 0)
  , [history])

  const rows = React.useMemo(() => {
    const src = tfFilter === 'all'
      ? Object.values(history).flat()
      : (history[tfFilter] || [])
    return [...src]
      .filter(h => sideFilter === 'all' ? true : h.side === sideFilter)
      .sort((a, b) => {
        let c = 0
        if (sortCol === 'time')   c = a.time - b.time
        if (sortCol === 'symbol') c = a.symbol.localeCompare(b.symbol)
        if (sortCol === 'volume') c = (a.volume ?? 0) - (b.volume ?? 0)
        if (sortCol === 'gain')   c = (parseFloat(a.gainPct) || 0) - (parseFloat(b.gainPct) || 0)
        return sortDir === 'desc' ? -c : c
      })
  }, [history, tfFilter, sortCol, sortDir, sideFilter])

  function toggleSort(col) {
    if (sortCol === col) setSortDir(d => d === 'desc' ? 'asc' : 'desc')
    else { setSortCol(col); setSortDir('desc') }
  }

  function clearHistory() {
    const data = historyLoad()
    if (tfFilter === 'all') { historySave({}); setHistory({}) }
    else { data[tfFilter] = []; historySave(data); setHistory({...data}) }
  }

  const DC = '#7ecfff', DD = 'rgba(126,207,255,0.10)'
  const SH = (col) => ({
    padding:'4px 8px', borderRadius:6, cursor:'pointer', fontSize:9,
    fontFamily:'var(--mono)', fontWeight: sortCol===col?800:400, whiteSpace:'nowrap',
    border:`1px solid ${sortCol===col?DC:'var(--border)'}`,
    background:sortCol===col?DD:'transparent',
    color:sortCol===col?DC:'var(--text3)',
  })

  return (
    <div style={{display:'flex', flexDirection:'column', gap:0, height:'100%'}}>

      {/* ── TF filter pills ── */}
      <div style={{display:'flex', gap:5, flexWrap:'wrap', padding:'8px 12px 6px'}}>
        {['all', ...allTfs].map(tf => {
          const col = tf === 'all' ? '#aaa' : (TF_COLORS[tf] || '#aaa')
          const cnt = tf === 'all' ? Object.values(history).flat().length : (history[tf]||[]).length
          return (
            <button key={tf} onClick={() => setTfFilter(tf)} style={{
              padding:'4px 10px', borderRadius:7, cursor:'pointer', fontSize:10,
              fontFamily:'var(--mono)', fontWeight: tfFilter===tf?800:400,
              border:`1.5px solid ${tfFilter===tf?col:'var(--border)'}`,
              background:tfFilter===tf?col+'22':'transparent',
              color:tfFilter===tf?col:'var(--text3)',
            }}>
              {tf === 'all' ? 'All' : tf.toUpperCase()}
              <span style={{marginLeft:4, fontSize:9, opacity:.7}}>({cnt})</span>
            </button>
          )
        })}

        {/* Side filter */}
        <div style={{width:1,height:20,background:'var(--border)',margin:'auto 2px'}}/>
        {[['all','All'],['bull','▲'],['bear','▼']].map(([v,l])=>(
          <button key={v} onClick={()=>setSideFilter(v)} style={{
            padding:'4px 9px', borderRadius:7, cursor:'pointer', fontSize:10,
            fontFamily:'var(--mono)', fontWeight:sideFilter===v?800:400,
            border:`1.5px solid ${sideFilter===v?(v==='bull'?'#00e676':v==='bear'?'#ff4757':'#aaa'):'var(--border)'}`,
            background:sideFilter===v?(v==='bull'?'rgba(0,230,118,0.12)':v==='bear'?'rgba(255,71,87,0.12)':'rgba(255,255,255,0.06)'):'transparent',
            color:sideFilter===v?(v==='bull'?'#00e676':v==='bear'?'#ff4757':'var(--text)'):'var(--text3)',
          }}>{l}</button>
        ))}

        {/* Export + Clear — pushed right */}
        <div style={{marginLeft:'auto', display:'flex', gap:5}}>
          <button onClick={() => exportHistoryCSV(history, tfFilter)} style={{
            padding:'4px 10px', borderRadius:7, cursor:'pointer', fontSize:10,
            fontFamily:'var(--mono)', fontWeight:700,
            border:'1.5px solid rgba(0,230,118,0.4)', background:'rgba(0,230,118,0.08)',
            color:'#00e676',
          }}>↓ Excel</button>
          <button onClick={clearHistory} style={{
            padding:'4px 10px', borderRadius:7, cursor:'pointer', fontSize:10,
            fontFamily:'var(--mono)', fontWeight:700,
            border:'1.5px solid rgba(255,60,80,0.35)', background:'rgba(255,60,80,0.07)',
            color:'#ff4757',
          }}>Clear</button>
        </div>
      </div>

      {/* ── Sort bar ── */}
      <div style={{display:'flex', alignItems:'center', gap:5, padding:'2px 12px 8px', flexWrap:'wrap'}}>
        <span style={{fontSize:9, color:'var(--text3)', fontFamily:'var(--mono)'}}>SORT:</span>
        {[['time','Time'],['symbol','A-Z'],['gain','Gain'],['volume','Vol']].map(([col,lbl])=>(
          <button key={col} onClick={()=>toggleSort(col)} style={SH(col)}>
            {lbl}{sortCol===col?(sortDir==='desc'?' ↓':' ↑'):''}
          </button>
        ))}
        <span style={{marginLeft:'auto', fontSize:9, fontFamily:'var(--mono)', color:'var(--text3)'}}>
          {rows.length} result{rows.length!==1?'s':''}
          {HISTORY_CAP < 1000 ? ` · max ${HISTORY_CAP}/TF` : ''}
        </span>
      </div>

      {/* ── Rows ── */}
      {rows.length === 0 ? (
        <div style={{flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center',
          color:'var(--text3)', fontFamily:'var(--mono)', fontSize:12, gap:8, padding:24}}>
          <span style={{fontSize:32}}>📭</span>
          No history yet — run a scan to start recording.
        </div>
      ) : (
        <div style={{flex:1, overflow:'auto', padding:'0 12px 40px', WebkitOverflowScrolling:'touch'}}>
          {rows.map((h, i) => {
            const isBull = h.side === 'bull'
            const col = isBull ? '#00e676' : '#ff4757'
            const bd  = isBull ? 'rgba(0,230,118,0.3)' : 'rgba(255,71,87,0.3)'
            const bg  = isBull ? 'rgba(0,230,118,0.04)' : 'rgba(255,71,87,0.04)'
            const tfCol = TF_COLORS[h.timeframe] || '#aaa'
            return (
              <div key={h.id ?? i} style={{
                display:'flex', alignItems:'center', gap:8, padding:'9px 11px',
                borderRadius:10, marginBottom:6,
                border:`1.5px solid ${bd}`, background:bg,
              }}>
                <span style={{fontSize:16, flexShrink:0}}>{h.scannerIcon || (isBull?'🟢':'🔴')}</span>
                <div style={{flex:1, minWidth:0}}>
                  <div style={{display:'flex', alignItems:'center', gap:5, flexWrap:'wrap', marginBottom:2}}>
                    <span style={{fontWeight:900, fontSize:13, color:col, fontFamily:'var(--mono)'}}>
                      {h.symbol.replace('USDT','')}<span style={{fontSize:9,fontWeight:400,color:'var(--text3)'}}>/USDT</span>
                    </span>
                    <span style={{fontSize:8, fontFamily:'var(--mono)', fontWeight:700, padding:'1px 5px',
                      borderRadius:4, background:tfCol+'22', color:tfCol, border:`1px solid ${tfCol}55`}}>
                      {h.timeframe.toUpperCase()}
                    </span>
                    <span style={{fontSize:8, fontFamily:'var(--mono)', fontWeight:800, padding:'1px 5px',
                      borderRadius:4, background:col+'18', color:col, border:`1px solid ${col}40`}}>
                      {h.scannerName}
                    </span>
                    {h.gainPct != null && (
                      <span style={{fontSize:8, fontFamily:'var(--mono)', fontWeight:800, padding:'1px 5px',
                        borderRadius:4, background:'rgba(255,167,38,0.12)', color:'#ffa726', border:'1px solid rgba(255,167,38,0.3)'}}>
                        {parseFloat(h.gainPct)>=0?'+':''}{h.gainPct}%
                      </span>
                    )}
                  </div>
                  <div style={{fontSize:10, fontFamily:'var(--mono)', color:'var(--text3)'}}>
                    {fmtHistoryDate(h.time)}
                    {h.close  != null && <> · <span style={{color:'var(--text2)'}}>Close ${typeof h.close==='number'?h.close.toFixed(4):h.close}</span></>}
                    {h.volume > 0    && <> · <span style={{color:'var(--text3)'}}>Vol {h.volume >= 1e9 ? (h.volume/1e9).toFixed(1)+'B' : h.volume >= 1e6 ? (h.volume/1e6).toFixed(1)+'M' : h.volume >= 1e3 ? (h.volume/1e3).toFixed(0)+'K' : h.volume}</span></>}
                  </div>
                </div>
                <div style={{display:'flex', flexDirection:'column', alignItems:'center', gap:4, flexShrink:0}}>
                  <span style={{fontSize:12, color:col}}>{isBull?'▲':'▼'}</span>
                  <a href={tvUrl(h.symbol, h.timeframe)} target="_blank" rel="noopener noreferrer"
                    onClick={e => e.stopPropagation()}
                    title="Open on TradingView"
                    style={{
                      display:'flex', alignItems:'center', justifyContent:'center',
                      width:24, height:24, borderRadius:6,
                      background:'rgba(33,150,243,0.12)', border:'1.5px solid rgba(33,150,243,0.4)',
                      color:'#2196f3', textDecoration:'none', fontSize:12,
                    }}>📈</a>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Patterns modal (inline bottom sheet) — Patterns tab + History tab ─────────
function PatternsModal({ open, onClose, settings, update, onGoToBuilder }) {
  const [openId, setOpenId] = React.useState(null)
  const [statusFilter, setStatusFilter] = React.useState('all')
  const [sideFilter, setSideFilter] = React.useState('all')
  const [nameSort, setNameSort] = React.useState('original')
  if (!open) return null
  const patterns = (settings.customPatterns || [])
  const baseName = p => String(p.name || '').replace(/\b(buy|sell|bull|bear|bullish|bearish|long|short|mirror)\b/gi,' ').replace(/[^a-z0-9\u0080-\uffff]+/gi,' ').trim().toLowerCase()
  const byId = new Map(patterns.map(p=>[p.id,p]))
  const groupName = p => baseName(byId.get(p.mirrorOf) || p)
  const visiblePatterns = patterns.filter(p =>
    (statusFilter==='all' || (statusFilter==='locked' && p.locked) || (statusFilter==='unlocked' && !p.locked) || (statusFilter==='enabled' && p.enabled) || (statusFilter==='disabled' && !p.enabled)) &&
    (sideFilter==='all' || p.side===sideFilter))
  if(nameSort!=='original') visiblePatterns.sort((a,b)=>{
    const cmp=groupName(a).localeCompare(groupName(b),undefined,{numeric:true,sensitivity:'base'})
    return (nameSort==='desc'?-cmp:cmp) || (Number(b.side==='bull')-Number(a.side==='bull')) || String(a.name||'').localeCompare(String(b.name||''))
  })

  function condFormula(c) {
    const rhs = c.rhsMode==='number'  ? (c.rhsNum??0)
      : c.rhsMode==='field'   ? c.rhsField
      : c.rhsMode==='mult'    ? `${c.rhsField}×${c.rhsMult??1}`
      : c.rhsMode==='pct'     ? `${c.rhsField}${(c.rhsPct??0)>=0?'+':''}${c.rhsPct??0}%`
      : c.rhsMode==='pctdiff' ? `(${c.lhsField}/${c.rhsField}−1)×100 ${c.op} ${c.rhsNum??0}%`
      : c.rhsField
    return `${c.lhsField} ${c.op} ${rhs}`
  }

  return (
    <>
      <div onClick={onClose} style={{
        position:'fixed', inset:0, zIndex:499,
        background:'rgba(0,0,0,0.65)', backdropFilter:'blur(4px)',
      }}/>
      <div style={{
        position:'fixed', bottom:0, left:0, right:0, zIndex:500,
        background:'var(--bg1)', borderRadius:'22px 22px 0 0',
        border:'1px solid var(--border2)', maxHeight:'82vh',
        overflow:'hidden', display:'flex', flexDirection:'column',
      }}>
        {/* Drag handle */}
        <div style={{width:38,height:4,borderRadius:2,background:'var(--border2)',margin:'12px auto 0',flexShrink:0}}/>

        {/* Header */}
        <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', padding:'12px 16px 0', flexShrink:0}}>
          <div style={{fontWeight:800, fontSize:15, color:'var(--text)'}}>
            Patterns <span style={{fontSize:11,fontFamily:'var(--mono)',color:'var(--text3)',fontWeight:400}}>({patterns.length})</span>
          </div>
          <div style={{display:'flex', gap:6, alignItems:'center'}}>
            <button onClick={()=>{onClose();onGoToBuilder()}} style={{
              padding:'6px 14px', borderRadius:8, cursor:'pointer',
              border:`1.5px solid ${ORANGE_BORDER}`, background:ORANGE_DIM,
              color:ORANGE, fontSize:11, fontWeight:800, fontFamily:'var(--mono)',
            }}>+ New</button>
            <button onClick={onClose} style={{background:'none',border:'none',cursor:'pointer',fontSize:22,color:'var(--text3)',lineHeight:1}}>✕</button>
          </div>
        </div>

        {/* Enable All / Disable All row */}
        {patterns.length > 0 && (
          <div style={{display:'flex', alignItems:'center', gap:8, padding:'10px 16px 0', flexShrink:0}}>
            <span style={{fontSize:10,fontFamily:'var(--mono)',color:'var(--text3)',flexShrink:0}}>
              {patterns.filter(p=>p.enabled).length}/{patterns.length} ON
            </span>
            <div style={{flex:1, height:1, background:'var(--border)'}}/>
            <button
              onClick={() => update(prev => ({
                customPatterns: (prev.customPatterns||[]).map(p => ({...p, enabled: true}))
              }))}
              style={{
                padding:'4px 12px', borderRadius:7, cursor:'pointer',
                fontSize:10, fontWeight:800, fontFamily:'var(--mono)',
                border:'1.5px solid rgba(0,230,118,0.5)',
                background:'rgba(0,230,118,0.1)', color:'#00e676',
              }}
            >Enable All</button>
            <button
              onClick={() => update(prev => ({
                customPatterns: (prev.customPatterns||[]).map(p => ({...p, enabled: false}))
              }))}
              style={{
                padding:'4px 12px', borderRadius:7, cursor:'pointer',
                fontSize:10, fontWeight:800, fontFamily:'var(--mono)',
                border:'1.5px solid rgba(255,60,80,0.4)',
                background:'rgba(255,60,80,0.08)', color:'#ff4757',
              }}
            >Disable All</button>
          </div>
        )}
        {/* Lock All / Unlock All row */}
        {patterns.length > 0 && (
          <div style={{display:'flex', alignItems:'center', gap:8, padding:'6px 16px 0', flexShrink:0}}>
            <span style={{fontSize:10,fontFamily:'var(--mono)',color:'var(--text3)',flexShrink:0}}>
              {patterns.filter(p=>p.locked).length}/{patterns.length} locked
            </span>
            <div style={{flex:1, height:1, background:'var(--border)'}}/>
            <button
              onClick={() => update(prev => ({
                customPatterns: (prev.customPatterns||[]).map(p => ({...p, locked: true}))
              }))}
              style={{
                padding:'4px 12px', borderRadius:7, cursor:'pointer',
                fontSize:10, fontWeight:800, fontFamily:'var(--mono)',
                border:'1.5px solid rgba(255,200,0,0.5)',
                background:'rgba(255,200,0,0.1)', color:'#ffc800',
              }}
            >Lock All</button>
            <button
              onClick={() => update(prev => ({
                customPatterns: (prev.customPatterns||[]).map(p => ({...p, locked: false}))
              }))}
              style={{
                padding:'4px 12px', borderRadius:7, cursor:'pointer',
                fontSize:10, fontWeight:800, fontFamily:'var(--mono)',
                border:'1.5px solid rgba(180,180,180,0.35)',
                background:'rgba(180,180,180,0.07)', color:'#aaa',
              }}
            >Unlock All</button>
          </div>
        )}

        <div style={{display:'flex',flexWrap:'wrap',gap:6,padding:'10px 16px 0',flexShrink:0}}>
          {[[statusFilter,setStatusFilter,[['all','All status'],['locked','Locked'],['unlocked','Unlocked'],['enabled','Enabled'],['disabled','Disabled']]],[sideFilter,setSideFilter,[['all','Both sides'],['bull','Bull only'],['bear','Bear only']]],[nameSort,setNameSort,[['original','Original order'],['asc','A → Z (pairs)'],['desc','Z → A (pairs)']]]].map(([value,setter,options],i)=>
            <select key={i} aria-label={['Pattern status','Pattern side','Pattern order'][i]} value={value} onChange={e=>setter(e.target.value)} style={{flex:'1 1 100px',minWidth:0,padding:'7px 5px',borderRadius:7,background:'var(--bg2)',color:'var(--text)',border:'1px solid var(--border)',fontSize:11}}>{options.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>)}
          <span style={{fontSize:10,color:'var(--text3)',alignSelf:'center'}}>{visiblePatterns.length}/{patterns.length}</span>
        </div>
        {/* Divider */}
        <div style={{height:1, background:'var(--border)', margin:'10px 0 0', flexShrink:0}}/>

        {/* Tab content */}
        <div style={{flex:1, overflow:'hidden', display:'flex', flexDirection:'column', minHeight:0}}>

          <div style={{overflow:'auto', padding:'8px 12px 40px', WebkitOverflowScrolling:'touch'}}>
              {patterns.length === 0 ? (
                <div style={{textAlign:'center', padding:'36px 16px', color:'var(--text3)', fontSize:12, fontFamily:'var(--mono)', lineHeight:1.7}}>
                  No patterns yet.<br/>Tap &quot;+ New&quot; to build one.
                </div>
              ) : visiblePatterns.length === 0 ? <div style={{padding:24,textAlign:'center',color:'var(--text3)'}}>No matching patterns.</div> : visiblePatterns.map(p => {
                const isBull  = p.side === 'bull'
                const isLocked = p.locked
                const pColor  = isLocked ? 'rgb(255,200,0)' : isBull ? '#00e676' : '#ff4757'
                const pGlow   = isLocked ? 'rgba(255,200,0,0.25)' : isBull ? 'rgba(0,230,118,0.22)' : 'rgba(255,60,80,0.22)'
                const pBorder = isLocked ? 'rgba(255,200,0,0.65)' : isBull ? 'rgba(0,230,118,0.55)' : 'rgba(255,60,80,0.55)'
                const pDim    = isLocked ? 'rgba(255,200,0,0.06)' : isBull ? 'rgba(0,230,118,0.07)' : 'rgba(255,60,80,0.07)'
                const pFade   = isLocked ? 'rgba(255,200,0,0.12)' : isBull ? 'rgba(0,230,118,0.15)' : 'rgba(255,60,80,0.15)'
                const pBorderDim = isLocked ? 'rgba(255,200,0,0.3)' : isBull ? 'rgba(0,230,118,0.28)' : 'rgba(255,71,87,0.28)'
                const allConds = (p.conditions||[]).filter(c=>c.enabled)
                const isOpen  = openId === p.id
                return (
                  <div key={p.id} style={{
                    borderRadius:14, marginBottom:10,
                    border:`2px solid ${p.enabled ? pBorder : pBorderDim}`,
                    background: isOpen ? pDim : 'var(--bg2)',
                    boxShadow: p.enabled ? isOpen ? `0 0 18px ${pGlow}, inset 0 0 12px ${pFade}` : `0 0 10px ${pGlow}` : 'none',
                    overflow:'hidden', transition:'box-shadow .2s, border-color .2s, background .15s',
                  }}>
                    <div onClick={() => setOpenId(isOpen ? null : p.id)}
                      style={{display:'flex', alignItems:'center', gap:10, padding:'11px 13px', cursor:'pointer'}}>
                      <span style={{fontSize:20, flexShrink:0}}>{p.icon || (isBull?'🟢':'🔴')}</span>
                      <div style={{flex:1, minWidth:0}}>
                        <div style={{display:'flex', alignItems:'center', gap:5, minWidth:0}}>
                          <div style={{fontWeight:800, fontSize:14, color: pColor,
                            whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', flex:1, minWidth:0}}>{p.name}</div>
                          {isLocked && (
                            <span style={{flexShrink:0, padding:'1px 6px', borderRadius:5,
                              background:'rgba(255,200,0,0.15)', border:'1px solid rgba(255,200,0,0.5)',
                              color:'rgb(255,200,0)', fontFamily:'var(--mono)', fontSize:9, fontWeight:800}}>🔒 LOCKED</span>
                          )}
                        </div>
                        <div style={{fontSize:9, fontFamily:'var(--mono)', color:'var(--text3)', marginTop:2,
                          whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis'}}>
                          {isBull?'BULL':'BEAR'} · {(p.tfs||[]).join(' ') || 'no TF'} · {allConds.length} cond{allConds.length!==1?'s':''}
                          {isLocked && <span style={{color:'rgba(255,200,0,0.7)'}}> · scanning always</span>}
                          {p.notifyEnabled === true
                            ? <span style={{color:'#ff8c1a'}}> · alerts on</span>
                            : <span style={{color:'var(--text2)', opacity:0.85}}> · alerts off</span>}
                        </div>
                      </div>
                      {/* Per-pattern Notification gate (default disabled) */}
                      <button
                        type="button"
                        aria-label={p.notifyEnabled === true ? `Mute notifications for ${p.name}` : `Enable notifications for ${p.name}`}
                        aria-pressed={p.notifyEnabled === true}
                        onClick={e => {
                          e.stopPropagation()
                          update(prev => ({
                            customPatterns:(prev.customPatterns||[]).map(x=>x.id===p.id?{...x,notifyEnabled:x.notifyEnabled!==true}:x)
                          }))
                        }}
                        title={p.notifyEnabled === true ? 'Notifications ON — tap to disable' : 'Notifications OFF (default) — tap to enable'}
                        style={{
                          width:30, height:22, borderRadius:7, cursor:'pointer', flexShrink:0,
                          display:'flex', alignItems:'center', justifyContent:'center',
                          background: p.notifyEnabled === true ? 'rgba(255,107,0,0.22)' : 'rgba(148,163,184,0.14)',
                          border: `1.5px solid ${p.notifyEnabled === true ? '#ff6b00' : 'rgba(203,213,225,0.5)'}`,
                          color: p.notifyEnabled === true ? '#ff6b00' : '#cbd5e1',
                          fontSize:13, fontWeight:700, lineHeight:1, transition:'all .2s',
                          opacity: p.notifyEnabled === true ? 1 : 0.78,
                          filter: p.notifyEnabled === true ? 'none' : 'grayscale(0.55) brightness(1.18)',
                          boxShadow: p.notifyEnabled === true ? '0 0 10px rgba(255,107,0,0.7), 0 0 4px rgba(255,167,38,0.85)' : 'none',
                        }}
                      >{p.notifyEnabled === true ? '🔔' : '🔕'}</button>
                      {/* Lock/Unlock toggle */}
                      <div onClick={e => {
                          e.stopPropagation()
                          update(prev => ({
                            customPatterns:(prev.customPatterns||[]).map(x=>x.id===p.id?{...x,locked:!x.locked}:x)
                          }))
                        }} title={isLocked ? 'Unlock pattern' : 'Lock pattern'} style={{
                          width:30, height:22, borderRadius:7, cursor:'pointer', flexShrink:0,
                          display:'flex', alignItems:'center', justifyContent:'center',
                          background: isLocked ? 'rgba(255,200,0,0.15)' : 'rgba(180,180,180,0.07)',
                          border: `1.5px solid ${isLocked ? 'rgba(255,200,0,0.6)' : 'rgba(180,180,180,0.25)'}`,
                          fontSize:13, lineHeight:1, transition:'all .2s',
                          boxShadow: isLocked ? '0 0 7px rgba(255,200,0,0.3)' : 'none',
                        }}>{isLocked ? '🔒' : '🔓'}</div>
                      {/* Scan ON/OFF toggle — independent of lock state */}
                      <div onClick={e => {
                          e.stopPropagation()
                          update(prev => ({
                            customPatterns:(prev.customPatterns||[]).map(x=>x.id===p.id?{...x,enabled:!x.enabled}:x)
                          }))
                        }} style={{
                        width:40, height:22, borderRadius:11, cursor:'pointer', flexShrink:0, position:'relative',
                        background: p.enabled ? pColor : 'var(--bg3)',
                        border:`2px solid ${p.enabled ? pBorder : 'var(--border)'}`,
                        boxShadow: p.enabled ? `0 0 8px ${pGlow}` : 'none', transition:'all .2s',
                      }}>
                        <div style={{position:'absolute', top:2, left:p.enabled?18:2, width:14, height:14,
                          borderRadius:'50%', background:'#fff', transition:'left .2s', boxShadow:'0 1px 3px rgba(0,0,0,0.4)'}}/>
                      </div>
                      <span style={{color:'var(--text3)', fontSize:11, flexShrink:0, marginLeft:2}}>{isOpen ? '▲' : '▼'}</span>
                    </div>
                    {isOpen && (
                      <div style={{borderTop:`1.5px solid ${pBorder}`}}>
                        {allConds.length === 0 ? (
                          <div style={{padding:'12px 14px', fontSize:11, fontFamily:'var(--mono)', color:'var(--text3)'}}>No enabled conditions.</div>
                        ) : allConds.map((c, i) => {
                          const join = i < allConds.length-1 ? (allConds[i].joinNext || 'AND') : null
                          return (
                            <div key={c.id||i}>
                              <div style={{display:'flex', alignItems:'center', gap:10, padding:'10px 14px',
                                borderBottom: join ? `1px solid ${pColor}20` : 'none',
                                background: i % 2 === 0 ? 'rgba(0,0,0,0.08)' : 'transparent'}}>
                                <div style={{width:22,height:22,borderRadius:6,flexShrink:0,background:`${pColor}20`,
                                  border:`1.5px solid ${pColor}`,boxShadow:`0 0 6px ${pGlow}`,
                                  display:'flex',alignItems:'center',justifyContent:'center',
                                  fontSize:10,fontWeight:900,color:pColor,fontFamily:'var(--mono)'}}>{i+1}</div>
                                <span style={{fontSize:12,fontFamily:'var(--mono)',color:'var(--text)',flex:1,lineHeight:1.5,wordBreak:'break-word'}}>
                                  {c.htfTf ? <span style={{color:'rgba(179,136,255,1)',marginRight:4}}>[{c.htfTf.toUpperCase()}]</span> : null}
                                  {condFormula(c)}
                                </span>
                                <span style={{fontSize:15,flexShrink:0,color:pColor,textShadow:`0 0 8px ${pGlow}`}}>✓</span>
                              </div>
                              {join && (
                                <div style={{display:'flex',alignItems:'center',justifyContent:'center',padding:'3px 0'}}>
                                  <span style={{fontSize:9,fontFamily:'var(--mono)',fontWeight:900,
                                    color:join==='OR'?'#ff9800':pColor,padding:'1px 8px',borderRadius:4,
                                    background:join==='OR'?'rgba(255,152,0,0.12)':`${pColor}12`,
                                    border:`1px solid ${join==='OR'?'rgba(255,152,0,0.3)':pColor+'30'}`,
                                    letterSpacing:'.06em'}}>{join}</span>
                                </div>
                              )}
                            </div>
                          )
                        })}
                        <div style={{display:'flex',justifyContent:'flex-end',padding:'8px 14px 10px',borderTop:`1px solid ${pColor}20`}}>
                          <button onClick={()=>{onClose();onGoToBuilder()}} style={{
                            fontSize:10,fontFamily:'var(--mono)',fontWeight:700,color:ORANGE,cursor:'pointer',
                            background:ORANGE_DIM,border:`1px solid ${ORANGE_BORDER}`,padding:'4px 12px',borderRadius:7,
                          }}>Edit in Builder →</button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
          </div>
        </div>
      </div>
    </>
  )
}

// ── Session helpers — survive reload, clear when tab closes ───────────────────
const SS_TAB      = 'cs_activeTab'
const SS_TAPPED   = 'cs_tappedTabs'
function ssGetTab()    { try { return sessionStorage.getItem(SS_TAB) || '15m' } catch { return '15m' } }
function ssGetTapped() { try { return new Set(JSON.parse(sessionStorage.getItem(SS_TAPPED) || '[]')) } catch { return new Set() } }
function ssSaveTab(t)    { try { sessionStorage.setItem(SS_TAB,    t) } catch {} }
function ssSaveTapped(s) { try { sessionStorage.setItem(SS_TAPPED, JSON.stringify([...s])) } catch {} }

// ── Main App ───────────────────────────────────────────────────────────────────
export default function App() {
  useEffect(() => {
    let unsubscribe = () => {}
    let cancelled = false

    listenForForegroundMessages()
      .then(stop => {
        if (cancelled) stop()
        else unsubscribe = stop
      })
      .catch(error => console.warn('[CoinSniper] Foreground push listener failed:', error?.message || error))

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const [activeTab,      setActiveTab]      = useState(() => { const q=new URLSearchParams(location.search); const tf=q.get('timeframe'); return q.get('signal')==='1' && ['1m','3m','5m','15m','30m','1h','4h','1d'].includes(tf) ? tf : ssGetTab() })
  const [user,           setUser]           = useState(null)
  const [authReady,      setAuthReady]      = useState(false)
  const [alertCounts,    setAlertCounts]    = useState({})
  const [showLoginModal, setShowLoginModal] = useState(false)
  const [scanProgress,   setScanProgress]   = useState({ pct: -1, color: ORANGE })
  const [settingsOpenCount, setSettingsOpenCount] = useState(0)
  const [showPatterns,   setShowPatterns]   = useState(false)
  const [createPatternRequest, setCreatePatternRequest] = useState(null)
  const [openChartRequest, setOpenChartRequest] = useState(null)
  const [prevTab,        setPrevTab]        = useState(() => ssGetTab())
  const [userTappedTabs, setUserTappedTabs] = useState(() => ssGetTapped())
  const [showExitWarning,setShowExitWarning]= useState(false)
  const [exitHint, setExitHint] = useState('')
  const [isOnline,       setIsOnline]       = useState(() => navigator.onLine)
  const [backOnline,     setBackOnline]     = useState(false)

  useEffect(() => {
    const VALID_TFS = ['1m','3m','5m','15m','30m','1h','4h','1d']
    const normalizeTf = (raw) => {
      const s = String(raw || '').trim().toLowerCase()
      if (s === 'day' || s === 'd' || s === '1d') return '1d'
      if (s === '60' || s === '1h') return '1h'
      if (s === '240' || s === '4h') return '4h'
      if (VALID_TFS.includes(s)) return s
      if (['1','3','5','15','30'].includes(s)) return `${s}m`
      return '15m'
    }
    const handlePayload = (raw) => {
      if (!raw) return
      let payload = raw
      if (typeof raw === 'string') {
        try { payload = JSON.parse(raw) } catch { return }
      }
      const symbol = String(payload?.symbol || '').trim().toUpperCase()
      if (!symbol || !/^[A-Z0-9:_./-]{1,80}$/.test(symbol)) return
      const tf = normalizeTf(payload?.tf || payload?.timeframe)
      const sideRaw = String(payload?.side || 'bull').toLowerCase()
      const side = /^(sell|bear|down)$/.test(sideRaw) ? 'bear' : 'bull'
      const pattern = String(payload?.pattern || payload?.scannerName || 'Signal Alert')
      const pctNum = payload?.changePct != null && Number.isFinite(Number(payload.changePct)) ? Number(payload.changePct) : null
      const timeNum = payload?.time != null && Number.isFinite(Number(payload.time)) ? Number(payload.time) : Date.now()
      try { window.__COINS_SNIPER_DEEPLINK = null } catch (_) {}
      setShowPatterns(false)
      setShowLoginModal(false)
      setShowExitWarning(false)
      setActiveTab(tf)
      setOpenChartRequest({
        reqId: Date.now() + Math.random(),
        symbol,
        tf,
        side,
        pattern,
        changePct: pctNum,
        time: timeNum,
      })
    }

    const onOpenChartEvent = (e) => handlePayload(e?.detail)
    window.__COINS_SNIPER_READY = true
    window.addEventListener('coinsniper:open-chart', onOpenChartEvent)

    if (window.__COINS_SNIPER_DEEPLINK) {
      handlePayload(window.__COINS_SNIPER_DEEPLINK)
    }
    try {
      const nativePending = window.CoinsSniperNative?.consumePendingDeepLink?.()
      if (nativePending) handlePayload(nativePending)
    } catch (_) {}

    return () => {
      window.removeEventListener('coinsniper:open-chart', onOpenChartEvent)
    }
  }, [])

  const HOME_TAB    = '15m'
  const activeTabRef = React.useRef(activeTab)
  const showExitRef  = React.useRef(false)
  const nativeExit = Boolean(window.Capacitor?.Plugins?.App?.exitApp || navigator.app?.exitApp)
  const leavingRef = React.useRef(false)
  activeTabRef.current = activeTab
  showExitRef.current  = showExitWarning

  // Persist session state on every change
  React.useEffect(() => { ssSaveTab(activeTab) },      [activeTab])
  React.useEffect(() => { ssSaveTapped(userTappedTabs) }, [userTappedTabs])
  useEffect(() => {
    // Keep a history guard so browser/PWA back presses stay inside the app.
    const armBackGuard = () => {
      if (!nativeExit || leavingRef.current || window.history.state?.coinsSniperBackGuard) return
      try { window.history.pushState({ coinsSniperBackGuard: true }, '', window.location.href) } catch (_) {}
    }
    const handleBack = () => {
      if (showExitRef.current) {
        setShowExitWarning(false)
        setExitHint('')
      } else {
        const tab = activeTabRef.current
        if (tab !== HOME_TAB) {
          setActiveTab(HOME_TAB)
          setPrevTab(tab)
        } else {
          setShowExitWarning(true)
        }
      }
      // Re-arm after the current navigation event has completed.
      setTimeout(armBackGuard, 0)
    }
    const handlePop = () => { if (nativeExit && !leavingRef.current) handleBack() }
    const handleCordovaBack = e => {
      e?.preventDefault?.()
      handleBack()
    }

    armBackGuard()
    if (nativeExit) window.addEventListener('popstate', handlePop)
    document.addEventListener('backbutton', handleCordovaBack, false)

    // Capacitor Android hardware-back is a separate event from popstate.
    let capacitorBackListener
    try {
      const appPlugin = window.Capacitor?.Plugins?.App
      if (appPlugin?.addListener) {
        const result = appPlugin.addListener('backButton', handleBack)
        if (result?.then) result.then(listener => { capacitorBackListener = listener })
        else capacitorBackListener = result
      }
    } catch (_) {}

    return () => {
      window.removeEventListener('popstate', handlePop)
      document.removeEventListener('backbutton', handleCordovaBack, false)
      try { capacitorBackListener?.remove?.() } catch (_) {}
    }
  }, [])

  // Network detection — reload once connection is restored.
  useEffect(() => {
    let reloadTimer = null
    const off = () => {
      setIsOnline(false)
      setBackOnline(false)
      clearTimeout(reloadTimer)
    }
    const on = () => {
      setIsOnline(true)
      setBackOnline(true)
      clearTimeout(reloadTimer)
      // Give the connection a moment to stabilize, then refresh app data/state.
      reloadTimer = setTimeout(() => window.location.reload(), 1500)
    }
    window.addEventListener('offline', off)
    window.addEventListener('online', on)
    return () => {
      window.removeEventListener('offline', off)
      window.removeEventListener('online', on)
      clearTimeout(reloadTimer)
    }
  }, [])

  const { settings, update, reset, clearSortOverrides, cloudSynced, cloudSaving, saveNow, saveNowWithPatch, isFirstVisit } = useSettings(user)

  useEffect(() => {
    if (!checkConfigured()) { setAuthReady(true); return }
    let active = true
    let unsub = () => {}
    // Subscribe first so Firebase's persisted session is restored immediately;
    // then consume any pending Google redirect result without racing the listener.
    onAuthChanged(u => {
      if (!active) return
      setUser(u || null)
      setAuthReady(true)
    }).then(fn => {
      if (active) unsub = fn
      else fn?.()
    }).catch(error => {
      console.error('[CoinSniper] Auth listener failed:', error)
      if (active) setAuthReady(true)
    })
    getGoogleRedirectResult().then(u => {
      if (active && u) { setUser(u); setAuthReady(true) }
    }).catch(error => {
      console.error('[CoinSniper] Google redirect sign-in failed:', error)
      if (active) setAuthReady(true)
    })
    return () => { active = false; unsub() }
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.darkMode === false ? 'light' : 'dark')
  }, [settings.darkMode])

  useEffect(() => {
    const scale  = settings.fontScale  ?? 1
    const bold   = settings.fontBold   ?? false
    const family = settings.fontFamily ?? 'default'
    const fontMap = {
      default: "'Space Grotesk',system-ui,sans-serif",
      mono:    "'Space Mono',monospace",
      system:  "system-ui,-apple-system,sans-serif",
      rounded: "'Nunito','Space Grotesk',system-ui,sans-serif",
    }
    document.documentElement.style.setProperty('--font-scale',       String(scale))
    document.documentElement.style.setProperty('--font-weight-base', bold ? '600' : '400')
    document.documentElement.style.setProperty('--font',             fontMap[family] || fontMap.default)
    // Zoom only the scrollable content area — NOT the whole app shell.
    // Zooming the shell (which has a fixed 100dvh flex layout with the
    // topbar/bottom-nav as fixed-height siblings) made those bars visually
    // shift/overflow because their pixel heights no longer matched the
    // zoomed viewport math. Scoping zoom to just the content keeps the
    // top and bottom bars pinned exactly where they belong.
    const content = document.querySelector('.content-scroll-v2')
    if (content) content.style.zoom = String(scale)
    // Topbar/bottom-nav scale modestly via font-size instead, so their text
    // and icons still grow a bit with the setting without affecting layout height.
    const topbar = document.querySelector('.topbar-v2')
    const bottomNav = document.querySelector('.bottom-nav-v2')
    const barScale = 1 + (scale - 1) * 0.4 // dampened — bars grow slower than content
    if (topbar)    topbar.style.fontSize    = `calc(1em * ${barScale})`
    if (bottomNav) bottomNav.style.fontSize = `calc(1em * ${barScale})`
  }, [settings.fontScale, settings.fontBold, settings.fontFamily])

  function set(path, value) {
    const parts = path.split('.')
    if (parts.length === 1) { update({ [path]: value }); return }
    update(prev => {
      function setIn(obj, keys, val) {
        const [h, ...t] = keys
        if (!t.length) return { ...obj, [h]: val }
        return { ...obj, [h]: setIn(obj[h] || {}, t, val) }
      }
      return setIn(prev, parts, value)
    })
  }

  const handleAlertCount = useCallback((timeframe, count) => {
    setAlertCounts(prev => ({ ...prev, [timeframe]: count }))
  }, [])

  const handleScanProgress = useCallback((pct, color) => {
    setScanProgress({ pct, color: color || ORANGE })
  }, [])

  function navigateTo(tab) {
    if (tab === 'settings') {
      if (activeTab === 'settings') { setActiveTab(prevTab); return }
      setPrevTab(activeTab)
      setSettingsOpenCount(c => c + 1)
    }
    if (tab === 'builder') {
      if (activeTab === 'builder') { setActiveTab(prevTab); return }
      setPrevTab(activeTab)
    }
    setActiveTab(tab)
  }

  async function handleLogout() {
    const { logout } = await import('./firebase.js')
    await logout()
    // Clear localStorage so the next user (or the same user on re-login)
    // starts with a clean slate — prevents previous user's patterns from
    // being visible in the brief window before cloud sync completes.
    try { localStorage.removeItem('cfa_settings_v4') } catch(_) {}
    setUser(null)
    // Reload the page so all in-memory state (settings, alerts, scan state)
    // is fully cleared — avoids any stale React state bleeding across sessions.
    window.location.reload()
  }

  const togglePatterns = () => setShowPatterns(v => !v)

  function clearAllResults() {
    if (!window.confirm('Clear all results from every timeframe? Patterns and scan settings will remain unchanged.')) return
    try { localStorage.removeItem('cs_delta_results_v1') } catch (_) {}
    historySave({})
    setAlertCounts({})
    window.dispatchEvent(new Event('coinsniper:clear-results'))
    setActiveTab(prev => prev === 'clear' ? HOME_TAB : prev)
  }

  return (
    <div className="app-shell-v2">
      {/* Network status banner */}
      {(!isOnline || backOnline) && (() => {
        const off = !isOnline
        return (
          <div style={{
            position:'fixed', bottom:72, left:'50%', transform:'translateX(-50%)',
            zIndex:9999, pointerEvents: off ? 'auto' : 'none',
            display:'flex', flexDirection:'column', alignItems:'center',
            animation:'fadeSlideUp .3s ease',
          }}>
            <div style={{
              display:'flex', alignItems:'center', gap:10,
              padding:'10px 18px', borderRadius:14,
              background: off ? 'rgba(20,20,20,0.97)' : 'rgba(20,20,20,0.95)',
              border: `1.5px solid ${off ? '#ff4444' : '#00c896'}`,
              boxShadow: `0 4px 24px ${off ? 'rgba(255,68,68,0.35)' : 'rgba(0,200,150,0.3)'}`,
              color: off ? '#ff6666' : '#00e6a8',
              fontFamily:'var(--mono)', fontSize:13, fontWeight:700,
              letterSpacing:'0.03em', whiteSpace:'nowrap', minWidth:220,
            }}>
              <span style={{fontSize:18}}>{off ? 'No Internet Connection' : 'Back Online'}</span>
              {off && (
                <button onClick={() => window.history.back()} style={{
                  marginLeft:10, padding:'4px 12px', borderRadius:8, cursor:'pointer',
                  background:'rgba(255,68,68,0.18)', border:'1.5px solid #ff4444',
                  color:'#ff9999', fontFamily:'var(--mono)', fontSize:11, fontWeight:700,
                }}>Back</button>
              )}
            </div>
          </div>
        )
      })()}

      {showLoginModal && (
        <LoginModal onClose={() => setShowLoginModal(false)} onUserChange={u => { setUser(u); setShowLoginModal(false) }} />
      )}

      {/* Exit warning */}
      {showExitWarning && (
        <div style={{
          position:'fixed', inset:0, zIndex:3000,
          display:'flex', alignItems:'center', justifyContent:'center',
          background:'rgba(0,0,0,0.75)', backdropFilter:'blur(6px)',
        }}>
          <div style={{
            background:'var(--bg2)', border:`1.5px solid ${ORANGE_BORDER}`,
            borderRadius:20, padding:'28px 24px', width:'min(300px, 88vw)',
            boxShadow:'0 20px 60px rgba(0,0,0,0.8)',
            display:'flex', flexDirection:'column', alignItems:'center', gap:16,
          }}>
            <div style={{ fontSize:42, lineHeight:1 }}>🎯</div>
            <div style={{ textAlign:'center' }}>
              <div style={{ fontWeight:800, fontSize:16, color:'var(--text)', marginBottom:6 }}>Exit Coins Sniper?</div>
              <div style={{ fontSize:12, color:'var(--text2)', fontFamily:'var(--mono)', lineHeight:1.5, whiteSpace:'pre-line' }}>
                {exitHint || (scanProgress.pct >= 0 ? 'A scan is running.\nExiting will stop it.' : 'Are you sure you want to exit?')}
              </div>
            </div>
            <div style={{ display:'flex', gap:10, width:'100%' }}>
              <button onClick={() => { setShowExitWarning(false); setExitHint('') }} style={{
                flex:1, padding:'12px', borderRadius:10, cursor:'pointer',
                border:'1.5px solid var(--border2)', background:'var(--bg3)',
                color:'var(--text2)', fontSize:14, fontWeight:700, fontFamily:'var(--mono)',
              }}>Cancel</button>
              <button onClick={() => {
                // Native app shells can close themselves safely.
                try {
                  if (window.Capacitor?.Plugins?.App?.exitApp) {
                    window.Capacitor.Plugins.App.exitApp()
                    return
                  }
                } catch(_) {}
                try {
                  if (window.navigator?.app?.exitApp) {
                    window.navigator.app.exitApp()
                    return
                  }
                } catch(_) {}

                if (exitHint) { setShowExitWarning(false); setExitHint(''); return }
                // Browser navigation is controlled by the user, not a history trap.
                if (window.history.length > 1) {
                  leavingRef.current = true
                  setShowExitWarning(false)
                  window.history.back()
                  return
                }
                setExitHint('To leave Coin Sniper, close this tab using your browser controls. Chrome does not allow websites to close their own tabs.')
              }} style={{
                flex:1, padding:'12px', borderRadius:10, cursor:'pointer',
                border:'1.5px solid rgba(255,60,60,0.6)', background:'rgba(255,60,60,0.15)',
                color:'var(--red)', fontSize:14, fontWeight:800, fontFamily:'var(--mono)',
              }}>{exitHint ? 'OK' : 'Exit'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Top bar */}
      <header className="topbar-v2" style={{ borderBottom:'none', position:'relative' }}>
        {/* Progress bar — always acts as the bottom border of the top section */}
        <div style={{ position:'absolute', bottom:0, left:0, right:0, height:2, overflow:'hidden', zIndex:1 }}>
          <div style={{ position:'absolute', inset:0, background:'var(--border)' }}/>
          {scanProgress.pct >= 0 && (
            <div style={{
              position:'absolute', top:0, left:0, bottom:0,
              width:`${scanProgress.pct}%`,
              background: ORANGE,
              boxShadow:`0 0 8px ${ORANGE}cc`,
              transition:'width .2s linear',
            }}/>
          )}
        </div>

        {/* Logo → home */}
        <button onClick={() => setActiveTab('15m')} title="Home · 15m"
          style={{ display:'flex', alignItems:'center', gap:8, background:'none', border:'none',
            cursor:'pointer', padding:'3px 6px 3px 0', borderRadius:8, flexShrink:0 }}>
          <CoinSniperLogo size={32} />
          <div style={{ textAlign:'left' }}>
            <div style={{ fontWeight:800, fontSize:17, color: ORANGE, letterSpacing:'-.02em', lineHeight:1.1 }}>Coins Sniper</div>
            <div style={{ fontSize:8, fontFamily:'var(--mono)', color:'var(--text3)', letterSpacing:'.05em', lineHeight:1 }}>REAL-TIME SCANNER</div>
          </div>
        </button>

        {/* Right side actions */}
        <div style={{ display:'flex', alignItems:'center', gap:6, marginLeft:'auto' }}>
          {/* Pattern toggle */}
          <button onClick={togglePatterns} title="Patterns" style={{
            display:'flex', alignItems:'center', gap:5,
            padding:'5px 10px', borderRadius:8, cursor:'pointer',
            border: showPatterns ? `1.5px solid ${ORANGE_BORDER}` : '1.5px solid var(--border2)',
            background: showPatterns ? ORANGE_DIM : 'var(--bg2)',
            color: showPatterns ? ORANGE : 'var(--text3)',
            fontSize:11, fontFamily:'var(--mono)', fontWeight:700,
          }}>
            <span style={{ fontFamily:'Georgia,serif', fontSize:14, fontWeight:900, letterSpacing:'-1px' }}>P</span>
          </button>

          {/* Settings */}
          <button onClick={() => navigateTo('settings')} title="Settings" style={{
            width:34, height:34, borderRadius:8, cursor:'pointer', display:'flex',
            alignItems:'center', justifyContent:'center',
            border: activeTab==='settings' ? `1.5px solid ${ORANGE_BORDER}` : '1.5px solid var(--border2)',
            background: activeTab==='settings' ? ORANGE_DIM : 'var(--bg2)',
            color: activeTab==='settings' ? ORANGE : 'var(--text3)',
          }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              style={{ transition:'transform .3s', transform: activeTab==='settings'?'rotate(45deg)':'rotate(0deg)' }}>
              <circle cx="12" cy="12" r="3"/>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
            </svg>
          </button>

          {/* User / login */}
          {user
            ? <UserMenu user={user} onLogout={handleLogout} onGoToSettings={() => navigateTo('settings')} />
            : (
              <button onClick={() => setShowLoginModal(true)} disabled={!authReady} style={{
                padding:'5px 12px', borderRadius:8, cursor:'pointer',
                border:`1.5px solid ${ORANGE_BORDER}`, background: ORANGE_DIM,
                color: ORANGE, fontSize:11, fontFamily:'var(--mono)', fontWeight:700,
              }}>{authReady ? 'Sign In' : 'Checking…'}</button>
            )
          }
        </div>
      </header>

      {/* Main content */}
      <main className="content-scroll-v2">
        {/* Delta Scanner tabs — one per TF */}
        {CS_TABS.filter(t => !t.isSettings && !t.isBuilder).map(tab => (
          <div key={tab.id} className="dashboard-workspace" style={{ display: activeTab === tab.id ? 'block' : 'none', height: '100%' }}>
            <div className="dashboard-workspace-heading" aria-label="Scanner dashboard">
              <div className="dashboard-workspace-eyebrow"><span className="dashboard-live-dot" /> COINSNIPER · MARKET WORKSPACE</div>
              <div className="dashboard-workspace-title-row">
                <div><h1>Scanner Dashboard</h1><p>Monitor market setups and custom pattern signals in one workspace.</p></div>
                <span className="dashboard-timeframe-chip">{tab.label || tab.id} timeframe</span>
              </div>
            </div>
            <ErrorBoundary>
              <DeltaScannerTab
                timeframe={tab.id}
                settings={settings}
                update={update}
                saveNowWithPatch={saveNowWithPatch}
                user={user}
                isActive={activeTab === tab.id && authReady && (!user || cloudSynced)}
                scanReady={authReady && (!user || cloudSynced)}
                onAlertCount={handleAlertCount}
                onGoToPatterns={(tf) => {
                  if (tf) setCreatePatternRequest({ id: Date.now() + Math.random(), timeframe: tf })
                  setPrevTab(tab.id)
                  setActiveTab('builder')
                }}
                openChartRequest={openChartRequest}
                onOpenChartHandled={(reqId) => {
                  setOpenChartRequest(prev => (prev && prev.reqId === reqId ? null : prev))
                }}
                triggerAutoScan={activeTab === tab.id && authReady && (!user || cloudSynced)}
              />
            </ErrorBoundary>
          </div>
        ))}

        {activeTab === 'settings' && (
          <ErrorBoundary>
            <SettingsTab settings={settings} set={set} update={update} reset={reset}
              clearSortOverrides={clearSortOverrides}
              user={user} onUserChange={setUser} cloudSynced={cloudSynced}
              cloudSaving={cloudSaving} onSaveNow={saveNow} saveNowWithPatch={saveNowWithPatch}
              openCount={settingsOpenCount} />
          </ErrorBoundary>
        )}

        {activeTab === 'builder' && (
          <ErrorBoundary>
            <PatternBuilderTab
              settings={settings} update={update} saveNowWithPatch={saveNowWithPatch}
              createPatternRequest={createPatternRequest}
              onCreatePatternRequestHandled={() => setCreatePatternRequest(null)}
            />
          </ErrorBoundary>
        )}
      </main>

      {/* Bottom nav */}
      <nav className="bottom-nav-v2">
        {CS_TABS.map(tab => {
          const isActive = activeTab === tab.id
          const count = (!tab.isSettings && !tab.isBuilder) ? (alertCounts[tab.id] || 0) : 0
          return (
            <button
              key={tab.id}
              aria-label={tab.isClear || tab.isBuilder ? tab.label : undefined}
              title={tab.isClear || tab.isBuilder ? tab.label : undefined}
              className={`bottom-tab${tab.isSettings?' bottom-tab-settings':''}${tab.isBuilder&&isActive?' bottom-tab-builder-active':''}`}
              onClick={() => {
                if (tab.isClear) { clearAllResults(); return }
                if (!tab.isSettings && !tab.isBuilder) {
                  setUserTappedTabs(prev => new Set([...prev, tab.id]))
                }
                navigateTo(tab.id)
              }}
              style={{
                color: isActive ? tab.color : 'var(--text3)',
                background: isActive ? `${tab.color}10` : 'transparent',
                borderTop: isActive ? `2px solid ${tab.color}` : '2px solid transparent',
              }}>
              {tab.isClear ? (
                <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h18M9 6V3h6v3m4 0-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6m5 4v7m4-7v7"/>
                </svg>
              ) : tab.isSettings ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                  style={{ transition:'transform .3s', transform: isActive?'rotate(45deg)':'rotate(0deg)' }}>
                  <circle cx="12" cy="12" r="3"/>
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
              ) : tab.isBuilder ? (
                <svg className="pattern-builder-plus" aria-hidden="true" width="22" height="22"
                  viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
                  strokeLinecap="round">
                  <path d="M12 5v14M5 12h14"/>
                </svg>
              ) : (
                <span className="bottom-tab-label">{tab.label}</span>
              )}
              {count > 0 && (
                <span className="bottom-tab-badge" style={{ background: tab.color, color:'#000' }}>
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* Patterns bottom sheet */}
      <PatternsModal
        open={showPatterns}
        onClose={togglePatterns}
        settings={settings}
        update={update}
        onGoToBuilder={() => { setShowPatterns(false); navigateTo('builder') }}
      />
    </div>
  )
}
