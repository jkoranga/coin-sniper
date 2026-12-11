import test from 'node:test'
import assert from 'node:assert/strict'
import { compilePattern, validateConditionConfig } from '../src/utils/patternEngine.js'
import { attachIndicators } from "../src/utils/deltaScanner.js"

const candles = () => Array.from({length:35},(_,i) => ({
  time:i*900000,open:100,close:100,high:105,low:95,
  rsi:50,ema20:100,volume:1000,adx:20,diPlus:20,diMinus:20,
}))
const rule=(overrides={})=>({
  id:'percent-change-test',enabled:true,lhsField:'rsi',rhsField:'rsi',
  op:'>',rhsMode:'pctdiff',rhsNum:15,histCompare:true,
  histCurrentFrom:0,histCurrentTo:1,
  histPreviousFrom:3,histPreviousTo:10,
  histPreviousMode:'max',histCurrentMatch:'any',
  ...overrides,
})
const passes=(c,values)=>Boolean(compilePattern({side:'bull',enabled:true,tfs:['15m'],conditions:[c]})(values))
test('RSI from historical maximum: 60 against 50 is +20%, passes >15%',()=>{
  const data=candles();data.at(-1).rsi=60
  assert.equal(validateConditionConfig(rule()).valid,true)
  assert.equal(passes(rule(),data),true)
  assert.equal(passes(rule({rhsNum:25}),data),false)
})
test('RSI decline from historical max: 40 against 50 is -20%, passes below -15%',()=>{
  const data=candles();data.at(-1).rsi=40;data.at(-2).rsi=40
  assert.equal(passes(rule({op:'<',rhsNum:-15}),data),true)
  assert.equal(passes(rule({op:'>',rhsNum:0}),data),false)
})
test('ALL recent candles requires both 0 and -1 to clear threshold',()=>{
  const data=candles();data.at(-1).rsi=60;data.at(-2).rsi=51
  assert.equal(passes(rule({histCurrentMatch:'any'}),data),true)
  assert.equal(passes(rule({histCurrentMatch:'all'}),data),false)
})
test('EVERY older candle comparison checks ALL older reference values',()=>{
  const data=candles();data.at(-1).rsi=60;data.at(-2).rsi=60
  data.at(-4).rsi=80
  assert.equal(passes(rule({histPreviousMode:'every'}),data),false)
  assert.equal(passes(rule({histPreviousMode:'min'}),data),true)
})
test('numeric indicators RSI, EMA, price and volume use exactly the same change formula',()=>{
  for (const [lhsField,rhsField,from,to] of [
    ['rsi','rsi',50,60],['ema20','ema20',100,120],
    ['close','close',100,120],['volume','volume',1000,1200],
    ['adx','adx',20,24],['diPlus','diPlus',20,24],
  ]){
    const data=candles()
    for(let i=0;i<10;i++)data[data.length-1-3-i][rhsField]=from
    data.at(-1)[lhsField]=to
    assert.equal(passes(rule({lhsField,rhsField}),data),true,lhsField)
    assert.equal(passes(rule({lhsField,rhsField,rhsNum:25}),data),false,lhsField)
  }
})
test('zero historical reference must not produce divide-by-zero signals',()=>{
  const data=candles()
  for(let i=0;i<10;i++)data[data.length-1-3-i].volume=0
  data.at(-1).volume=500
  assert.equal(passes(rule({lhsField:'volume',rhsField:'volume'}),data),false)
})
test('no direction means no signal even when recent indicator changes',()=>{
  const data=candles();data.at(-1).rsi=80
  assert.equal(validateConditionConfig(rule({op:''})).valid,false)
  assert.equal(passes(rule({op:''}),data),false)
})

test('historical ranges evaluate the candle at offset -50', () => {
  const data = Array.from({ length: 51 }, () => ({ ...candles()[0] }))
  data.at(-1).rsi = 60
  const condition = rule({ histPreviousFrom: 49, histPreviousTo: 50 })
  assert.equal(validateConditionConfig(condition).valid, true)
  assert.equal(passes(condition, data), true)
  data[0].rsi = 70
  assert.equal(passes(condition, data), false)
  assert.equal(validateConditionConfig(rule({ histPreviousTo: 51 })).valid, false)
})

test('EMA slope skip excludes recent candles in all three range modes', () => {
  const data = candles()
  data.at(-1).ema20 = 120
  const condition = rule({
    lhsField: 'ema20', rhsField: 'ema20', rhsMode: 'slope',
    slopeLen: 5, slopeSkip: 2, slopeNum: 10,
    histCurrentFrom: 0, histCurrentTo: 0, rangeFrom: 0, rangeTo: 0,
  })
  for (const mode of [
    { histCompare: true },
    { histCompare: false, rangeCheck: true },
    { histCompare: false, rangeCheck: false },
  ]) {
    assert.equal(passes({ ...condition, ...mode }, data), false)
    assert.equal(passes({ ...condition, ...mode, slopeSkip: 0 }, data), true)
  }
})

test('EMA20 uses the SMA seed and the candle close with alpha 2/21', () => {
  const data = candles().slice(0, 22)
  data[20].close = 121
  data[21].close = 81
  attachIndicators(data)
  assert.equal(data[18].ema20, null)
  assert.equal(data[19].ema20, 100)
  assert.ok(Math.abs(data[20].ema20 - 102) < 1e-10)
  assert.ok(Math.abs(data[21].ema20 - 100) < 1e-10)
})

test('marked trigger requires every enabled setup condition before the trigger', () => {
  const data = candles()
  const setup = { id: 'setup', enabled: true, lhsField: 'close', rhsMode: 'number', op: '>', rhsNum: 99, joinNext: 'OR' }
  const trigger = { ...setup, id: 'trigger', signalTrigger: true, rhsNum: 105 }
  const inspect = conditions => compilePattern({ side: 'bull', enabled: true, tfs: ['15m'], conditions })(data)
  assert.equal(inspect([setup, trigger]), null)
  assert.ok(inspect([setup, { ...trigger, signalTrigger: false }]))
  data.at(-1).close = 110
  assert.ok(inspect([setup, trigger]))
  assert.equal(inspect([{ ...setup, rhsNum: 120 }, trigger]), null)
  assert.equal(inspect([setup, { ...trigger, enabled: false }]), null)
})
