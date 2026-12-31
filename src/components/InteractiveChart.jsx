import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { attachIndicators, fetchDeltaCandles } from '../utils/deltaScanner.js'
import { fetchCandles, intervalToMs } from '../utils/scanner.js'

const intervals = {'1m':'1','3m':'3','5m':'5','15m':'15','30m':'30','1h':'60','4h':'240','1d':'D','1w':'W'}
const row = {display:'flex',gap:6,overflowX:'auto',flexShrink:0,alignItems:'center',whiteSpace:'nowrap',padding:'4px 0'}
const clamp = (v,min,max) => Math.max(min,Math.min(max,v))
const chartDate = new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',timeZone:'UTC'})
const chartTime = new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'UTC'})
const rangeDaysFormat = new Intl.NumberFormat('en-GB',{maximumFractionDigits:4})
const price = n => Number.isFinite(n) ? Number(n.toPrecision(6)).toString() : '—'

// Cache the previous closed bar's Wilder averages so an intrabar trade never
// compounds EMA or RSI against an earlier tick from the same candle.
function updateChartIndicators(bars, index) {
  const bar=bars[index], prev=bars[index-1]
  if(!prev)return
  const diff=bar.close-prev.close
  const gain=Math.max(0,diff), loss=Math.max(0,-diff)
  if(index<=14){
    bar.avgGain=((prev.avgGain||0)*(index-1)+gain)/index
    bar.avgLoss=((prev.avgLoss||0)*(index-1)+loss)/index
  } else {
    bar.avgGain=(prev.avgGain*13+gain)/14
    bar.avgLoss=(prev.avgLoss*13+loss)/14
  }
  if(index>=14)bar.rsi14=bar.avgLoss===0?(bar.avgGain===0?50:100):100-100/(1+bar.avgGain/bar.avgLoss)
  for(const key of Object.keys(prev)){
    if(!/^ema\d+$/.test(key)||!Number.isFinite(prev[key]))continue
    const alpha=2/(Number(key.slice(3))+1)
    bar[key]=prev[key]+alpha*(bar.close-prev[key])
  }
}

const defaultPeriods = [9,20,40,50,100,200]
const timeframePeriods = {
  '1m':[75,150,50,300], '3m':[25,50,100,200,16],
  '5m':[10,15,30,60,120,240], '15m':[5,10,20,40,80,160],
  '1h':[5,10,20,40,120,240], '4h':[5,10,30,60,180,360], '1d':[10,20,40,80,160], '1w':[5,10,20,40]
}
const timeframeColors = {
  '1m': {50:'#7dd3fc',300:'#6d28d9'},
  '3m': {25:'#ffb454',50:'#4dabf7',100:'#b388ff',200:'#9ca3af'},
  '5m': {10:'#7dd3fc',15:'#ff5252',30:'#4dabf7',60:'#f783ac',120:'#9ca3af',240:'#f783ac'},
  '15m': {5:'#ff5252',10:'#4dabf7',20:'#f783ac',40:'#9ca3af',80:'#fbcfe8',160:'#6b7280'},
  '1h': {5:'#f783ac',10:'#9ca3af',20:'#f783ac',40:'#9ca3af',120:'#ff5252',240:'#f783ac'},
  '4h': {5:'#f783ac',10:'#9ca3af',30:'#ff5252',60:'#4dabf7',180:'#f783ac',360:'#9ca3af'},
  '1w': {5:'#f783ac',10:'#9ca3af',20:'#f783ac',40:'#9ca3af'}
}

const boldEmaPeriods = {'15m':[80,160], '1h':[20,40,120], '4h':[30,60,180], '1w':[20,40]}

function chartPreset(tf){
  const periods=timeframePeriods[tf] || defaultPeriods
  const extras=defaultPeriods.filter(period=>!periods.includes(period))
  return [...periods,...extras].slice(0,6).map((period,i)=>({
    key:tf+'-ma'+i, period, type:'EMA', optional:i>=periods.length,
    color:timeframeColors[tf]?.[period] ?? ['#4dabf7','#b388ff','#aab2bd','#ffb454','#36d6b5','#f783ac'][i]
  }))
}

function chartAverages(history, settings) {
  const result=history.map(bar=>({...bar}))
  for(const {key,type,period} of settings){
    let sum=0, average=null
    for(let i=0;i<result.length;i++){
      const bar=result[i]
      sum+=bar.close
      if(i>=period)sum-=result[i-period].close
      if(type==='EMA' && Number.isFinite(bar['ema'+period]))average=bar['ema'+period]
      else if(i+1>=period){
        average=type==='SMA'||average===null ? sum/period : average+(bar.close-average)*2/(period+1)
      }
      bar[key]=average
    }
  }
  return result
}

const defaultRsiSettings = {
  paneFraction:null, visible:true, length:14, color:'#b388ff', width:1.5, showValue:true,
  showLevels:true, levels:[40,50,60], levelColors:['#66758a','#8d9cb0','#66758a'],
  dashed:true, fill:true, fillColor:'#b388ff', front:true, scale:'auto', min:0, max:100
}

function calculateRsi(bars, length) {
  let gain=0, loss=0
  return bars.map((bar,index)=>{
    if (!index) return null
    const change=bar.close-bars[index-1].close
    const up=Math.max(0,change), down=Math.max(0,-change)
    if (index<=length) {
      gain+=up/length
      loss+=down/length
    } else {
      gain=(gain*(length-1)+up)/length
      loss=(loss*(length-1)+down)/length
    }
    if (index<length) return null
    return loss===0 ? (gain===0 ? 50 : 100) : 100-100/(1+gain/loss)
  })
}

function readIndicatorSettings() {
  try {
    const saved=JSON.parse(localStorage.getItem('coin-sniper-chart-indicators-v1'))
    return {showAverages:saved?.showAverages!==false,showValues:saved?.showValues!==false,
      rsi:{...defaultRsiSettings,...saved?.rsi}}
  } catch { return {showAverages:true,showValues:true,rsi:defaultRsiSettings} }
}

function measureCandleRange(bars, selection) {
  const first = bars.findIndex(bar=>bar.time===Math.min(selection.time,selection.endTime))
  const last = bars.findIndex(bar=>bar.time===Math.max(selection.time,selection.endTime))
  if (first<0 || last<0) return null
  const candles = bars.slice(first,last+1)
  const candle = {
    time:bars[first].time, endTime:bars[last].time, open:bars[first].open, close:bars[last].close,
    high:Math.max(...candles.map(bar=>bar.high)), low:Math.min(...candles.map(bar=>bar.low))
  }
  return {first,last,candle,count:candles.length}
}

function weeklyCandles(dailyBars) {
  const weeks = new Map()
  const weekSize = intervalToMs('1w')
  const monday = Date.UTC(1970, 0, 5)
  for (const bar of dailyBars) {
    const time = monday + Math.floor((bar.time - monday) / weekSize) * weekSize
    const week = weeks.get(time)
    weeks.set(time, week ? {
      ...week, high:Math.max(week.high,bar.high), low:Math.min(week.low,bar.low),
      close:bar.close, volume:week.volume+bar.volume
    } : {time,open:bar.open,high:bar.high,low:bar.low,close:bar.close,volume:bar.volume})
  }
  return attachIndicators([...weeks.values()])
}

function useChartData(alert, tf, live, retry) {
  const [data,setData] = useState(null)
  const [status,setStatus] = useState('Loading')
  useEffect(() => {
    let active = true, ws, reconnect, heartbeat, frame
    const controller = new AbortController()
    const publish = (bars) => { if(active) setData({tf,symbol:alert.symbol,bars:[...bars]}) }
    setStatus('Loading')
    if (!live || !/^[A-Z0-9]+USDT$/.test(alert.symbol)) {
      const saved = alert.details?.run
      const same = tf === (alert.details?.chartTimeframe || alert.timeframe)
      const fetcher = /^(STOCK|ITICK):/.test(alert.symbol) ? fetchCandles : fetchDeltaCandles
      Promise.resolve().then(async () => {
        if (same && saved?.length >= 2 && alert.symbol==='WEBPUSH') return saved
        if (tf==='1w' && fetcher===fetchCandles) {
          return weeklyCandles(await fetchCandles(alert.symbol,'1d',500))
        }
        try { const result=await fetcher(alert.symbol,tf,400); if(same && saved?.length>=2){
          const older=(result||[]).filter(b=>b.time<saved[0].time)
          return older.at(-1)?.time+intervalToMs(tf)===saved[0].time?[...older,...saved]:saved
        }
        return result } catch(error) { if(same && saved?.length)return saved; throw error }
      }).then(bars => {
        if (!active) return
        if (!bars?.length) throw Error()
        publish(bars); setStatus('')
      }).catch(()=>active && setStatus('Chart unavailable'))
    } else {
      const connect = () => {
        let bars, pending = [], snapshotTime = 0
        ws = new WebSocket('wss://stream.bybit.com/v5/public/linear')
        const socket = ws
        const valid = () => active && socket === ws && socket.readyState === 1
        const apply = trade => {
          const last = bars.at(-1), duration = intervalToMs(tf)
          const origin = tf==='1w' ? last.time : 0
          const time = origin + Math.floor((Number(trade.T)-origin)/duration)*duration
          const p = Number(trade.p)
          if (!(p>0) || !Number.isFinite(time) || time<last.time || trade.T <= snapshotTime) return
          if(time>last.time) updateChartIndicators(bars,bars.length-1)
          if(time>last.time) bars.push({time,open:p,high:p,low:p,close:p,volume:Number(trade.v)})
          else bars[bars.length-1]={...last,high:Math.max(last.high,p),low:Math.min(last.low,p),close:p,volume:last.volume+Number(trade.v)}
          if(bars.length>1000) bars.shift()
        }
        socket.onopen = () => {
          socket.send(JSON.stringify({op:'subscribe',args:['publicTrade.'+alert.symbol]}))
          heartbeat=setInterval(()=>valid() && socket.send('{"op":"ping"}'),20000)
        }
        socket.onmessage = async event => {
          if(!valid()) return
          try {
            const msg=JSON.parse(event.data)
            if(msg.op==='subscribe') {
              if(!msg.success) throw Error()
              const url=new URL('https://api.bybit.com/v5/market/kline')
              url.search=new URLSearchParams({category:'linear',symbol:alert.symbol,interval:intervals[tf],limit:'600'})
              const result=await (await fetch(url,{signal:controller.signal})).json()
              if(!valid()) return
              if(result.retCode!==0 || !result.result?.list?.length) throw Error()
              bars=result.result.list.map(([t,o,h,l,c,v])=>({time:+t,open:+o,high:+h,low:+l,close:+c,volume:+v})).reverse()
              snapshotTime=Number(result.time)||0
              attachIndicators(bars)
              bars.forEach((_,i)=>updateChartIndicators(bars,i))
              pending.forEach(apply); pending=[]
              updateChartIndicators(bars,bars.length-1)
              publish(bars); setStatus('')
            } else if(msg.topic==='publicTrade.'+alert.symbol) {
              if(!bars) {pending.push(...msg.data); return}
              msg.data.forEach(apply)
              if(!frame) frame=requestAnimationFrame(()=>{frame=0;if(valid()){updateChartIndicators(bars,bars.length-1);publish(bars)}})
            }
          } catch {if(valid()){socket.onclose=null;socket.close();clearInterval(heartbeat);setStatus('Chart unavailable')}}
        }
        socket.onerror=()=>socket.close()
        socket.onclose=()=>{clearInterval(heartbeat);cancelAnimationFrame(frame);frame=0;if(active){setStatus('Reconnecting');reconnect=setTimeout(connect,2500)}}
      }
      connect()
    }
    return ()=>{active=false;controller.abort();clearInterval(heartbeat);clearTimeout(reconnect);cancelAnimationFrame(frame);ws?.close()}
  },[alert.symbol,alert.timeframe,alert.details,tf,live,retry])
  return {data,status}
}

const maField = {
  width:'100%', minWidth:0, height:30, boxSizing:'border-box',
  color:'#e1ebf5', background:'#151e29', border:'1px solid #354050',
  borderRadius:5, padding:'0 4px', fontSize:12
}
const pickerRowHeight = 26
const pickerHeight = 72

function ChartPicker({ label, options, value, onChange }) {
  const wheel = useRef(null)
  const pending = useRef(null)
  const selectedIndex = options.indexOf(value)
  const [centerIndex, setCenterIndex] = useState(selectedIndex)
  useLayoutEffect(() => {
    setCenterIndex(selectedIndex)
    wheel.current.scrollTop = Math.max(0, selectedIndex) * pickerRowHeight
    return () => clearTimeout(pending.current)
  }, [selectedIndex])

  function selectOnStop(event) {
    const element = event.currentTarget
    const index = clamp(Math.round(element.scrollTop / pickerRowHeight), 0, options.length - 1)
    setCenterIndex(index)
    clearTimeout(pending.current)
    pending.current = setTimeout(() => {
      if (index !== selectedIndex && options[index]) onChange(options[index])
    }, 160)
  }

  return <div role="group" aria-label={label} ref={wheel}
    onScroll={selectOnStop} onKeyDown={event => {
      if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
      event.preventDefault()
      const option = options[selectedIndex + (event.key === 'ArrowDown' ? 1 : -1)]
      if (option) onChange(option)
    }}
    style={{height:pickerHeight,minWidth:0,overflowY:'auto',overscrollBehavior:'contain',scrollSnapType:'y mandatory',
      paddingBlock:(pickerHeight-pickerRowHeight)/2,boxSizing:'border-box',scrollbarWidth:'none',touchAction:'pan-y'}}>
    {options.map((option,index) => <button type="button" key={option} aria-pressed={option===value}
      tabIndex={option===value?0:-1} title={option}
      onClick={() => {
        clearTimeout(pending.current)
        if (option===value && index===centerIndex) return
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        wheel.current.scrollTo({top:index*pickerRowHeight,behavior:reducedMotion?'instant':'smooth'})
        if (index===centerIndex) onChange(option)
      }}
      style={{display:'block',width:'100%',height:pickerRowHeight,scrollSnapAlign:'center',padding:'0 6px',
        border:0,borderRadius:5,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',
        background:index===centerIndex?'#1b2531':'transparent',color:index===centerIndex?'#d6fa76':'#b8c5d3',
        opacity:index===centerIndex?1:.55,filter:index===centerIndex?'none':'blur(.45px)',
        fontSize:12,fontWeight:700,textAlign:'center',cursor:'pointer'}}>{option}</button>)}
  </div>
}

const normalizeChartTf = raw => {
  const s = String(raw || '').trim().toLowerCase()
  if (s === 'day' || s === 'd' || s === '1d') return '1d'
  if (s === '60' || s === '1h') return '1h'
  if (s === '240' || s === '4h') return '4h'
  if (intervals[s]) return s
  if (['1','3','5','15','30'].includes(s)) return s + 'm'
  return '15m'
}

export default function InteractiveChart({alert, assets = [], onAssetChange, signalMarkers}) {
  const [tf,setTf]=useState(() => normalizeChartTf(alert.timeframe))
  useEffect(() => {
    setTf(normalizeChartTf(alert.timeframe))
  }, [alert.symbol, alert.timeframe, alert.time])
  const [live,setLive]=useState(false), [retry,setRetry]=useState(0)
  const [anchor,setAnchor]=useState(null), [bounds,setBounds]=useState(null), [info,setInfo]=useState('')
  const [mode,setMode]=useState('price')
  const [selection,setSelection]=useState(null)
  const [rangeMode,setRangeMode]=useState(false)
  const [draftRsiHeight,setDraftRsiHeight]=useState(null)
  const rsiResize=useRef(null)
  const rangeDrag=useRef(null)
  const plot=useRef(null), gesture=useRef(null), timer=useRef(null)
  const [size,setSize]=useState({w:360,h:380})
  const {data,status}=useChartData(alert,tf,live,retry)
  useEffect(()=>{const el=plot.current;if(!el)return;const obs=new ResizeObserver(([e])=>setSize({w:e.contentRect.width,h:e.contentRect.height}));obs.observe(el);return ()=>{obs.disconnect();clearTimeout(timer.current)}},[live])
  useEffect(()=>{if(!live)return;const exit=e=>{if(e.key==='Escape'){e.stopImmediatePropagation();setLive(false)}};window.addEventListener('keydown',exit,true);return ()=>window.removeEventListener('keydown',exit,true)},[live])
  const actual=data?.tf||tf
  const assetOptions = new Map(assets.filter(item => item.symbol !== 'WEBPUSH').map(item => [item.symbol, item]))
  if (!assetOptions.has(alert.symbol)) assetOptions.set(alert.symbol, alert)
  const waitingForSelection = data?.symbol !== alert.symbol || actual !== tf
  const [editing,setEditing]=useState(null)
  const [indicatorsOpen,setIndicatorsOpen]=useState(false)
  const indicatorListId=useId()
  const rsiSettingsId=useId()
  const [indicatorSettings,setIndicatorSettings]=useState(readIndicatorSettings)
  const {showAverages,showValues:showAverageValues,rsi}=indicatorSettings
  useEffect(()=>{
    try { localStorage.setItem('coin-sniper-chart-indicators-v1',JSON.stringify(indicatorSettings)) } catch {}
  },[indicatorSettings])
  function editRsi(patch) {
    setRsiBounds(null)
    setIndicatorSettings(previous=>({...previous,rsi:{...previous.rsi,...patch}}))
  }
  const [editedPresets,setEditedPresets]=useState(()=>{
    try {
      const saved=JSON.parse(localStorage.getItem('coin-sniper-chart-ma-v1'))
      return saved && typeof saved==='object' && !Array.isArray(saved) ? saved : {}
    } catch { return {} }
  })
  useEffect(()=>{
    try { localStorage.setItem('coin-sniper-chart-ma-v1',JSON.stringify(editedPresets)) } catch {}
  },[editedPresets])
  const settings=useMemo(()=>editedPresets[actual] || chartPreset(actual),[editedPresets,actual])
  const bars=useMemo(()=>chartAverages(data?.bars||[],settings),[data,settings])
  function updateAverages(update) {
    setEditedPresets(previous=>({...previous,[actual]:update(previous[actual] ?? settings)}))
  }
  function editAverage(key, patch) {
    updateAverages(averages=>averages.map(average=>average.key===key?{...average,...patch}:average))
  }
  function resetAverages() {
    setEditedPresets(previous => {
      const next = {...previous}
      delete next[actual]
      return next
    })
  }
  function addAverage() {
    const key = actual + '-' + crypto.randomUUID()
    updateAverages(averages=>{
      const periods = new Set(averages.filter(average=>average.type==='EMA').map(average=>average.period))
      const period = [9,20,40,50,100,200].find(candidate=>!periods.has(candidate)) ?? 21
      const palette = chartPreset(actual)
      return [...averages, {key, period, type:'EMA', color:palette[averages.length % palette.length].color}]
    })
  }

  const [zoomCount,setZoomCount]=useState(null)
  const pointers=useRef(new Map()), pinch=useRef(null), wheelAction=useRef(null)
  const count=zoomCount??clamp(Math.floor((size.w-52)/8),18,140)
  const index=anchor===null?bars.length-1:bars.findIndex(b=>b.time>=anchor)
  const end=Math.min(bars.length,Math.max(count,index+1)), start=Math.max(0,end-count)
  const visible=bars.slice(start,end)
  const selectedIndex=selection ? visible.findIndex(bar=>bar.time===selection.time) : -1
  const measuredRange=selection?.endTime!=null && !waitingForSelection ? measureCandleRange(bars,selection) : null
  const selectedCandle=waitingForSelection ? null : measuredRange?.candle ?? visible[selectedIndex]
  const rangeInView=measuredRange && measuredRange.last>=start && measuredRange.first<end
  const defs=settings.map(d=>({...d,label:d.type+' '+d.period}))
  const isHidden=d=>d.hidden??d.optional
  const enabled=showAverages ? defs.filter(d=>!isHidden(d)) : []
  const w=Math.max(120,size.w), h=Math.max(120,size.h), right=w-(w<345?48:52)
  const timeScaleTop=h-32
  const rsiPlotBottom=timeScaleTop-5
  const minRsiHeight=40
  const maxRsiHeight=Math.max(minRsiHeight,Math.round(rsiPlotBottom*.64))
  const savedRsiHeight=Number.isFinite(rsi.paneFraction)?rsi.paneFraction*h:Math.min(150,h*.21)
  const rsiHeight=clamp(draftRsiHeight??savedRsiHeight,minRsiHeight,maxRsiHeight)
  const bottom=rsiPlotBottom-(rsi.visible?rsiHeight:0)
  const step=(right-22)/Math.max(visible.length,1), x=i=>10+(i+.5)*step
  const transform=p=>mode==='log'?Math.log(Math.max(p,1e-15)):p
  const inverse=p=>mode==='log'?Math.exp(p):p
  const values=visible.flatMap(b=>[b.low,b.high,...enabled.map(d=>b[d.key])]).filter(Number.isFinite).map(transform)
  const lo=values.length?Math.min(...values):0, hi=values.length?Math.max(...values):1
  const span=Math.max(hi-lo,Math.abs(hi)*.001,1e-12)
  const [low,high]=bounds||[lo-span*.16,hi+span*.16]
  const y=p=>bottom-(transform(p)-low)/(high-low)*(bottom-10)
  const label=p=>mode==='%'&&visible[0]?.open?((p/visible[0].open-1)*100).toFixed(2)+'%':price(p)
  const rsiSeries=useMemo(()=>calculateRsi(data?.bars||[],rsi.length),[data,rsi.length])
  const visibleRsi=visible.map((_,i)=>rsiSeries[start+i])
  const rsiValues=visibleRsi.filter(Number.isFinite)
  const levels=rsi.showLevels ? rsi.levels : []
  const rsiMin=Math.min(50,...levels,...rsiValues), rsiMax=Math.max(50,...levels,...rsiValues)
  const pad=Math.max(1,rsiMax-rsiMin)*.1
  const [rsiBounds,setRsiBounds]=useState(null)
  const lastTap=useRef(null)
  const [rsiLow,rsiHigh]=rsiBounds??(rsi.scale==='fixed'?[rsi.min,rsi.max]:[Math.max(0,rsiMin-pad),Math.min(100,rsiMax+pad)])
  const rsiY=value=>rsiPlotBottom-(value-rsiLow)/(rsiHigh-rsiLow)*(rsiPlotBottom-bottom-18)
  const rsiLast=visibleRsi.at(-1)
  function zoom(span, focusBar, fraction){
    if(!bars.length)return
    const n=clamp(Math.round(span),Math.min(6,bars.length),Math.min(600,bars.length))
    const edge=clamp(Math.round(focusBar+(1-fraction)*n),n,bars.length)
    setZoomCount(n)
    setAnchor(edge===bars.length?null:bars[edge-1].time)
  }
  const fractionAt=clientX=>clamp((clientX-plot.current.getBoundingClientRect().left-10)/(right-22),0,1)
  wheelAction.current=e=>{
    if(!visible.length || e.target.closest?.('[data-chart-controls]'))return
    e.preventDefault()
    const fraction=fractionAt(e.clientX)
    const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?h:1)
    zoom(visible.length*Math.exp(clamp(delta*.002,-1,1)),start+fraction*visible.length,fraction)
  }
  useEffect(()=>{
    const el=plot.current, handle=e=>wheelAction.current(e)
    el.addEventListener('wheel',handle,{passive:false})
    return ()=>{el.removeEventListener('wheel',handle);pointers.current.clear();pinch.current=null}
  },[live])
  function pair(){
    const [a,b]=[...pointers.current.values()]
    return {distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),fraction:fractionAt((a.x+b.x)/2)}
  }
  function resizeRange(edge, index) {
    if (!measuredRange) return
    const {first,last}=measuredRange
    const next=edge==='start' ? clamp(index,0,last-1) : clamp(index,first+1,bars.length-1)
    if (next===(edge==='start'?first:last)) return
    setSelection({
      time:bars[edge==='start'?next:first].time,
      endTime:bars[edge==='end'?next:last].time,
      extended:false
    })
  }

  function startRangeDrag(event, edge, centerX) {
    if (event.button!==0 || rangeDrag.current) return
    event.stopPropagation()
    const left=plot.current.getBoundingClientRect().left
    rangeDrag.current={edge,id:event.pointerId,offset:event.clientX-left-centerX}
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveRangeDrag(event) {
    const drag=rangeDrag.current
    if (drag?.id!==event.pointerId) return
    event.stopPropagation()
    const left=plot.current.getBoundingClientRect().left
    const index=Math.floor((event.clientX-left-drag.offset-10)/step)
    resizeRange(drag.edge,start+clamp(index,0,visible.length-1))
  }

  function stopRangeDrag(event) {
    if (rangeDrag.current?.id!==event.pointerId) return
    event.stopPropagation()
    rangeDrag.current=null
  }

  function selectCandle(time, extended) {
    setInfo('')
    setSelection(previous=>{
      if (rangeMode && previous && previous.endTime==null && previous.time!==time) {
        return {time:previous.time,endTime:time,extended:false}
      }
      return {time,extended:extended&&!rangeMode}
    })
  }

  function up(e){
    const g=gesture.current
    if(e.type==='pointerup' && g?.id===e.pointerId && g.axis && !g.dragged && e.timeStamp-g.time<350){
      const prev=lastTap.current
      if(prev?.axis===g.axis && e.timeStamp-prev.time<350 && Math.hypot(e.clientX-prev.x,e.clientY-prev.y)<20){
        if(g.axis==='rsi')setRsiBounds(null)
        else setBounds(null)
        lastTap.current=null
      } else lastTap.current={axis:g.axis,time:e.timeStamp,x:e.clientX,y:e.clientY}
    }
    if (e.type==='pointerup' && g?.id===e.pointerId && !g.dragged &&
        g.candleTime!=null && !g.held && Math.hypot(e.clientX-g.x,e.clientY-g.y)<6) {
      selectCandle(g.candleTime,false)
    }
    pointers.current.delete(e.pointerId)
    pinch.current=null;gesture.current=null;clearTimeout(timer.current)
  }
  function down(e){
    if(e.button!==0 || pointers.current.size>=2)return
    pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY})
    e.currentTarget.setPointerCapture(e.pointerId)
    if(pointers.current.size===2){
      clearTimeout(timer.current);gesture.current=null;setInfo('')
      const p=pair()
      pinch.current={distance:p.distance,count:visible.length,focus:start+p.fraction*visible.length}
      return
    }
    const rect=plot.current.getBoundingClientRect(), px=e.clientX-rect.left
    const i=clamp(Math.floor((px-10)/step),0,visible.length-1)
    const py=e.clientY-rect.top
    const candleTime=px>=8 && px<right && py>=0 && py<=bottom && !waitingForSelection ? visible[i]?.time : undefined
    gesture.current={candleTime,x:e.clientX,y:e.clientY,end,low,high,axis:px<right?null:rsi.visible && e.clientY-rect.top>bottom+6?'rsi':'price',rsiLow,rsiHigh,time:e.timeStamp,id:e.pointerId}
    e.currentTarget.setPointerCapture(e.pointerId)
    clearTimeout(timer.current)
    if(candleTime!=null)timer.current=setTimeout(()=>{
      const active=gesture.current
      if(active?.id!==e.pointerId || active.dragged)return
      active.held=true
      selectCandle(candleTime,true)
    },420)
  }
  function move(e){
    if(!pointers.current.has(e.pointerId))return
    pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY})
    if(pinch.current&&pointers.current.size===2){const p=pair(),g=pinch.current;zoom(g.count*g.distance/p.distance,g.focus,p.fraction);return}

    const g=gesture.current;if(!g||g.id!==e.pointerId)return
    const dx=e.clientX-g.x, dy=e.clientY-g.y
    if(Math.abs(dx)+Math.abs(dy)<4)return
    clearTimeout(timer.current);setInfo('')
    g.dragged=true
    lastTap.current=null
    if(g.axis==='rsi'){
      const mid=(g.rsiHigh+g.rsiLow)/2
      const half=clamp((g.rsiHigh-g.rsiLow)/2*Math.exp(clamp(dy/160,-5,5)),1,50)
      const center=clamp(mid,half,100-half)
      setRsiBounds([center-half,center+half])
      return
    }
    const range=g.high-g.low, mid=(g.high+g.low)/2
    if(g.axis){const half=range*.5*Math.exp(clamp(dy/160,-5,5));setBounds([mid-half,mid+half])}
    else {
      const n=clamp(g.end-Math.round(dx/step),Math.min(count,bars.length),bars.length)
      if(Math.abs(dx)>3)setAnchor(n===bars.length?null:bars[n-1]?.time)
      if(Math.abs(dy)>8 && Math.abs(dy)>Math.abs(dx)){const delta=dy*range/(bottom-10);setBounds([g.low+delta,g.high+delta])}
    }
  }
  function reset(){rangeDrag.current=null;setSelection(null);lastTap.current=null;setRsiBounds(null);setZoomCount(null);setAnchor(null);setBounds(null);setInfo('')}
  const allowLive=/^[A-Z0-9]+USDT$/.test(alert.symbol)
  const button=(text,fn,on=false)=><button type="button" key={text} className="btn-small" aria-pressed={on} style={{flexShrink:0,minHeight:34,color:on?'var(--lime)':undefined}} onClick={fn}>{text}</button>
  const lastPrice = visible.at(-1)?.close
  const lastPriceY = y(lastPrice)
  const showPriceBadge = lastPriceY >= 10 && lastPriceY <= bottom
  const timeTickCount=Math.min(visible.length,clamp(Math.floor(right/68),1,7))
  const timeIndexes=Array.from({length:timeTickCount},(_,i)=>
    timeTickCount===1?visible.length-1:Math.round(i*(visible.length-1)/(timeTickCount-1)))
  const axisLabel = { textAnchor: 'end', fontFamily: 'monospace', fontSize: 9 }
  const axisLabelX = w - 4
  const drawAverages = front => enabled.filter(d=>(d.front===true)===front).map(d=>
    <polyline key={d.key} fill="none" stroke={d.color} strokeWidth={d.width ?? (d.type==='EMA' && boldEmaPeriods[actual]?.includes(d.period) ? 2.6 : 1.5)}
      strokeLinejoin="round" strokeLinecap="round" pointerEvents="none"
      points={visible.map((b,i)=>Number.isFinite(b[d.key])?x(i)+','+y(b[d.key]):'').join(' ')}/>)
  const panelStyle={colorScheme:'dark',color:'#e1ebf5',background:'#0d141e',borderRadius:6,
    padding:'4px 6px',maxHeight:'32vh',overflowY:'auto',flexShrink:0,fontSize:12}
  const toggleSetting=(label,checked,change)=><label style={{display:'inline-flex',alignItems:'center',gap:4,minHeight:28}}>
    <input type="checkbox" checked={checked} onChange={event=>change(event.target.checked)}/>{label}
  </label>
  const numberField=(label,value,min,max,step,change)=><input key={label+value} type="number" aria-label={label}
    defaultValue={value} min={min} max={max} step={step} style={maField}
    onBlur={event=>{
      const input=event.currentTarget
      const next=Number.isFinite(input.valueAsNumber)?clamp(input.valueAsNumber,min,max):value
      input.value=next
      if (next!==value) change(next)
    }}
    onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur()}}/>
  const colorField=(label,value,change)=><input type="color" aria-label={label} title={label} value={value}
    style={{...maField,width:32,padding:2}} onChange={event=>change(event.target.value)}/>
  const rsiGuides=rsi.levels.map((level,i)=>({level,color:rsi.levelColors[i]}))
    .filter(({level})=>rsi.showLevels && level>=rsiLow && level<=rsiHigh)
  const rsiValueVisible=rsi.showValue&&Number.isFinite(rsiLast)&&rsiLast>=rsiLow&&rsiLast<=rsiHigh
  const rsiGuideLines=rsiGuides.map(({level,color})=><line key={level} x1={8} x2={right}
    y1={rsiY(level)} y2={rsiY(level)} stroke={color} strokeDasharray={rsi.dashed?'4 4':undefined}/>)
  const averageSettingsPanel=<div aria-label="Moving average settings" style={{...panelStyle,maxHeight:Math.max(64,Math.min(220,bottom*.52))}}>
      <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
        {toggleSetting('Show EMA / SMA',showAverages,show=>setIndicatorSettings(previous=>({...previous,showAverages:show})))}
        {toggleSetting('Show MA values',showAverageValues,show=>setIndicatorSettings(previous=>({...previous,showValues:show})))}
      </div>
      <div style={{...row,justifyContent:'space-between',fontSize:12,color:'#aebdca'}}>
        <span>Moving averages · {actual}</span>
        <div style={{display:'flex',gap:4}}>
          {button('Reset',resetAverages)}
          {button('+ Add EMA',addAverage)}
        </div>
      </div>
      {settings.map((d,i)=><div key={d.key} style={{...row,display:'flex',flexWrap:'wrap',gap:5,borderTop:'1px solid #253242'}}>
        <div style={{display:'grid',alignItems:'center',gridTemplateColumns:'24px 37px 50px 51px 36px 32px',gap:4}}>
        <input type="checkbox" aria-label={'Show MA '+(i+1)} checked={!isHidden(d)}
          style={{accentColor:d.color,margin:0,justifySelf:'center'}}
          onChange={event=>editAverage(d.key,{hidden:!event.target.checked})}/>
        <strong style={{color:d.color,fontSize:11}}>MA {i+1}</strong>
        <select aria-label={'MA '+(i+1)+' type'} style={maField} value={d.type} onChange={e=>editAverage(d.key,{type:e.target.value})}><option>EMA</option><option>SMA</option></select>
        <input key={d.period} aria-label={'MA '+(i+1)+' period'} type="number" min="1" max="400" defaultValue={d.period} style={maField} onBlur={e=>{const period=clamp(Math.round(Number(e.target.value))||d.period,1,400);e.target.value=period;editAverage(d.key,{period})}} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>
        <input type="color" aria-label={'MA '+(i+1)+' color'} value={d.color}
          style={{...maField,width:36,padding:2}}
          onChange={event=>editAverage(d.key,{color:event.target.value})}/>
        <button type="button" className="btn-small" aria-label={'Remove '+d.type+' '+d.period}
          title={'Remove '+d.type+' '+d.period} style={{minHeight:30,padding:0,color:'#ff7d8c'}}
          onClick={()=>updateAverages(averages=>averages.filter(average=>average.key!==d.key))}>×</button>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:5}}>
          <select style={{...maField,width:100}} aria-label={d.type+' '+d.period+' layer'}
            value={d.front?'front':'back'} onChange={event=>editAverage(d.key,{front:event.target.value==='front'})}>
            <option value="front">Bring to front</option><option value="back">Send to back</option>
          </select>
          <div style={{width:59}}>{numberField(d.type+' '+d.period+' thickness',
            d.width ?? (d.type==='EMA' && boldEmaPeriods[actual]?.includes(d.period)?2.6:1.5),.5,5,.1,
            width=>editAverage(d.key,{width}))}</div>
        </div>
      </div>)}
    </div>
  const rsiSettingsPanel=<div id={rsiSettingsId} aria-label="RSI settings" style={{...panelStyle,maxHeight:Math.max(90,Math.min(280,bottom-14))}}>
      <div style={{...row,justifyContent:'space-between'}}>
        <strong>RSI settings</strong><div style={{display:'flex',gap:4}}>{button('Reset RSI',()=>editRsi(defaultRsiSettings))}
          {button('Close',()=>setEditing(null))}</div>
      </div>
      <div style={{display:'flex',flexWrap:'wrap',columnGap:12}}>
        {toggleSetting('Show RSI',rsi.visible,visible=>editRsi({visible}))}
        {toggleSetting('Show value',rsi.showValue,showValue=>editRsi({showValue}))}
        {toggleSetting('Show levels',rsi.showLevels,showLevels=>editRsi({showLevels}))}
        {toggleSetting('Dashed levels',rsi.dashed,dashed=>editRsi({dashed}))}
        {toggleSetting('Fill range',rsi.fill,fill=>editRsi({fill}))}
      </div>
      <div style={{display:'flex',alignItems:'end',flexWrap:'wrap',gap:6,paddingBlock:4}}>
        <label style={{width:52}}>Period{numberField('RSI period',rsi.length,2,100,1,length=>editRsi({length:Math.round(length)}))}</label>
        <label style={{width:59}}>Thickness{numberField('RSI thickness',rsi.width,.5,5,.1,width=>editRsi({width}))}</label>
        <label>Line<div>{colorField('RSI line color',rsi.color,color=>editRsi({color}))}</div></label>
        <label>Fill<div>{colorField('RSI range fill color',rsi.fillColor,fillColor=>editRsi({fillColor}))}</div></label>
        <label style={{width:105}}>Layer<select style={maField} value={rsi.front?'front':'back'} onChange={event=>editRsi({front:event.target.value==='front'})}>
          <option value="front">Bring to front</option><option value="back">Send to back</option>
        </select></label>
      </div>
      <div style={{display:'flex',alignItems:'end',flexWrap:'wrap',gap:6,paddingBlock:4}}>
        {rsi.levels.map((level,i)=><div key={i}>
          <div>{['Lower','Middle','Upper'][i]}</div>
          <div style={{display:'flex',gap:3,width:85}}>
            {numberField(['Lower','Middle','Upper'][i]+' RSI level',level,
              i===0?0:rsi.levels[i-1]+1,i===2?100:rsi.levels[i+1]-1,1,
              next=>editRsi({levels:rsi.levels.map((previous,index)=>index===i?next:previous)}))}
            {colorField(['Lower','Middle','Upper'][i]+' RSI level color',rsi.levelColors[i],
              next=>editRsi({levelColors:rsi.levelColors.map((previous,index)=>index===i?next:previous)}))}
          </div>
        </div>)}
      </div>
      <div style={{display:'flex',alignItems:'end',flexWrap:'wrap',gap:6,paddingBlock:4}}>
        <label style={{width:92}}>Scale<select style={maField} value={rsi.scale} onChange={event=>editRsi({scale:event.target.value})}>
          <option value="auto">Auto</option><option value="fixed">Fixed range</option>
        </select></label>
        {rsi.scale==='fixed'&&<>
          <label style={{width:52}}>Min{numberField('RSI scale minimum',rsi.min,0,rsi.max-1,1,min=>editRsi({min}))}</label>
          <label style={{width:52}}>Max{numberField('RSI scale maximum',rsi.max,rsi.min+1,100,1,max=>editRsi({max}))}</label>
        </>}
      </div>
    </div>
  const chartControlStyle={
    background:'#121c29',color:'#e1ebf5',border:'1px solid #354050',borderRadius:6,
    minHeight:30,padding:'0 8px',font:'inherit',fontSize:12,cursor:'pointer'
  }
  const rangeDays=measuredRange
    ? (measuredRange.candle.endTime-measuredRange.candle.time+intervalToMs(actual))/intervalToMs('1d')
    : 0
  const candleChange=selectedCandle ? selectedCandle.close-selectedCandle.open : 0
  const candleChangePct=selectedCandle?.open ? candleChange/selectedCandle.open*100 : null
  const changeColor=candleChange<0?'#ff8292':candleChange>0?'#62e7ae':'#c7d3e0'

  function toggleRange() {
    setSelection(null)
    setInfo('')
    setRangeMode(previous=>!previous)
  }

  function saveRsiHeight(height) {
    setIndicatorSettings(previous=>({...previous,rsi:{...previous.rsi,paneFraction:height/h}}))
  }

  function startRsiResize(event) {
    if(event.button!==0 || rsiResize.current) return
    event.stopPropagation()
    rsiResize.current={id:event.pointerId,y:event.clientY,height:rsiHeight,next:rsiHeight}
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveRsiResize(event) {
    const drag=rsiResize.current
    if(drag?.id!==event.pointerId) return
    event.stopPropagation()
    drag.next=clamp(drag.height+drag.y-event.clientY,minRsiHeight,maxRsiHeight)
    setDraftRsiHeight(drag.next)
  }

  function finishRsiResize(event) {
    const drag=rsiResize.current
    if(drag?.id!==event.pointerId) return
    event.stopPropagation()
    rsiResize.current=null
    if(event.type==='pointerup' && drag.next!==drag.height) saveRsiHeight(drag.next)
    setDraftRsiHeight(null)
  }

  const content=<section data-interactive-chart="" role={live?'dialog':undefined} aria-label="Signal chart" style={live?{position:'fixed',inset:0,zIndex:2147483646,background:'#090e16',color:'#eef3fa',padding:'max(6px, env(safe-area-inset-top)) max(6px, env(safe-area-inset-right)) max(6px, env(safe-area-inset-bottom)) max(6px, env(safe-area-inset-left))',display:'flex',flexDirection:'column',overscrollBehavior:'contain'}:{minWidth:0}}>
    {live&&<div style={{...row,fontSize:13,fontWeight:700}}>{alert.symbol} · {actual}</div>}
    <div style={{...row,position:'static',width:'100%',height:'auto',justifyContent:'space-between'}}>
      <span style={{fontSize:12,color:'#aebdca'}}>{data && waitingForSelection ? `Showing ${data.symbol} · ${actual}` : `${tf} chart`}</span>
      <div style={{display:'flex',gap:5}}>
        {button('Range',toggleRange,rangeMode)}
        {allowLive&&button(live?'Close':'● Live',()=>{reset();setLive(!live)},live)}
      </div>
    </div>
    <div ref={plot} style={{position:'relative',height:live?undefined:350,flex:live?1:undefined,minHeight:100,overflow:'hidden'}}>
    <svg width="100%" height="100%" style={{touchAction:'none',display:'block'}} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
      <line x1={right} x2={right} y1={0} y2={h} stroke="#354050"/>
      {Array.from({length:6},(_,i)=>{
        const value=inverse(low+(high-low)*i/5), py=y(value)
        return <g key={i}>
          <line x1={8} x2={right} y1={py} y2={py} stroke="#28313c"/>
          {(!showPriceBadge || Math.abs(py-lastPriceY)>=15) &&
            <text {...axisLabel} x={axisLabelX} y={py+3} fill="#aebdca">{label(value)}</text>}
        </g>
      })}
      <svg width={right} height={bottom+1} overflow="hidden">
      {drawAverages(false)}
      {visible.map((b,i)=>{const col=b.close>=b.open?'#22cf92':'#fc576c';return <g key={b.time} stroke={col}><line x1={x(i)} x2={x(i)} y1={y(b.high)} y2={y(b.low)}/><rect fill={col} x={x(i)-step*.28} width={step*.56} y={Math.min(y(b.open),y(b.close))} height={Math.max(1,Math.abs(y(b.open)-y(b.close)))}/></g>})}
      {drawAverages(true)}
      {rangeInView&&<g pointerEvents="none">
        <rect x={Math.max(0,x(measuredRange.first-start))} y={0}
          width={Math.min(right,x(measuredRange.last-start))-Math.max(0,x(measuredRange.first-start))}
          height={bottom} fill={changeColor} opacity=".08"/>
        {[measuredRange.first,measuredRange.last].filter(index=>index>=start&&index<end).map(index=>
          <line key={index} x1={x(index-start)} x2={x(index-start)} y1={0} y2={bottom}
            stroke={changeColor} strokeDasharray="4 4"/>)}
      </g>}
      {!measuredRange&&selectedCandle&&<line x1={x(selectedIndex)} x2={x(selectedIndex)} y1={0} y2={bottom}
        stroke="#d6e4f7" strokeWidth={1} strokeDasharray="4 4" pointerEvents="none"/>}
      {signalMarkers(visible,actual,alert).map(m=><text key={m.index} x={clamp(x(m.index),24,right-24)} y={clamp(m.sell?y(visible[m.index].high)-5:y(visible[m.index].low)+14,12,bottom-4)} textAnchor="middle" fill={m.sell?'#ff6776':'#75ffb3'} fontSize="13" onPointerDown={e=>e.stopPropagation()} onClick={()=>{setSelection(null);setInfo([m.sell?'SELL':'BUY',alert.scannerName,alert.chartTrigger].filter(Boolean).join(' · '))}}>{m.sell?'▼':'▲'}{m.label}</text>)}
      </svg>
      {showPriceBadge && <g>
        <line x1={x(visible.length-1)} x2={right} y1={lastPriceY} y2={lastPriceY} stroke="#48d89b" strokeDasharray="3 3"/>
        <rect x={right+1} y={lastPriceY-8} width={w-right-1} height={16} rx={3} fill="#116c51"/>
        <text {...axisLabel} x={axisLabelX} y={lastPriceY+3} fill="white">{label(lastPrice)}</text>
      </g>}
      {rsi.visible && <>
        <line x1={8} x2={w} y1={bottom+6} y2={bottom+6} stroke="#354050"/>
        <svg y={bottom+6} width={right} height={timeScaleTop-bottom-6} viewBox={`0 ${bottom+6} ${right} ${timeScaleTop-bottom-6}`} overflow="hidden">
          {rsi.fill && <rect x={8} y={rsiY(rsi.levels[2])} width={right-8}
            height={rsiY(rsi.levels[0])-rsiY(rsi.levels[2])} fill={rsi.fillColor} opacity=".12"/>}
          {rsi.front&&rsiGuideLines}
          <polyline fill="none" stroke={rsi.color} strokeWidth={rsi.width} strokeLinejoin="round" strokeLinecap="round"
            points={visibleRsi.map((value,i)=>Number.isFinite(value)?x(i)+','+rsiY(value):'').join(' ')}/>
          {!rsi.front&&rsiGuideLines}
        </svg>
        <text x={10} y={bottom+17} fill={rsi.color} fontSize="9">RSI {rsi.length}</text>
        {rsiGuides.map(({level,color})=>(!rsiValueVisible || Math.abs(rsiY(level)-rsiY(rsiLast))>=13) &&
          <text key={level} {...axisLabel} x={axisLabelX} y={rsiY(level)+3} fill={color}>{level}</text>)}
        {rsiValueVisible && <g>
          <rect x={right+1} y={rsiY(rsiLast)-7} width={w-right-1} height={14} rx={3} fill="#202b39"/>
          <text {...axisLabel} x={axisLabelX} y={rsiY(rsiLast)+3} fill={rsi.color}>{rsiLast.toFixed(2)}</text>
        </g>}
      </>}
      {!measuredRange&&selectedCandle&&rsi.visible&&<line x1={x(selectedIndex)} x2={x(selectedIndex)} y1={bottom+6} y2={timeScaleTop}
        stroke="#d6e4f7" strokeWidth={1} strokeDasharray="4 4" pointerEvents="none"/>}
      {rangeInView&&['start','end'].map(edge=>{
        const index=edge==='start'?measuredRange.first:measuredRange.last
        if (index<start || index>=end) return null
        const centerX=x(index-start)
        const closeHandles=(measuredRange.last-measuredRange.first)*step<30
        const centerY=bottom/2+(closeHandles?(edge==='start'?-17:17):0)
        const label='Range '+edge
        return <g key={edge} role="slider" tabIndex={0} aria-label={label} aria-orientation="horizontal"
          aria-valuemin={edge==='start'?1:measuredRange.first+2}
          aria-valuemax={edge==='start'?measuredRange.last:bars.length}
          aria-valuenow={index+1} style={{cursor:'ew-resize',touchAction:'none'}}
          onPointerDown={event=>startRangeDrag(event,edge,centerX)}
          onPointerMove={moveRangeDrag} onPointerUp={stopRangeDrag}
          onPointerCancel={stopRangeDrag} onLostPointerCapture={stopRangeDrag}
          onKeyDown={event=>{
            if (event.key!=='ArrowLeft' && event.key!=='ArrowRight') return
            event.preventDefault()
            event.stopPropagation()
            resizeRange(edge,clamp(index+(event.key==='ArrowLeft'?-1:1),start,end-1))
          }}>
          <circle cx={centerX} cy={centerY} r={16} fill="transparent"/>
          <circle cx={centerX} cy={centerY} r={7} fill="#14202e" stroke={changeColor} strokeWidth={1.5}/>
          <path d={`M${centerX-2},${centerY-3}v6 M${centerX+2},${centerY-3}v6`}
            stroke={changeColor} strokeWidth={1.2} strokeLinecap="round"/>
        </g>
      })}
      {rsi.visible&&<g role="separator" tabIndex={0} aria-label="Resize RSI panel"
        aria-orientation="horizontal" aria-valuemin={minRsiHeight} aria-valuemax={maxRsiHeight} aria-valuenow={Math.round(rsiHeight)}
        style={{cursor:'ns-resize',touchAction:'none'}}
        onPointerDown={startRsiResize} onPointerMove={moveRsiResize}
        onPointerUp={finishRsiResize} onPointerCancel={finishRsiResize} onLostPointerCapture={finishRsiResize}
        onKeyDown={event=>{
          if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return
          event.preventDefault()
          event.stopPropagation()
          saveRsiHeight(clamp(rsiHeight+(event.key==='ArrowUp'?12:-12),minRsiHeight,maxRsiHeight))
        }}>
        <rect x={0} y={bottom-5} width={right} height={22} fill="transparent"/>
        <rect x={right/2-18} y={bottom+4} width={36} height={4} rx={2} fill="#91a1b4"/>
      </g>}
      <line x1={8} x2={w} y1={timeScaleTop} y2={timeScaleTop} stroke="#354050"/>
      {timeIndexes.map(i=>{
        const tickX=clamp(x(i),27,right-27)
        const time=visible[i].time
        return <g key={i} fill="#adb9ca" fontSize="10" textAnchor="middle">
          <line x1={tickX} x2={tickX} y1={timeScaleTop} y2={timeScaleTop+3} stroke="#354050"/>
          <text x={tickX} y={timeScaleTop+14}>{chartDate.format(time)}</text>
          <text x={tickX} y={timeScaleTop+27}>{chartTime.format(time)}</text>
        </g>
      })}
      <text {...axisLabel} x={axisLabelX} y={timeScaleTop+20} fill="#aebdca">GMT+0</text>
    </svg>
    <div data-chart-controls style={{position:'absolute',top:6,left:8,width:indicatorsOpen?Math.max(65,Math.min(325,right-16)):undefined}}>
      <button type="button" aria-label="Applied moving averages" aria-expanded={indicatorsOpen}
        aria-controls={indicatorListId} style={{...chartControlStyle,display:'flex',alignItems:'center',gap:7}}
        onClick={()=>{
          setIndicatorsOpen(!indicatorsOpen)
          setEditing(null)
        }}>
        <span aria-hidden="true">{indicatorsOpen?'▴':'▾'}</span><span>{defs.length}</span>
      </button>
      {indicatorsOpen&&<div id={indicatorListId} style={{background:'#101925ed',border:'1px solid #354050',
        borderRadius:6,marginTop:4,width:'min(320px, 100%)',minWidth:'min(200px, 100%)'}}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,padding:'2px 6px'}}>
          <span style={{fontSize:11,color:'#b5c3d3'}}>Moving averages</span>
          {button('MA ⚙',()=>setEditing(editing==='ma'?null:'ma'),editing==='ma')}
        </div>
        {editing==='ma' ? averageSettingsPanel : <div style={{maxHeight:Math.max(46,Math.min(210,bottom*.48)),
          overflowY:'auto',overscrollBehavior:'contain',padding:'0 6px 4px'}}>
          {defs.length===0&&<span style={{fontSize:11,color:'#b5c3d3'}}>No moving averages</span>}
          {defs.map(d=><label key={d.key} style={{display:'flex',alignItems:'center',gap:7,minHeight:29,
            color:d.color,fontSize:12,fontVariantNumeric:'tabular-nums'}}>
            <input type="checkbox" checked={!isHidden(d)} style={{accentColor:d.color,margin:0}}
              onChange={()=>editAverage(d.key,{hidden:!isHidden(d)})}/>
            {d.label}
            {showAverageValues&&showAverages&&!isHidden(d)&&!waitingForSelection&&
              <span style={{marginLeft:'auto'}}>{price(visible.at(-1)?.[d.key])}</span>}
          </label>)}
        </div>}
      </div>}
    </div>
    <button type="button" aria-label="RSI settings" aria-expanded={editing==='rsi'} aria-controls={rsiSettingsId}
      onClick={()=>{
        setIndicatorsOpen(false)
        setEditing(editing==='rsi'?null:'rsi')
      }}
      style={{...chartControlStyle,position:'absolute',top:rsi.visible?bottom+8:undefined,
        bottom:rsi.visible?undefined:36,left:rsi.visible?57:8,minHeight:26}}>
      {rsi.visible?'⚙':'RSI ⚙'}
    </button>
    {editing==='rsi'&&<div data-chart-controls style={{position:'absolute',bottom:h-bottom+2,left:8,
      width:Math.max(65,Math.min(340,right-16)),border:'1px solid #354050',borderRadius:6}}>
      {rsiSettingsPanel}
    </div>}
    {anchor!==null && <button type="button" className="btn-small" title="Latest candle" aria-label="Latest candle" style={{position:'absolute',bottom:35,right:w-right+4,width:40,height:24,fontSize:18,lineHeight:1,padding:0}} onClick={()=>{setAnchor(null);setBounds(null);setInfo('')}}>»</button>}
    {(status||waitingForSelection)&&<div role="status" style={{position:'absolute',inset:0,display:'grid',placeContent:'center',background:'#090e16ae'}}>{status==='Chart unavailable'?button('Retry',()=>setRetry(v=>v+1)):<><progress aria-label="Loading chart"/>{status==='Reconnecting'?'Reconnecting':'Loading '+alert.symbol+' · '+tf+'…'}</>}</div>}
    {rangeMode&&!selection&&!indicatorsOpen&&!editing&&<span role="status"
      style={{position:'absolute',top:10,left:68,color:'#c7d3e0',fontSize:11,pointerEvents:'none',
        textShadow:'0 1px 3px #050a10'}}>Tap the first candle</span>}
    {selectedCandle&&!indicatorsOpen&&!editing&&<div data-chart-controls role="status" aria-label={measuredRange?"Selected candle range":"Selected candle"}
      style={{position:'absolute',top:6,left:65,right:6,padding:'4px 7px',
        background:'transparent',pointerEvents:'none',textShadow:'0 1px 3px #050a10, 0 0 4px #050a10',
        fontSize:11,fontVariantNumeric:'tabular-nums',color:'#e1ebf5'}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:4}}>
        {measuredRange ? <span>{measuredRange.count} candles · {rangeDaysFormat.format(rangeDays)} {rangeDays===1?'day':'days'}</span> :
          rangeMode ? <span>Tap another candle to measure</span> :
          <div style={{display:'flex',flexWrap:'wrap',columnGap:10,rowGap:2}}>
            {Object.entries({O:selectedCandle.open,H:selectedCandle.high,L:selectedCandle.low,C:selectedCandle.close}).map(([name,value])=>
              <span key={name} style={{whiteSpace:'nowrap'}}>{name} <strong>{price(value)}</strong></span>)}
          </div>}
        <button type="button" aria-label="Clear selected candle" style={{...chartControlStyle,minHeight:24,padding:'0 6px',background:'transparent',pointerEvents:'auto'}}
          onClick={()=>setSelection(null)}>×</button>
      </div>
      {(!rangeMode||measuredRange)&&<div style={{color:changeColor,marginTop:2}}>{measuredRange?'Range change':'Change'} {candleChange>0?'+':''}{price(candleChange)}
        {candleChangePct!==null&&' ('+(candleChangePct>0?'+':'')+candleChangePct.toFixed(2)+'%)'}
      </div>}
      {selection.extended&&rsi.visible&&Number.isFinite(visibleRsi[selectedIndex])&&
        <div style={{marginTop:4}}>RSI {visibleRsi[selectedIndex].toFixed(2)}</div>}
    </div>}
    {info&&<button onClick={()=>setInfo('')} style={{position:'absolute',top:6,left:65,right:6,background:'#162331',color:'white',padding:6}}>{info}</button>}
    </div>
    <div style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) minmax(38px,52px) auto',
      alignItems:'center',gap:5,flexShrink:0,borderTop:'1px solid #354050'}}>
      <ChartPicker label="Listed assets" options={[...assetOptions.keys()]} value={alert.symbol}
        onChange={symbol=>{
          if (symbol===alert.symbol) return
          reset()
          if (!/^[A-Z0-9]+USDT$/.test(symbol)) setLive(false)
          onAssetChange?.(assetOptions.get(symbol))
        }}/>
      <ChartPicker label="Timeframes" options={Object.keys(intervals)} value={tf}
        onChange={next=>{if(next!==tf){reset();setTf(next)}}}/>
      <div style={{...row,justifyContent:'flex-end',gap:3}}>{['%','log'].map(m=>button(m,()=>{setMode(mode===m?'price':m);setBounds(null)},mode===m))}{button('Auto',()=>{setBounds(null);editRsi({scale:'auto'})},!bounds&&!rsiBounds&&(!rsi.visible||rsi.scale==='auto'))}</div>
    </div>
    {live&&<small style={{fontSize:10,color:'#aebdca'}}>Bybit · Last trade</small>}
  </section>
  return live?createPortal(content,document.body):content
}