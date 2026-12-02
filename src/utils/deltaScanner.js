import { attachRSI, updateRSI } from './rsi.js'

export const bybitCandle = Symbol('Bybit REST candle')
const dmiState = Symbol('Wilder DMI state')
const emaPeriods = [5,9,10,15,16,20,25,27,30,40,45,50,60,75,80,100,120,135,150,200,300,600]
// ─── Coins Sniper — Delta India Perpetuals via Bybit feed ─────────────────────
// Delta India's API blocks ALL external IPs (Cloudflare WAF allowlist).
// Bybit carries the same USDT perpetuals at near-identical prices.
// Their API is fully open CORS — works from browser AND Vercel with no auth.

const BYBIT  = 'https://api.bybit.com'
const BINANCE_FUTURES = 'https://fapi.binance.com' // production futures fallback (not testnet)

const INTERVAL_MAP = {
  '1m':'1','3m':'3','5m':'5','15m':'15','30m':'30',
  '1h':'60','4h':'240','1d':'D','Day':'D',
}

// ── Fetch all active USDT perpetuals ─────────────────────────────────────────
let symbolCache = null
let symbolCacheExpiresAt = 0
let symbolRequest = null
export async function fetchDeltaSymbols() {
  if (symbolCache && Date.now() < symbolCacheExpiresAt) return symbolCache
  if (symbolRequest) return symbolRequest
  symbolRequest = loadDeltaSymbols()
  try { return await symbolRequest } finally { symbolRequest = null }
}

async function loadDeltaSymbols() {
  // Bybit /v5/market/tickers has live price + volume (turnover24h) for all linear perps
  const URLS = [
    `${BYBIT}/v5/market/tickers?category=linear`,
    `${BINANCE_FUTURES}/fapi/v1/ticker/24hr`,
    `/api/delta-symbols`,
  ]

  for (const url of URLS) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
      if (!res.ok) continue
      const data = await res.json()

      // Bybit tickers shape: { retCode:0, result:{ list:[{ symbol, lastPrice, turnover24h, volume24h, ... }] } }
      if (data.retCode === 0 && Array.isArray(data.result?.list)) {
        const products = data.result.list
          .filter(p =>
            p.symbol?.endsWith('USDT') &&
            !p.symbol?.includes('-') // exclude options
          )
          .map(p => ({
            symbol:    p.symbol,
            name:      p.symbol.replace('USDT', ''),
            markPrice: parseFloat(p.lastPrice    || p.markPrice || 0),
            dailyChangePct: parseFloat(p.price24hPcnt || 0) * 100,
            volume:    parseFloat(p.turnover24h  || 0), // 24h volume in USDT — what filters use
          }))
          .filter(p => p.volume > 0)
          .sort((a, b) => b.volume - a.volume)
        if (products.length > 0) {
          console.log(`[Sniper] Bybit tickers: ${products.length} symbols`)
          const result = { symbols: products, fallback: false, error: null }
          symbolCache = result
          symbolCacheExpiresAt = Date.now() + 60_000
          return result
        }
      }

      // Binance USDT-margined futures fallback: same contract class as Bybit linear.
      if (Array.isArray(data) && data.some(p=>p.symbol && p.quoteVolume != null)) {
        const products=data.filter(p=>p.symbol?.endsWith('USDT') && Number(p.quoteVolume)>0)
          .map(p=>({symbol:p.symbol,name:p.symbol.replace('USDT',''),
            markPrice:Number(p.lastPrice)||0,dailyChangePct:Number(p.priceChangePercent)||0,
            volume:Number(p.quoteVolume)||0}))
          .sort((a,b)=>b.volume-a.volume)
        if (products.length) {
          const result={symbols:products,fallback:false,error:null,source:'binance-futures'}
          symbolCache=result;symbolCacheExpiresAt=Date.now()+60_000
          return result
        }
      }

      // Proxy/fallback shape: { products:[...] }
      if (Array.isArray(data.products) && data.products.length > 0) {
        const result = { symbols: data.products, fallback: Boolean(data.fallback), error: null }
        symbolCache = result
        symbolCacheExpiresAt = Date.now() + 30_000
        return result
      }
    } catch (e) {
      console.warn('[Sniper] Symbol fetch failed:', url, e.message)
    }
  }

  return { symbols: DELTA_FALLBACK_SYMBOLS, fallback: true, error: 'All sources failed' }
}

// ── Fetch OHLCV candles ───────────────────────────────────────────────────────
export async function fetchDeltaCandles(symbol, interval = '15m', limit = 60, ticker = null) {
  const iv = INTERVAL_MAP[interval] || '15'
  const requestLimit = Math.min(1000, Math.max(3, limit + 5))
  let lastError = null

  // Bybit kline endpoint — open CORS, no auth, rate-limit generous
  const URLS = [
    `${BYBIT}/v5/market/kline?category=linear&symbol=${symbol}&interval=${iv}&limit=${requestLimit}`,
    `${BINANCE_FUTURES}/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval === '1d' || interval === 'Day' ? '1d' : interval}&limit=${requestLimit}`,
    `/api/delta-candles?symbol=${symbol}&resolution=${iv}&limit=${limit}`,
  ]

  const retryUrls = new Set()
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt && !retryUrls.size) break
    if (attempt) await new Promise(resolve => setTimeout(resolve, 600 + Math.random() * 900))
    for (const url of attempt ? [...retryUrls] : URLS) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(attempt ? 6500 : 4500) })
      if (!res.ok) { if (res.status >= 500 || res.status === 429 || res.status === 408) retryUrls.add(url); lastError = new Error(`Candle HTTP ${res.status}`); continue }
      const data = await res.json()
      if (data.retCode === 10006) { retryUrls.add(url); lastError = new Error('Bybit rate limit'); continue }

      // Bybit shape: { retCode:0, result:{ list:[ [time,open,high,low,close,vol,turnover], ... ] } }
      if (data.retCode === 0 && Array.isArray(data.result?.list) && data.result.list.length >= 3) {
        const raw = data.result.list
          .map(c => ({
            time:   parseInt(c[0]),      // ms already
            open:   parseFloat(c[1]),
            high:   parseFloat(c[2]),
            low:    parseFloat(c[3]),
            close:  parseFloat(c[4]),
            volume: parseFloat(c[5]),
          }))
          .filter(validCandle)
          .sort((a, b) => a.time - b.time) // Bybit returns newest first
          
        const clean = uniqueCandles(raw)
        if (clean.length >= 3) {
          clean[clean.length - 1][bybitCandle] = true
          return attachIndicators(clean, ticker).slice(-limit)
        }
      }

      // Binance Futures kline fallback; never request stock/commodity endpoints for crypto.
      if (Array.isArray(data) && Array.isArray(data[0]) && data.length>=3) {
        const raw=data.map(row=>({time:Number(row[0]),open:Number(row[1]),high:Number(row[2]),
          low:Number(row[3]),close:Number(row[4]),volume:Number(row[5])}))
          .filter(validCandle)
          .sort((a,b)=>a.time-b.time)
        const clean = uniqueCandles(raw)
        if(clean.length>=3)return attachIndicators(clean,ticker).slice(-limit)
      }

      // Proxy/Delta shape: { result:[ {time,open,high,low,close,volume} ] }
      if (Array.isArray(data.result) && data.result.length >= 3) {
        const raw = data.result
          .map(c => ({
            time:   Number(c.time ?? c.t) * (Number(c.time ?? c.t) > 1e10 ? 1 : 1000),
            open:   parseFloat(c.open  || c.o),
            high:   parseFloat(c.high  || c.h),
            low:    parseFloat(c.low   || c.l),
            close:  parseFloat(c.close || c.c),
            volume: parseFloat(c.volume|| c.v || 0),
          }))
          .filter(validCandle)
          .sort((a, b) => a.time - b.time)
          
        const clean = uniqueCandles(raw)
        if (clean.length >= 3) return attachIndicators(clean, ticker).slice(-limit)
      }
    } catch (e) {
      retryUrls.add(url)
      lastError = e
      console.warn(`[Sniper] Candle fetch failed for ${symbol}:`, e.message)
    }
  }

  }
  if (lastError) throw lastError
  return null
}

function validCandle(c) {
  return [c.time,c.open,c.high,c.low,c.close,c.volume].every(Number.isFinite) && c.time > 0 && c.low > 0 && c.volume >= 0 && c.high >= Math.max(c.open,c.close,c.low) && c.low <= Math.min(c.open,c.close)
}
function uniqueCandles(rows) { return [...new Map(rows.map(c=>[c.time,c])).values()] }

// ─── Indicators ───────────────────────────────────────────────────────────────
export function attachIndicators(candles, ticker = null) {
  for (const p of emaPeriods) attachEMAn(candles, p, `ema${p}`)
  attachRSI(candles, 14)
  attachDMI(candles, 14)
  const change24h = Number(ticker?.dailyChangePct ?? ticker?.priceChangePercent)
  if (Number.isFinite(change24h)) for (const candle of candles) candle.change24h = change24h
  return candles
}

// Reuse the closed candle's indicator state, including history outside the cache slice.
export function updateLiveIndicators(candle, previous) {
  if (!previous) return false
  if (candle.rsi != null && !updateRSI(candle, previous)) return false

  for (const period of emaPeriods) {
    const key = `ema${period}`
    if (candle[key] == null) continue
    if (previous[key] == null) return false // The changed candle is the EMA seed.
    const weight = 2 / (period + 1)
    candle[key] = candle.close * weight + previous[key] * (1 - weight)
  }

  if (candle.diPlus != null) {
    const state = previous[dmiState]
    if (!state || (candle.adx != null && previous.adx == null)) return false
    const { period } = state
    const { plus, minus, tr } = directionalMovement(candle, previous)
    const smPlus = state.plus - state.plus / period + plus
    const smMinus = state.minus - state.minus / period + minus
    const smTr = state.tr - state.tr / period + tr
    candle.diPlus = smTr > 0 ? smPlus / smTr * 100 : 0
    candle.diMinus = smTr > 0 ? smMinus / smTr * 100 : 0
    if (previous.adx != null) {
      candle.adx = (previous.adx * (period - 1) + directionalIndex(candle)) / period
    }
    candle[dmiState] = { plus: smPlus, minus: smMinus, tr: smTr, period }
  }
  return true
}

function directionalMovement(candle, previous) {
  const up = candle.high - previous.high
  const down = previous.low - candle.low
  return {
    plus: up > down && up > 0 ? up : 0,
    minus: down > up && down > 0 ? down : 0,
    tr: Math.max(candle.high - candle.low, Math.abs(candle.high - previous.close), Math.abs(candle.low - previous.close)),
  }
}

function directionalIndex(candle) {
  const sum = candle.diPlus + candle.diMinus
  return sum > 0 ? Math.abs(candle.diPlus - candle.diMinus) / sum * 100 : 0
}

function attachEMAn(candles, period, key) {
  if (!candles || candles.length < period) return
  const k = 2 / (period + 1)
  let seed = 0
  for (let i = 0; i < period; i++) seed += candles[i].close
  let ema = seed / period
  for (let i = 0; i < period - 1; i++) candles[i][key] = null
  candles[period - 1][key] = ema
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k)
    candles[i][key] = ema
  }
}



function attachDMI(candles, period = 14) {
  // Proper Wilder smoothing — matches scanner.js and TradingView
  if (!candles || candles.length < period + 1) return
  const dmPlus  = new Array(candles.length).fill(0)
  const dmMinus = new Array(candles.length).fill(0)
  const trArr   = new Array(candles.length).fill(0)
  for (let i = 1; i < candles.length; i++) {
    const { plus, minus, tr } = directionalMovement(candles[i], candles[i - 1])
    dmPlus[i] = plus
    dmMinus[i] = minus
    trArr[i] = tr
  }
  let smDmPlus  = dmPlus.slice(1, period + 1).reduce((s, v) => s + v, 0)
  let smDmMinus = dmMinus.slice(1, period + 1).reduce((s, v) => s + v, 0)
  let smTr      = trArr.slice(1, period + 1).reduce((s, v) => s + v, 0)
  for (let i = 0; i <= period; i++) {
    candles[i].diPlus = null; candles[i].diMinus = null; candles[i].adx = null
  }
  candles[period].diPlus  = smTr > 0 ? (smDmPlus  / smTr) * 100 : 0
  candles[period].diMinus = smTr > 0 ? (smDmMinus / smTr) * 100 : 0
  candles[period][dmiState] = { plus: smDmPlus, minus: smDmMinus, tr: smTr, period }
  for (let i = period + 1; i < candles.length; i++) {
    smDmPlus  = smDmPlus  - smDmPlus  / period + dmPlus[i]
    smDmMinus = smDmMinus - smDmMinus / period + dmMinus[i]
    smTr      = smTr      - smTr      / period + trArr[i]
    candles[i].diPlus  = smTr > 0 ? (smDmPlus  / smTr) * 100 : 0
    candles[i].diMinus = smTr > 0 ? (smDmMinus / smTr) * 100 : 0
    candles[i][dmiState] = { plus: smDmPlus, minus: smDmMinus, tr: smTr, period }
  }
  const dxArr = new Array(candles.length).fill(null)
  for (let i = period; i < candles.length; i++) {
    dxArr[i] = directionalIndex(candles[i])
  }
  const adxStart = period * 2
  if (candles.length < adxStart) return
  let adx = 0
  for (let i = period; i < adxStart; i++) adx += dxArr[i]
  adx /= period
  candles[adxStart - 1].adx = adx
  for (let i = adxStart; i < candles.length; i++) {
    adx = (adx * (period - 1) + dxArr[i]) / period
    candles[i].adx = adx
  }
}

// ─── Fallback 65 Delta India perpetuals ──────────────────────────────────────
export const DELTA_FALLBACK_SYMBOLS = [
  'BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT',
  'ADAUSDT','DOGEUSDT','AVAXUSDT','MATICUSDT','DOTUSDT',
  'LINKUSDT','LTCUSDT','NEARUSDT','APTUSDT','ARBUSDT',
  'OPUSDT','INJUSDT','SUIUSDT','SHIBUSDT','TRXUSDT',
  'FETUSDT','WIFUSDT','PEPEUSDT','TIAUSDT','JUPUSDT',
  'ORDIUSDT','BOMEUSDT','MEMEUSDT','NOTUSDT','EIGENUSDT',
  'AAVEUSDT','LDOUSDT','STXUSDT','GRTUSDT','IMXUSDT',
  'ENAUSDT','PYTHUSDT','SEIUSDT','HBARUSDT','ALGOUSDT',
  'XLMUSDT','VETUSDT','FILUSDT','ICPUSDT','AXSUSDT',
  'SANDUSDT','MANAUSDT','KAVAUSDT','ATOMUSDT','UNIUSDT',
  'RENDERUSDT','WLDUSDT','ONDOUSDT','TONUSDT','ALTUSDT',
  'BLURUSDT','DYMUSDT','MANTAUSDT','RONINUSDT','SAFEUSDT',
  'TURBOUSDT','ACEUSDT','PORTALUSDT','PIXELUSDT','NFPUSDT',
].map(s => ({ symbol:s, name:s.replace('USDT',''), markPrice:0, volume:0 }))
