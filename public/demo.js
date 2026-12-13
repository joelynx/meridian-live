import { createChart } from '/dist/chart.esm.js'
import { connect } from '/dist/feed.js'
import { extend } from './dataset.js'

const $=id=>document.getElementById(id)
const format=n=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const featureButtons=[...document.querySelectorAll('[data-feature]')]
const frameButtons=[...$('frames').querySelectorAll('button')]
const features={ray:true,pin:true,caliper:true,bezel:true}
let chart, feed, frame='1m', scaleMode='auto', bars=[], job, streamState
let unread=0, outageStart
function setUnread(count) {
  if(unread===count) return
  unread=count
  $('latestText').textContent=count?'Latest (+'+count+')':'Latest'
}
function endOutage() {
  if(outageStart===undefined) return
  const nowSec=Date.now()/1000
  if(nowSec>outageStart) chart.markOutage(outageStart,nowSec)
  outageStart=undefined
}
function stats(lastPrice) {
  if(!bars.length) return
  const latest=bars.at(-1), since=latest.time-86400
  let hi=lastPrice,lo=lastPrice,first=latest.open
  for(let i=bars.length-1;i>=0 && bars[i].time>since;--i){
    const b=bars[i]
    hi=Math.max(hi,b.high)
    lo=Math.min(lo,b.low)
    first=b.open
  }
  const change=100*(lastPrice/first-1)
  $('change').textContent=(change>=0?'↗ +':'↘ ')+change.toFixed(2)+'%  24h'
  $('change').className=change>=0?'positive':'negative'
  $('high').textContent=format(hi)
  $('low').textContent=format(lo)
  $('meter').style.left=100*(lastPrice-lo)/(hi-lo||1)+'%'
}
function summary(){
  const d=chart.getDiagnostics()
  scaleMode=d.scaleMode
  $('scale').setAttribute('aria-pressed',scaleMode==='locked')
  $('summary').textContent=d.bars.toLocaleString('en-US')+' bars · '+d.gaps+(d.gaps===1?' gap':' gaps')
  $('pinstatus').textContent=d.pinTime===undefined?'No pin':'Pin '+new Date(d.pinTime*1000).toISOString().slice(11,19)
  $('pinstatus').classList.toggle('active',d.pinTime!==undefined)
}
function mount(){
  chart=createChart($('chart'),{features,timeframe:frame,scaleMode})
  chart.subscribe(({type,last})=>{
    if(type==='paint'){
      const {lastPriceLabel,atLiveEdge}=chart.getDiagnostics()
      if(atLiveEdge) setUnread(0)
      const label=lastPriceLabel ?? '—'
      if($('price').textContent!==label) $('price').textContent=label
      return
    }
    if(last && (type==='tick' || type==='history' || type==='bar')){
      if(bars.length && streamState!=='simulation') bars.at(-1).close=last.close
      stats(last.close)
    }
    summary()
  })
  if(bars.length) chart.setHistory(bars)
  summary()
}
function status(s){
  if((s==='reconnecting' || s==='offline') && bars.length && streamState!=='replay') {
    outageStart ??= Date.now()/1000
  }
  if(s==='live') endOutage()
  if(s==='simulation' || s==='replay') outageStart=undefined
  streamState=s
  $('stream').dataset.status=s
  $('stream').lastElementChild.textContent=s[0].toUpperCase()+s.slice(1)
  $('provider').textContent=s==='replay'?'Synthetic replay':s==='simulation'?'Harness data':'Twelve Data'
}
function load(){
  clearTimeout(job)
  feed?.close()
  outageStart=undefined
  setUnread(0)
  const symbol=$('symbol').value
  const btc=symbol==='BTC/USD'
  $('coin').textContent=btc?'₿':'♦'
  $('coin').className=btc?'':'eth'
  $('pairname').textContent=btc?'Bitcoin / US Dollar':'Ether / US Dollar'
  bars=[]
  chart.setHistory([])
  for(const id of ['price','change','high','low']) $(id).textContent='—'
  feed=connect(symbol,{
    status,
    history(data,merge){
      if(merge) {
        endOutage()
        const map=new Map(bars.map(b=>[b.time,b]))
        for(const b of data) map.set(b.time,b)
        bars=[...map.values()].sort((a,b)=>a.time-b.time)
      } else {
        outageStart=undefined
        setUnread(0)
        bars=data
      }
      chart.setHistory(data,{merge})
    },
    tick(t){
      const b=bars.at(-1)
      if (!b) return
      const time=Math.floor(t.timestamp/60)*60
      if(time>b.time) bars.push({time,open:t.price,high:t.price,low:t.price,close:t.price})
      else if(time===b.time) {
        b.high=Math.max(b.high,t.price)
        b.low=Math.min(b.low,t.price)
      }
      chart.pushTick(t)
      if(time>b.time && !chart.getDiagnostics().atLiveEdge) setUnread(unread+1)
    }
  })
}
function selectFrame(next){
  frame=next
  chart.setTimeframe(frame)
  for(const el of frameButtons) el.setAttribute('aria-pressed',String(el.textContent===frame))
}
for(const el of frameButtons) el.onclick=()=>selectFrame(el.textContent)
for(const el of featureButtons){
  el.setAttribute('aria-pressed','true')
  el.onclick=()=>{
    const name=el.dataset.feature
    features[name]=!features[name]
    el.setAttribute('aria-pressed',features[name])
    chart.setFeatures(features)
  }
}
$('scale').onclick=()=>chart.setScaleMode(scaleMode==='auto'?'locked':'auto')
$('symbol').onchange=load
$('stream').onclick=()=>streamState==='live'?feed.reconnect():load()
$('full').onclick=()=>$('panel').classList.toggle('expanded')
$('latest').onclick=()=>{setUnread(0);chart.goLive()}
$('plus').onclick=()=>chart.zoomBy(1.3)
$('minus').onclick=()=>chart.zoomBy(1/1.3)
$('harness').onclick=()=>$('drawer').showModal()
$('close').onclick=()=>$('drawer').close()
$('drawer').onclick=e=>{if(e.target===$('drawer') && e.clientX<$('drawer').getBoundingClientRect().left) $('drawer').close()}
$('restore').onclick=()=>{load();$('drawer').close();$('log').textContent='Ready'}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && !$('drawer').open) {
    $('panel').classList.remove('expanded')
    if(e.target.tagName!=='CANVAS') chart.clearPin()
  }
})
const log=msg=>{$('log').textContent=msg}
$('scenarios').onclick=e=>{
  const action=e.target.dataset.run
  if(!action) return
  if(bars.length<6) return log('Waiting for history…')
  clearTimeout(job)
  setUnread(0)
  if(action==='mount') {
    chart.destroy()
    const d=chart.getDiagnostics()
    mount()
    return log('After destroy()\nlisteners: '+d.activeListeners+', timers: '+d.activeTimers+', rAF: '+d.activeRafs+
      '\nobservers: '+d.observers+'\nRemounted · '+chart.getDiagnostics().bars.toLocaleString('en-US')+' bars')
  }
  feed.close()
  status('simulation')
  selectFrame('1m')
  chart.setHistory(bars)
  const last=bars.at(-1)
  if(action==='gap'){
    // Keep the missing minutes visible even when the drawer fills a phone screen.
    const {plot,barSpacing}=chart.getDiagnostics()
    const offset=Math.min(60,Math.max(4,Math.floor(plot.width*0.7/barSpacing)))
    const from=Math.max(1,bars.length-offset)
    if(plot.width<500 && $('drawer').open) $('drawer').close()
    chart.setHistory(bars.slice(0,from))
    for(const b of bars.slice(from+3)) chart.pushBar(b)
    chart.markOutage(bars[from].time,bars[from+3].time)
    log('Disconnected · skipped 3 minutes\nOpen gaps: '+chart.getDiagnostics().gaps+'\nBackfilling in 3 seconds…')
    job=setTimeout(()=>{
      chart.setHistory(bars.slice(from,from+3),{merge:true})
      log('Merged 3 missing bars\nOpen gaps: '+chart.getDiagnostics().gaps+'\nResuming stream…')
      load()
    },3000)
  } else if(action==='dup') {
    const tick={timestamp:last.time+30,price:last.close}
    for(let i=0;i<501;i++)chart.pushTick(tick)
    log('501 identical ticks\nDuplicates dropped: '+chart.getDiagnostics().duplicates+'\nBars: '+chart.getDiagnostics().bars)
  } else if(action==='storm') {
    for(let i=0;i<500;i++){
      const b=bars[bars.length-1-(i*37%Math.min(100,bars.length))]
      chart.pushTick({timestamp:b.time+((i*17)%60),price:i%2?b.high:b.low})
    }
    log('500 ticks in shuffled time order\nBars: '+chart.getDiagnostics().bars+'\nGaps: '+chart.getDiagnostics().gaps)
  } else if(action==='stress'){
    const data=extend(bars.slice(-5000))
    const start=performance.now()
    chart.setHistory(data)
    chart.zoomBy(0.00001)
    chart.goLive()
    const off=chart.subscribe(({type})=>{
      if(type!=='paint') return
      off()
      log('100,000 bars · extended returns\nSet + first frame: '+(performance.now()-start).toFixed(1)+' ms\nScroll to inspect the series')
    })
  }
}
function clock(){$('clock').textContent=new Date().toISOString().slice(11,19)+' UTC'}
clock()
const timer=setInterval(clock,1000)
mount()
load()
window.addEventListener('pagehide',()=>{feed.close();clearInterval(timer);clearTimeout(job);chart.destroy()},{once:true})
window.addEventListener('pageshow',e=>{if(e.persisted) location.reload()})
