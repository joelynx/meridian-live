import { createChart } from '/dist/chart.esm.js'

const $ = id => document.getElementById(id)
const host = $('sandbox')
const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
const epoch = 1704067200
const minute = i => epoch + i * 60
const flat = (i, price = 100) => ({time:minute(i),open:price,high:price+1,low:price-1,close:price})
const fixture = n => Array.from({length:n}, (_,i) => flat(i,100 + Math.sin(i/13)*6 + Math.cos(i/79)*2))

function check(condition, message) {
  if (!condition) throw new Error(message)
}
function equal(actual, expected, label) {
  check(actual === expected, label+' expected '+expected+', received '+actual)
}
function ohlc(b) {
  check(b && b.low <= Math.min(b.open,b.close) && b.high >= Math.max(b.open,b.close),'Invalid OHLC')
}
const resources = ['activeListeners','activeTimers','activeRafs','observers','subscriptions']
async function mounted(options, test) {
  const chart = createChart(host, options)
  try {
    return await test(chart)
  } finally {
    const layers = [...host.querySelectorAll('canvas')]
    chart.destroy()
    equal(layers.length,2,'Canvas layers')
    for (const canvas of layers) {
      equal(canvas.width,0,'Backing width')
      equal(canvas.height,0,'Backing height')
    }
    const d = chart.getDiagnostics()
    for (const key of resources) equal(d[key],0,key)
    equal(host.childNodes.length,0,'Host children')
  }
}

// Send browser input to the accessible surface just as an embedding page would.
function dispatch(type, x, y, options={}) {
  const surface = host.querySelector('[aria-label="Chart interaction"]')
  check(surface,'No interaction surface')
  const rect = surface.getBoundingClientRect()
  const EventClass = type==='wheel' ? WheelEvent : type==='keydown' ? KeyboardEvent : PointerEvent
  surface.dispatchEvent(new EventClass(type,{
    bubbles:true,cancelable:true,pointerId:1,pointerType:'mouse',button:0,
    clientX:rect.left+x,clientY:rect.top+y,...options
  }))
}
function click(x,y,opts) {
  dispatch('pointerdown',x,y,opts)
  dispatch('pointerup',x,y,opts)
}
function midpoint(chart) {
  const {plot} = chart.getDiagnostics()
  return [plot.left+plot.width/2,plot.top+plot.height/2]
}

async function lifecycle() {
  const data = fixture(180)
  for(let i=0; i<50; i++) {
    await mounted({},async chart=>{
      chart.subscribe(()=>{})
      chart.setHistory(data)
      for(let j=0;j<8;j++)chart.pushTick({timestamp:minute(180)+j,price:100+j/10})
      chart.panBy(32)
      chart.zoomBy(1.2)
      chart.resize(host.clientWidth-i%2,host.clientHeight)
      chart.setTimeframe('5m')
      await frame()
      const before = chart.getDiagnostics()
      check(before.paints>0 && before.activeListeners>0 && before.observers===1,'Chart did not mount')
      equal(before.frame,'5m','Frame')
      equal(before.bars,37,'Aggregated count')
      const [x,y]=midpoint(chart)
      dispatch('pointerdown',x,y,{pointerType:'touch'})
      chart.pushTick({timestamp:minute(180)+10,price:101})
      const active=chart.getDiagnostics()
      equal(active.activeTimers,1,'Long press timer')
      equal(active.activeRafs,1,'Pending frame')
    })
    $('cycles').textContent=(i+1)+' / 50'
  }
  $('residual').textContent='0'
  return '50 mid-hold destroys · 100 canvases released'
}

function adversarial(chart) {
  let last, updates=0
  chart.subscribe(event=>{
    if(event.last) {last=event.last; ohlc(last)}
    if(event.type==='tick') updates++
  })
  chart.setHistory([flat(0)])
  const send=(second,price)=>chart.pushTick({timestamp:minute(4)+second,price})
  send(50,103)
  send(20,110)
  send(2,98)
  send(40,91)
  for(let j=0;j<100;j++) send(20,110)
  equal(updates,4,'Unique tick count')
  equal(chart.getDiagnostics().duplicates,100,'Duplicate count')
  equal(chart.getDiagnostics().gaps,1,'Missing interval span')
  equal(chart.getDiagnostics().bars,2,'Bars before repair')
  equal([last.open,last.high,last.low,last.close].join(','),'98,110,91,103','Reordered OHLC')
  chart.setHistory([flat(3),flat(2),flat(1),flat(1)],{merge:true})
  equal(chart.getDiagnostics().gaps,0,'Gaps after merge')
  equal(chart.getDiagnostics().bars,5,'Bars after merge')
  chart.setTimeframe('5m')
  equal([last.open,last.high,last.low,last.close].join(','),'100,110,91,103','Rolled OHLC')
  return '100 duplicates rejected · 3 missing minutes restored'
}

async function precision(chart) {
  chart.setHistory(Array.from({length:100},(_,i)=>{
    const p=1.08425+(i%3)*0.00001
    return {time:minute(i),open:p,high:p+0.00005,low:p-0.00005,close:p}
  }))
  await frame()
  equal(chart.getDiagnostics().lastPriceLabel,'1.08425','EUR/USD')
  chart.pushTick({timestamp:minute(99)+15,price:1.08426})
  await frame()
  equal(chart.getDiagnostics().lastPriceLabel,'1.08426','One pipette update')
  return 'EUR/USD · 1.08425 → 1.08426'
}

async function pin(chart) {
  chart.setHistory(fixture(600))
  const time=minute(582)+17.25
  chart.setPin(time)
  const x=chart.getDiagnostics().pinX
  check(Number.isFinite(x),'No pin')
  for(const tf of ['5m','15m','1h','1m']) {
    chart.setTimeframe(tf)
    await frame()
    const d=chart.getDiagnostics()
    equal(d.frame,tf,'Timeframe')
    equal(d.pinX,x,'Pin X')
    equal(d.pinTime,time,'Pin instant')
  }
  return '1m → 5m → 15m → 1h → 1m · 0 px drift'
}

async function ray(chart) {
  const data=Array.from({length:10},(_,i)=>flat(i,i===2?100:i<7?90:110))
  chart.setHistory(data)
  await frame()
  const {plot,barSpacing}=chart.getDiagnostics()
  const x=plot.left+plot.width-barSpacing/2, y=plot.top+plot.height/2
  dispatch('pointermove',x,y)
  await frame()
  const hit=chart.getDiagnostics().ray
  equal(hit?.hitTime,minute(2),'Most recent trade')
  equal(hit?.crossingTime,minute(7),'Gap crossing')
  click(x,y,{altKey:true})
  equal(chart.getDiagnostics().pinStart,minute(2),'Alt-click target')
  chart.clearPin()
  dispatch('pointermove',x,plot.top+3)
  await frame()
  const unseen=chart.getDiagnostics().ray
  equal(unseen?.unseen,true,'Unseen price')
  equal(unseen.hitTime,undefined,'Stale ray')
  return 'Exact hit, gap crossing, Alt+click and unseen price'
}

async function stress(chart) {
  const rows=fixture(100000)
  const begin=performance.now()
  chart.setHistory(rows)
  await frame()
  const build=performance.now()-begin
  const initial=chart.getDiagnostics()
  equal(initial.bars,100000,'Stress size')
  chart.setPin(minute(99000))
  const x=chart.getDiagnostics().pinX
  const intervals=[]
  let last=await frame()
  for(let i=0;i<60;i++){
    chart.panBy(initial.barSpacing*1600)
    const now=await frame()
    intervals.push(now-last)
    last=now
  }
  const d=chart.getDiagnostics()
  check(d.paints-initial.paints>=60 && d.pinX>x+initial.plot.width*45,'Pan did not traverse history')
  const fps=60000/intervals.reduce((a,b)=>a+b,0)
  const p95=intervals.sort((a,b)=>a-b)[56]
  $('fps').textContent=fps.toFixed(1)+' FPS'
  $('p95').textContent=p95.toFixed(1)+' ms'
  const message=build.toFixed(1)+' ms load · '+fps.toFixed(1)+' FPS · p95 '+p95.toFixed(1)+' ms'
  check(fps>=30 && p95<=50,message)
  return message
}

async function gestures(chart) {
  chart.setHistory(fixture(300))
  await frame()
  const [x,y]=midpoint(chart), read=()=>chart.getDiagnostics()
  click(x,y)
  equal(read().pinX,x,'Mouse pin')
  dispatch('pointerdown',x,y)
  dispatch('pointermove',x+25,y)
  dispatch('pointerup',x+25,y)
  equal(read().pinX,x+25,'Mouse drag')
  const original=read().barSpacing
  dispatch('wheel',x,y,{deltaY:-120})
  check(read().barSpacing>original,'Wheel did not zoom')
  dispatch('keydown',x,y,{key:'Escape'})
  equal(read().pinTime,undefined,'Escape release')
  const finger={pointerType:'touch'}, second={pointerType:'touch',pointerId:2}
  const spacing=read().barSpacing
  dispatch('pointerdown',x-35,y,finger)
  dispatch('pointerdown',x+35,y,second)
  dispatch('pointermove',x+70,y,second)
  check(read().barSpacing>spacing,'Pinch did not zoom')
  equal(read().activeTimers,0,'Pinch cancelled hold')
  dispatch('pointerup',x+70,y,second)
  dispatch('pointerup',x-35,y,finger)
  dispatch('pointerdown',x,y,finger)
  await new Promise(resolve=>setTimeout(resolve,460))
  dispatch('pointermove',x+15,y,finger)
  await frame()
  check(read().ray,'Long press did not inspect')
  dispatch('pointerup',x+15,y,finger)
  equal(read().pinTime,undefined,'Long press became click')
  chart.setHistory(Array.from({length:120},(_,i)=>flat(i)))
  chart.setScaleMode('locked')
  chart.addLevel(150)
  await frame()
  check(read().priceRange.high<150,'Level should be above the locked range')
  const {plot}=read()
  click(plot.left+18,plot.top+10)
  await frame()
  equal(read().scaleMode,'auto','Bezel unlock')
  check(read().priceRange.high>150,'Bezel did not reveal level')
  chart.pushTick({timestamp:minute(120),price:50})
  await frame()
  const range=read().priceRange
  check(range.low<50 && range.high>150,'Spike or selected level clipped')
  return 'Drag, wheel, Escape, pinch, hold and bezel reveal'
}

async function hygiene(chart) {
  chart.setHistory(fixture(4096))
  await frame()
  for(const target of [window,chart,...document.querySelectorAll('*')]) {
    for(const key of Reflect.ownKeys(target)){
      const value=Object.getOwnPropertyDescriptor(target,key)?.value
      const numeric=ArrayBuffer.isView(value) && value.length>=100
      const rows=Array.isArray(value) && value.length>=100 &&
        (typeof value[0]==='number' || typeof value[0]?.close==='number')
      check(!numeric && !rows,'Exposed array on '+String(key))
    }
  }
  return 'No raw arrays on chart, DOM or window'
}

const tests = [
  ['Lifecycle and cleanup',lifecycle],
  ['Adversarial stream',()=>mounted({},adversarial)],
  ['FX price precision',()=>mounted({},precision)],
  ['Chrono-Pin round trip',()=>mounted({},pin)],
  ['Price Memory Ray',()=>mounted({visibleBars:10},ray)],
  ['100k-bar pan',()=>mounted({visibleBars:2000},stress)],
  ['Pointer and keyboard input',()=>mounted({},gestures)],
  ['Data hygiene',()=>mounted({},hygiene)]
]
const items=tests.map(([title],i)=>{
  const li=document.createElement('li')
  li.innerHTML='<span>'+String(i+1).padStart(2,'0')+'</span><div><b>'+title+'</b><small>Waiting</small></div><strong>—</strong>'
  $('checks').appendChild(li)
  return li
})
function result(i,state,detail) {
  const li=items[i]
  li.dataset.state=state
  li.querySelector('strong').textContent=state||'—'
  li.querySelector('small').textContent=detail
}
async function run(){
  if($('run').disabled) return
  $('run').disabled=true
  $('report').hidden=true
  host.hidden=false
  $('banner').textContent=document.title='Running 0/8'
  $('banner').dataset.state=''
  $('progress').value=0
  $('elapsed').textContent='0 / 8'
  for(const id of ['cycles','residual','fps','p95']) $(id).textContent='—'
  items.forEach((_,i)=>result(i,'','Waiting'))
  const begin=performance.now()
  let passed=0
  for(const [i,[name,test]] of tests.entries()) {
    $('phase').textContent=name
    result(i,'RUN','Checking…')
    try {
      const message=await test()
      result(i,'PASS',message)
      passed++
    } catch (error) {
      result(i,'FAIL',error.message)
    }
    $('progress').value=i+1
    $('elapsed').textContent=(i+1)+' / 8'
    $('banner').textContent='Running '+(i+1)+'/8'
  }
  const outcome=passed===tests.length?'PASS':'FAIL'
  $('banner').dataset.state=outcome
  $('banner').textContent=document.title=outcome+' '+passed+'/8'
  $('elapsed').textContent=((performance.now()-begin)/1000).toFixed(2)+' s'
  host.hidden=true
  $('report').hidden=false
  $('note').textContent='Each check used its own chart and synthetic inputs. Timing reflects this browser session.'
  $('phase').textContent='Run summary'
  $('run').textContent='Run again'
  $('run').disabled=false
}
$('run').addEventListener('click',run)
if(new URLSearchParams(location.search).get('run')==='1') void run()
