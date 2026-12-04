import assert from 'node:assert/strict'
import test from 'node:test'
import { ScannerAlertState } from '../workers/coin-sniper-scanner.js'

const pattern = {
  id: 'pattern-1',
  enabled: true,
  tfs: ['15m'],
  side: 'bull',
  conditions: [{ enabled: true }],
}
const config = {
  uid: 'user',
  enabled: true,
  telegram: {},
  pushToken: {},
  timeframes: ['15m'],
  patterns: [pattern],
}
const disabled = { ...config, patterns: [], timeframes: [], patternsUpdatedAt: 20 }
const alert = { scannerId: pattern.id, timeframe: '15m', side: 'bull' }

function createState() {
  const kv = new Map([['cfg:user', config]])
  const stored = new Map()
  const ctx = {
    storage: {
      get: async key => stored.get(key),
      put: async (key, value) => stored.set(key, value),
      sql: { exec() {} },
    },
  }
  const env = { SCANNER_KV: { get: async key => kv.get(key) } }
  return { state: new ScannerAlertState(ctx, env), kv, stored }
}

function request(state, path, body) {
  return state.fetch(new Request('https://state.test/' + path, {
    method: 'POST',
    body: JSON.stringify(body),
  }))
}

test('a confirmed disable blocks both channels even while KV holds the old config', async () => {
  const { state, kv } = createState()
  assert.equal((await request(state, 'save', disabled)).ok, true)
  assert.equal(kv.get('cfg:user').enabled, true)
  for (const channel of ['telegram', 'push']) {
    const result = await request(state, 'deliver', { uid: 'user', alert, channel })
    assert.equal(await result.json(), false)
  }
})

test('older settings cannot re-enable a pattern and a later re-enable rejects old alerts', async () => {
  const { state } = createState()
  await state.save(disabled)
  const stale = await state.save({ ...config, patternsUpdatedAt: 10 })
  assert.equal(stale.enabled, false)
  const current = await state.save({ ...config, patternsUpdatedAt: 30 })
  assert.equal(current.enabled, true)
  assert.equal(await state.deliver({ uid: 'user', alert, channel: 'telegram' }), false)
})

test('a disable waits for a dispatch already in progress and precedes the next dispatch', async () => {
  const { state } = createState()
  let finish
  const hold = new Promise(resolve => { finish = resolve })
  const deliver = state.deliver.bind(state)
  state.deliver = async payload => payload.channel === 'telegram' ? hold : deliver(payload)

  const sending = request(state, 'deliver', { uid: 'user', alert, channel: 'telegram' })
  await new Promise(resolve => setImmediate(resolve))
  const saving = request(state, 'save', disabled)
  await new Promise(resolve => setImmediate(resolve))
  const next = request(state, 'deliver', { uid: 'user', alert, channel: 'push' })

  assert.equal((await state.getConfig('user')).enabled, true)
  finish(true)
  assert.equal(await (await sending).json(), true)
  assert.equal((await saving).ok, true)
  assert.equal(await (await next).json(), false)
})
