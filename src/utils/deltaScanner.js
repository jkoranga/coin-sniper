// ─── Coins Sniper — Delta India Perpetuals via Bybit feed ─────────────────────
// Delta India's API blocks ALL external IPs (Cloudflare WAF allowlist).
// Bybit carries the same USDT perpetuals at near-identical prices.
// Their API is fully open CORS — works from browser AND Vercel with no auth.

const BYBIT  = 'https://api.bybit.com'
const BINANCE_FUTURES = 'https://fapi.binance.com' // production futures fallback (not testnet)

const INTERVAL_MAP = {
  '1m':'1','3m':'3','5m':'5','15m':'15','30m':'30',
  '1h':'60','4h':'240','1d':'D','1w':'W','Day':'D',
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
  // Direct public market APIs (0 Vercel / serverless dependency).
  // Android native MarketApiBridge intercepts /api/delta-symbols locally when needed.
  const URLS = [
    `${BYBIT}/v5/market/tickers?category=linear`,
    `${BINANCE_FUTURES}/fapi/v1/ticker/24hr`,
    `https://api.india.delta.exchange/v2/tickers?contract_types=perpetual_futures`,
    `https://api.india.delta.exchange/v2/products?contract_types=perpetual_futures&states=live&page_size=500`,
  ]

  for (const url of URLS) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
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

  // Direct public kline endpoints — zero Vercel/serverless dependency
  const nowSec = Math.floor(Date.now() / 1000)
  const stepSec = ({ '1m':60,'3m':180,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400,'Day':86400,'1w':604800 })[interval] || 900
  const startSec = nowSec - (requestLimit + 2) * stepSec
  const URLS = [
    `${BYBIT}/v5/market/kline?category=linear&symbol=${symbol}&interval=${iv}&limit=${requestLimit}`,
    `${BINANCE_FUTURES}/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval === '1d' || interval === 'Day' ? '1d' : interval}&limit=${requestLimit}`,
    `https://api.india.delta.exchange/v2/history/candles?symbol=${encodeURIComponent(symbol)}&resolution=${encodeURIComponent(iv === 'D' ? '1d' : iv === 'W' ? '1w' : interval)}&start=${startSec}&end=${nowSec}`,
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
        if (clean.length >= 3) return attachIndicators(clean, ticker).slice(-limit)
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
  const periods = [5,9,10,15,16,17,20,25,27,30,40,45,50,60,75,80,100,120,135,150,200,300,600]
  for (const p of periods) attachEMAn(candles, p, `ema${p}`)
  attachRSI(candles, 14)
  attachDMI(candles, 14)
  const change24h = Number(ticker?.dailyChangePct ?? ticker?.priceChangePercent)
  if (Number.isFinite(change24h)) for (const candle of candles) candle.change24h = change24h
  return candles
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

function attachRSI(candles, period = 14) {
  // Proper Wilder smoothing — matches scanner.js and TradingView
  if (!candles || candles.length < period + 1) return
  let gains = 0, losses = 0
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close
    if (diff >= 0) gains += diff; else losses -= diff
  }
  let avgGain = gains / period
  let avgLoss = losses / period
  for (let i = 0; i < candles.length; i++) {
    if (i < period) { candles[i].rsi = null; candles[i].rsi14 = null; continue }
    if (i === period) {
      const v = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss)
      candles[i].rsi = v; candles[i].rsi14 = v
    } else {
      const diff = candles[i].close - candles[i - 1].close
      avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period
      avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period
      const v = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss)
      candles[i].rsi = v; candles[i].rsi14 = v
    }
  }
}

function attachDMI(candles, period = 14) {
  // Proper Wilder smoothing — matches scanner.js and TradingView
  if (!candles || candles.length < period + 1) return
  const dmPlus  = new Array(candles.length).fill(0)
  const dmMinus = new Array(candles.length).fill(0)
  const trArr   = new Array(candles.length).fill(0)
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1]
    const up = c.high - p.high, dn = p.low - c.low
    dmPlus[i]  = (up > dn && up > 0) ? up : 0
    dmMinus[i] = (dn > up && dn > 0) ? dn : 0
    trArr[i]   = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))
  }
  let smDmPlus  = dmPlus.slice(1, period + 1).reduce((s, v) => s + v, 0)
  let smDmMinus = dmMinus.slice(1, period + 1).reduce((s, v) => s + v, 0)
  let smTr      = trArr.slice(1, period + 1).reduce((s, v) => s + v, 0)
  for (let i = 0; i <= period; i++) {
    candles[i].diPlus = null; candles[i].diMinus = null; candles[i].adx = null
  }
  const diPlusArr  = new Array(candles.length).fill(null)
  const diMinusArr = new Array(candles.length).fill(null)
  candles[period].diPlus  = smTr > 0 ? (smDmPlus  / smTr) * 100 : 0
  candles[period].diMinus = smTr > 0 ? (smDmMinus / smTr) * 100 : 0
  diPlusArr[period]  = candles[period].diPlus
  diMinusArr[period] = candles[period].diMinus
  for (let i = period + 1; i < candles.length; i++) {
    smDmPlus  = smDmPlus  - smDmPlus  / period + dmPlus[i]
    smDmMinus = smDmMinus - smDmMinus / period + dmMinus[i]
    smTr      = smTr      - smTr      / period + trArr[i]
    candles[i].diPlus  = smTr > 0 ? (smDmPlus  / smTr) * 100 : 0
    candles[i].diMinus = smTr > 0 ? (smDmMinus / smTr) * 100 : 0
    diPlusArr[i]  = candles[i].diPlus
    diMinusArr[i] = candles[i].diMinus
  }
  const dxArr = new Array(candles.length).fill(null)
  for (let i = period; i < candles.length; i++) {
    const sum = diPlusArr[i] + diMinusArr[i]
    dxArr[i] = sum > 0 ? Math.abs(diPlusArr[i] - diMinusArr[i]) / sum * 100 : 0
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
