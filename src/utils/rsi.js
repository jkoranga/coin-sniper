const rsiState = Symbol('Wilder RSI state')

function writeRSI(candle, avgGain, avgLoss, period) {
  const value = avgLoss === 0
    ? (avgGain === 0 ? 50 : 100)
    : 100 - 100 / (1 + avgGain / avgLoss)
  candle.rsi = value
  candle.rsi14 = value
  candle[rsiState] = { avgGain, avgLoss, period }
}

function advanceRSI(candle, previous, state) {
  const { avgGain, avgLoss, period } = state
  const change = candle.close - previous.close
  writeRSI(
    candle,
    (avgGain * (period - 1) + Math.max(change, 0)) / period,
    (avgLoss * (period - 1) + Math.max(-change, 0)) / period,
    period,
  )
}

export function attachRSI(candles, period = 14) {
  let gains = 0
  let losses = 0
  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i]
    if (i <= period) {
      if (i > 0) {
        const change = candle.close - candles[i - 1].close
        gains += Math.max(change, 0)
        losses += Math.max(-change, 0)
      }
      if (i === period) writeRSI(candle, gains / period, losses / period, period)
      else {
        candle.rsi = null
        candle.rsi14 = null
        delete candle[rsiState]
      }
    } else {
      advanceRSI(candle, candles[i - 1], candles[i - 1][rsiState])
    }
  }
}

export function updateRSI(candle, previous) {
  const state = previous?.[rsiState]
  if (!state) return false
  advanceRSI(candle, previous, state)
  return true
}
