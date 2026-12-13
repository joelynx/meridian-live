import test from 'node:test'
import assert from 'node:assert/strict'
import { bucket, createStore } from '../src/core/SeriesStore.ts'
import { createAggregator, rollup } from '../src/core/Aggregator.ts'
import { viewport, scaleEngine, volatility } from '../src/core/ScaleEngine.ts'
import { createScene } from '../src/core/SceneBuilder.ts'

const bar = (time, price=100, volume=NaN) =>
  ({ time, open: price, high:price+2, low:price-1, close:price+1, volume })
const rows = store => Array.from({length:store.length},(_,i)=>store.at(i))
function random(seed) {
  return () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0) / 2**32)
}
test('10,000 shuffled quotes with distinct timestamps, duplicates, gaps and deterministic replay', () => {
  const rng = random(4730), ticks = [], buckets = new Map(), used = new Set()
  for (let i = 0; i < 10000; i++) {
    let tick = ticks[i-1]
    if (!i || i%7!==0) {
      let ts
      do { ts = Math.floor(rng() * 60 * 300) } while (used.has(ts))
      used.add(ts)
      if (ts >= 60 * 100) ts += 180
      tick = {timestamp:ts,price:Math.floor(1e4*rng())}
    }
    ticks.push(tick)
    const t = tick.timestamp - tick.timestamp % 60
    if (!buckets.has(t)) buckets.set(t,[])
    buckets.get(t).push(tick)
  }
  const model = [...buckets].sort(([a],[b])=>a-b).map(([time,quotes])=>{
    quotes.sort((a,b)=>a.timestamp-b.timestamp)
    const p = quotes.map(q=>q.price)
    return {time,open:p[0],close:p.at(-1),low:Math.min(...p),high:Math.max(...p),volume:NaN}
  })
  const agg = createAggregator(), a=agg.base, reverse = createStore()
  const partial = agg.view('5m')
  for (const tick of ticks) agg.tick(tick)
  for (const tick of ticks.toReversed()) reverse.ingestTick(tick)
  assert.deepEqual(rows(a),model)
  assert.deepEqual(rows(reverse),model)
  assert.deepEqual(rows(partial),rollup(reverse,300))
  assert.deepEqual(a.gaps,[{from:6000,to:6180}])
  const version = a.version
  for (const tick of ticks) assert.equal(agg.tick(tick),false)
  assert.equal(a.version,version)
  const reconnect = [bar(6180),bar(6120),bar(6060),bar(6000),bar(6000)]
  agg.history(reconnect,false)
  reverse.mergeHistory(reconnect)
  assert.deepEqual(rows(a),rows(reverse))
  assert.deepEqual(a.gaps,[])
  assert.equal(a.length,303)
  for (const f of ['1m','5m','15m','1h','4h']) {
    const data = agg.view(f)
    for (const [i,b] of rows(data).entries()) {
      assert.ok(b.low<=Math.min(b.open,b.close) && b.high>=Math.max(b.open,b.close))
      if (i) assert.ok(b.time>data.at(i-1).time)
      assert.ok(Number.isNaN(b.volume))
    }
  }
})
test('Twelve Data minute-stamped quotes preserve the open and follow price returns in arrival order',()=>{
  const agg=createAggregator(), minute=1704067200
  const send=(price,timestamp=minute)=>agg.tick({timestamp,price})
  const five=agg.view('5m')
  for(const price of [100,105,98,100]){
    assert.equal(send(price),true)
    assert.equal(agg.base.at(0).open,100)
    assert.equal(agg.base.at(0).close,price)
    assert.equal(five.at(0).close,price)
  }
  const version=agg.base.version
  assert.equal(send(100),false)
  assert.equal(send(100),false)
  assert.equal(agg.base.version,version)
  assert.deepEqual(agg.base.at(0),{time:minute,open:100,high:105,low:98,close:100,volume:NaN})

  assert.equal(send(103,minute+60),true)
  assert.equal(send(110,minute),true)
  assert.equal(send(91,minute),true)
  assert.equal(send(110,minute),false)
  assert.deepEqual(agg.base.at(0),{time:minute,open:100,high:110,low:91,close:100,volume:NaN})
  assert.equal(agg.base.at(1).close,103)
  assert.equal(five.at(0).close,103)
})
test('a newer timestamp at the same price advances ordering, older quotes can only correct open and wicks',()=>{
  const s=createStore()
  const send=(timestamp,price)=>s.ingestTick({timestamp,price})
  assert.equal(send(75,100),true)
  assert.equal(send(95,100),true)
  assert.equal(send(85,120),true)
  assert.equal(send(85,120),false)
  assert.equal(send(70,98),true)
  assert.equal(send(70,90),true)
  assert.equal(send(75,100),false)
  assert.deepEqual(s.at(0),{time:60,open:98,high:120,low:90,close:100,volume:NaN})
})
test('history is copied, validated atomically, time-floored, volume optional, and rolled up on UTC boundaries',()=>{
  const a=createAggregator()
  const input = [bar(301,98,5),bar(240,99,4),bar(180,100,3)]
  a.history(input)
  input[0].high=123456
  assert.deepEqual(rows(a.view('5m')),[
    {time:0,open:100,high:102,low:98,close:100,volume:7},bar(300,98,5)])
  assert.throws(()=>a.history([bar(0),{...bar(60),high:90}]))
  assert.throws(()=>a.tick({timestamp:1,price:Infinity}))
  assert.equal(a.base.length,3)
  a.tick({timestamp:325,price:130})
  a.tick({timestamp:315,price:83})
  assert.deepEqual(a.view('5m').at(1),{time:300,open:98,high:130,low:83,close:130,volume:5})
  a.bar(bar(120))
  assert.ok(Number.isNaN(a.view('5m').at(0).volume))
  assert.equal(bucket(119,60),60)
  assert.ok(Object.values(a.base).every(v=>!ArrayBuffer.isView(v)))
})
test('pin keeps exact original time, subspan and X through 1000 round trips',()=>{
  const data=createStore(), v=viewport(904,60,9.3)
  data.mergeHistory(Array.from({length:1000},(_,i)=>bar(1700000040+i*60)))
  v.anchor(data.at(0).time,0)
  const x=423.731, pin=v.pinAt(data,x)
  assert.ok(pin.fraction>0 && pin.fraction<1)
  for(let j=0;j<1000;j++) for(const step of [900,3600,60]){
    v.hop(step,pin)
    assert.equal(v.x(pin.time),x)
    assert.equal(v.time(x),pin.time)
  }
  const anchor = v.time(300)
  v.zoom(1.42,300)
  assert.equal(v.time(300),anchor)
  assert.deepEqual(viewport(120,60,10).window(createStore()),{a:0,b:0,left:0,right:720})
})
test('last-seen search distinguishes a wick touch, gap across price and unseen',()=>{
  const s=createStore()
  s.mergeHistory([bar(0),bar(60,101),bar(180,109),bar(240,110)])
  assert.deepEqual(s.lastSeen(2,102),{index:1,kind:'hit'})
  assert.deepEqual(s.lastSeen(3,105),{index:2,kind:'gap'})
  assert.deepEqual(s.lastSeen(4,111),{index:3,kind:'hit'})
  assert.deepEqual(s.lastSeen(4,113),{index:-1,kind:'unseen'})
  assert.deepEqual(s.gaps,[{from:120,to:180}])
  assert.equal(s.lastSeen(0,100).index,-1)
})
test('100k bars retain extremes, opening and closing prices within a viewport budget',()=>{
  const s=createStore(), v=viewport(1000,60,0.01)
  s.mergeHistory(Array.from({length:100000},(_,i)=>bar(i*60,i===12778?9999:i===77111?1:100)))
  const {a,b}=v.window(s)
  const bins=s.bins(a,b,0.01/60,0)
  assert.ok(bins.length<=1001)
  assert.equal(Math.min(...bins.map(b=>b.low)),0)
  assert.equal(Math.max(...bins.map(b=>b.high)),10001)
  assert.equal(bins[0].open,100)
  assert.equal(bins.at(-1).close,101)
  assert.deepEqual(s.range(),{high:10001,low:0})
  assert.equal(volatility(s).atr,3)
  v.zoom(1000,0)
  v.pan(-40)
  assert.deepEqual(v.window(s),{a:3,b:105,left:240,right:6240})
})
test('critically damped scale suppresses jitter, converges and preserves locked ATR height',()=>{
  const s=scaleEngine()
  s.update(90,110,440,3,'auto',0,true)
  const y=s.y(106)
  assert.equal(s.price(y),106)
  assert.equal(s.update(90,110.01,440,3,'auto',0.016),false)
  assert.equal(s.y(106),y)
  let last = s.span
  for(let i=0;i<180;i++){
    s.update(80,120,440,3,'auto',1/60)
    assert.ok(s.span>=last && s.span<=52.801)
    last=s.span
  }
  s.update(80,120,440,3,'locked',0,true)
  assert.ok(Math.abs(s.y(100)-s.y(103)-14)<1e-10)
})
test('auto scale expands on the first spike frame, retains the opposite edge and eases contraction',()=>{
  const s=scaleEngine()
  s.update(99,101,400,1,'auto',0,true)
  const low=s.price(400), high=s.price(0)
  s.update(99,high+0.001,400,1,'auto',0)
  assert.ok(s.price(0)>high+0.001 && s.price(400)<=low)
  s.update(55,104,400,1,'auto',0)
  assert.ok(s.y(55)<400 && s.y(104)>0)
  const wide=s.span
  s.update(99,101,400,1,'auto',1/60)
  assert.ok(s.span<wide && s.span>wide*0.95)
  // A second spike reverses a moving spring. No subsequent frame may clip it.
  const spike=s.price(0)+5
  for(let i=0;i<150;i++){
    s.update(99,spike,400,1,'auto',1/60)
    assert.ok(s.y(spike)>=0 && s.y(99)<=400)
  }
  s.update(99,101,400,1,'locked',0,true)
  s.update(50,150,400,1,'locked',1/60)
  assert.equal(s.span,400/14)
  assert.ok(s.y(150)<0 && s.y(50)>400)
})
test('portable scene emits only explicit primitives, integer ARGB and finite coordinates',()=>{
  const scene=createScene(), s=createStore()
  s.mergeHistory([bar(0),bar(60),bar(240),bar(300),bar(360,192)])
  scene.resize(860,440)
  scene.prepare(s,s,0,true)
  const out=[...scene.base(),...scene.overlay({x:75,y:220})]
  assert.ok(out.some(c=>c.text==='GAP'))
  assert.ok(out.some(c=>c.layer==='overlay' && c.kind==='line'))
  for(const c of out) {
    assert.ok(['line','circle','rect','text'].includes(c.kind))
    assert.ok(Number.isInteger(c.color) && c.color>=0 && c.color<=0xffffffff)
    assert.ok(Object.values(c).filter(x=>typeof x==='number').every(Number.isFinite))
  }
})
