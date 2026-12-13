import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { createStore } from '../src/core/SeriesStore.ts'
import { createAggregator } from '../src/core/Aggregator.ts'
import { createScene } from '../src/core/SceneBuilder.ts'
import { extend } from '../public/dataset.js'
import { replay } from '../server.mjs'

const bar=(time,open,close,volume)=>({time,open,close,high:Math.max(open,close)+1,low:Math.min(open,close)-1,volume})
test('only gaps overlapping a client outage have rose bands, dashed edges and OUTAGE labels',()=>{
  const s=createStore(), scene=createScene(30)
  s.mergeHistory([0,240,300,480].map(t=>bar(t,100,101)))
  scene.resize(840,500)
  scene.prepare(s,s,0,true)
  // The span overlaps [60,240) and only touches [360,480) at its boundary.
  const commands=scene.base([{from:180,to:360}])
  for(const [name,fill,edge,ink] of [
    ['OUTAGE',0x22f06a78,0x99f06a78,0xfff36779],
    ['GAP',0x16f5bb69,0x88f5bb69,0xfff5bb69]
  ]){
    assert.equal(commands.filter(c=>c.kind==='rect' && c.color===fill).length,1)
    assert.ok(commands.filter(c=>c.kind==='line' && c.color===edge).length>1)
    assert.ok(commands.some(c=>c.kind==='text' && c.text===name && c.color===ink))
  }
  assert.equal(scene.base([{from:240,to:360}]).filter(c=>c.text==='GAP').length,2)
})
test('backfill settles a completed candle, keeps tick wicks and leaves the forming close live',()=>{
  const s=createStore()
  s.ingestTick({timestamp:68,price:120})
  s.ingestTick({timestamp:125,price:107})
  s.mergeHistory([bar(120,104,105),bar(60,101,104)])
  s.ingestTick({timestamp:90,price:121})
  assert.equal(s.at(0).close,104)
  assert.equal(s.at(0).high,121)
  assert.equal(s.at(1).close,107)
  const input=s.at(0)
  input.open=0
  assert.equal(s.at(0).open,101)
})
test('dense pixel bins match an independent scan across a discontinuity at a fractional offset',()=>{
  const rows=Array.from({length:301},(_,i)=>bar((i+(i>90?3:0))*60,i,i+2,i+1))
  const s=createStore()
  s.mergeHistory(rows)
  const expected=new Map(), scale=0.163/60
  for(const b of rows) {
    const pixel=Math.floor((b.time+30-47)*scale)
    const old=expected.get(pixel)
    if(old) {
      old.close=b.close
      old.high=b.high
      old.volume+=b.volume
    } else expected.set(pixel,{...b})
  }
  assert.deepEqual(s.bins(0,s.length,scale,47),[...expected.values()])
  const scene=createScene()
  assert.equal(scene.view.indexAt(s,scene.view.x(91*60)),-1)
  assert.equal(scene.view.indexAt(s,scene.view.indexToX(s,120)),120)
})
test('ray draws both the prior exact trade and a crossing marker, then clears it when disabled',()=>{
  const s=createStore(), scene=createScene(30)
  s.mergeHistory([bar(0,98,100),bar(60,92,93),bar(120,106,107),bar(180,108,109)])
  scene.resize(840,500)
  scene.prepare(s,s,0,true)
  const hover={x:scene.left+scene.view.indexToX(s,3),y:40+scene.scale.y(100)}
  const result=scene.overlay(hover)
  assert.ok(result.some(c=>c.text?.startsWith('last here · 3 bars · 3m ago')))
  assert.ok(result.some(c=>c.kind==='circle' && c.color===0xfff5bb69))
  assert.equal(scene.target.x,scene.left+scene.view.indexToX(s,0))
  scene.features.ray=false
  assert.equal(scene.overlay(hover).filter(c=>c.kind==='circle').length,0)
})
test('bezel tracks levels, shows both directions and hands off to an in-range line',()=>{
  const s=createStore(), scene=createScene()
  s.mergeHistory([bar(0,100,102),bar(60,103,104)])
  scene.resize(800,440)
  scene.prepare(s,s,0,true)
  for(const level of [40,102,200])scene.levels.add(level)
  const labels=scene.base().filter(c=>c.kind==='text').map(c=>c.text)
  // First completed bar has a true range of 4, last close is 104.
  assert.ok(labels.includes('LEVEL +92.31% · 24 ATR'))
  assert.ok(labels.includes('LEVEL -61.54% · 16 ATR'))
  assert.ok(labels.includes('LEVEL  102.000'))
})
test('adaptive price precision follows the current span in axis, last price, OHLC and hover labels',()=>{
  const chart=createScene(), store=createStore()
  chart.resize(860,492)
  const close=1.08425
  for (const [range,decimals] of [[0.001,5],[0.04,4],[0.5,3],[5,2]]) {
    store.mergeHistory([{time:0,open:close,high:close+range/2,low:close-range/2,close}],true)
    chart.prepare(store,store,0,true)
    const label=close.toFixed(decimals)
    const base=chart.base().filter(c=>c.kind==='text')
    const overlay=chart.overlay({x:chart.left+4,y:248}).filter(c=>c.kind==='text')
    assert.equal(chart.lastPriceLabel,label)
    assert.ok(base.some(c=>c.text===label))
    assert.ok(base.filter(c=>c.x>768 && c.y<456).every(c=>c.text.split('.')[1]?.length===decimals))
    assert.ok(overlay.some(c=>c.text===label && c.y===19))
    assert.ok(overlay.some(c=>c.text===label && c.y===248))
  }
})
test('32px caliper clamps both ends during a scale transition but reports the actual height and ratio',()=>{
  const chart=createScene(), store=createStore()
  chart.resize(800,320)
  assert.equal(chart.left,32)
  store.mergeHistory([bar(0,100,100)])
  chart.prepare(store,store,0,true)
  // Off-screen backfill raises the baseline to 20 while visible wicks still fit the old span of 4.
  store.mergeHistory([bar(0,91,109),bar(60,91,109),bar(120,91,109),bar(180,100,100),bar(240,100,100)],true)
  chart.view.anchor(240,0)
  chart.prepare(store,store,0,false)
  const commands=chart.base()
  const bracket=commands.filter(c=>c.kind==='line' && c.x<32)
  assert.equal(bracket.length,7)
  assert.ok(bracket.every(c=>c.y>=54 && c.y<=250 && c.y2>=54 && c.y2<=250))
  assert.ok(bracket.some(c=>c.x===16 && c.y===54 && c.y2===250))
  assert.ok(commands.some(c=>c.text==='1220px' && c.y===275))
  assert.ok(commands.some(c=>c.text==='87.1× STRETCHED'))
  chart.features.caliper=false
  chart.resize(800,320)
  assert.equal(chart.left,7)
})
test('hover marks leading, gapped and forming hours partial, then clears on backfill',()=>{
  const agg=createAggregator(), scene=createScene(60)
  const minutes=Array.from({length:185},(_,i)=>bar(i*60,100,101))
  agg.history(minutes.slice(3).filter(b=>b.time!==75*60))
  scene.resize(840,500)
  scene.view.hop(3600)
  scene.view.anchor(0,0)
  const partial=i=>scene.overlay({x:scene.left+60*i+30,y:250}).some(c=>c.text?.endsWith('(partial)'))
  scene.prepare(agg.view('1h'),agg.base,0,true)
  assert.deepEqual([0,1,2,3].map(partial),[true,true,false,true])
  agg.history([...minutes.slice(0,3),minutes[75]],false)
  scene.prepare(agg.view('1h'),agg.base,0,false)
  assert.deepEqual([0,1,2,3].map(partial),[false,false,false,true])
})
test('perimeter hitboxes follow rendered session, pin and user pills and clear on redraw',()=>{
  const series=createStore(), scene=createScene()
  series.mergeHistory([bar(0,100,180),...Array.from({length:100},(_,i)=>bar((i+1)*60,100,101))])
  scene.resize(1000,460)
  scene.view.anchor(6000,scene.view.width-10)
  scene.setPin({time:30,start:0,duration:60,price:170,fraction:0.5})
  scene.levels.add(220)
  scene.levels.add(60)
  scene.prepare(series,series,0,true)
  const commands=scene.base()
  const pills=commands.filter(c=>c.kind==='text' && c.text.endsWith(' ATR'))
  assert.equal(pills.length,4)
  for(const pill of pills) assert.equal(scene.overBezel(pill),true)
  assert.equal(scene.revealAt({x:scene.left+1,y:50}),false)
  const hit=pills.find(p=>p.text.startsWith('PIN'))
  assert.ok(scene.revealAt(hit))
  scene.prepare(series,series,0,true)
  const next=scene.base()
  assert.ok(next.some(c=>c.text==='PIN  170.00'))
  assert.ok(!next.some(c=>c.text?.startsWith('PIN +')))
  scene.features.bezel=false
  scene.prepare(series,series,0,true)
  scene.base()
  for(const pill of pills) assert.equal(scene.revealAt(pill),false)
})
test('benchmark bootstrap keeps the original 5k intact and all 100k bars ordered',()=>{
  const snapshot=replay('BTC/USD',5000,1700000000)
  const bars=extend(snapshot)
  assert.deepEqual(bars.slice(-5000),snapshot)
  assert.deepEqual(bars.slice(0,5),extend(snapshot).slice(0,5))
  assert.equal(bars.length,100000)
  for(const [i,b] of bars.entries()){
    if(i)assert.equal(b.time-bars[i-1].time,60)
    assert.ok(b.low<=Math.min(b.open,b.close) && b.high>=Math.max(b.open,b.close) && !('volume' in b))
  }
})
test('source boundaries forbid browser drawing in core and providers or competing engines in library code',async()=>{
  for(const folder of ['src/core','src/web','src/feed','public']){
    for(const file of await readdir(folder)){
      if(file==='bench-run.html'||file==='bench-run.js')continue
      const text=await readFile(folder+'/'+file,'utf8')
      assert.doesNotMatch(text,/TWELVE_DATA_API_KEY|[?&]apikey=|ws\.twelvedata\.com|api\.twelvedata\.com/i)
      if(folder!=='public')assert.doesNotMatch(text,/uPlot|lightweight-charts|chart\.js/i)
      if(folder==='src/core')assert.doesNotMatch(text,/measureText|setLineDash|document\.|\bHTMLElement\b|reference lib="dom"/)
    }
  }
})
