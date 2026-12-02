import assert from 'node:assert/strict'
import test from 'node:test'
import { attachIndicators, updateLiveIndicators } from '../src/utils/deltaScanner.js'

function buildCandles() {
  return Array.from({ length: 650 }, (_, index) => {
    const close = 100 + index / 20 + Math.sin(index / 4) * 6
    return { open: close - 0.5, close, high: close + 1, low: close - 1, volume: 1 }
  })
}

test('live indicators match full recalculation using only the preceding cached candle', () => {
  const prices = buildCandles()
  const cached = attachIndicators(prices.map(candle => ({ ...candle })))
  const latest = cached.at(-1)
  const previous = cached.at(-2)

  for (const tick of [
    { high: latest.high + 9, close: latest.close + 5 },
    { low: latest.low - 12 },
  ]) {
    const updated = { ...latest, ...tick }
    const full = attachIndicators(prices.map((candle, index) =>
      index === prices.length - 1 ? { ...candle, ...tick } : { ...candle },
    )).at(-1)
    assert.equal(updateLiveIndicators(updated, previous), true)

    const emaFields = Object.keys(full).filter(key => /^ema\d+$/.test(key))
    for (const key of [...emaFields, 'rsi', 'rsi14', 'diPlus', 'diMinus', 'adx']) {
      assert.equal(updated[key], full[key], key)
    }
  }
})

test('live updates at an indicator seed require a full candle history refresh', () => {
  const cached = attachIndicators(buildCandles().slice(0, 40))
  const latest = cached.at(-1)
  const updated = { ...latest, close: latest.close + 0.25 }
  assert.equal(updateLiveIndicators(updated, cached.at(-2)), false)
})
