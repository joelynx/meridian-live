import test from 'node:test'
import assert from 'node:assert/strict'
import { createChart } from '../src/web/index.ts'

function mockBrowser(t) {
  const frames=new Map(), timers=new Map(), observers=new Set(), listeners=new Set()
  let next=1, drew=0
  const labels=[]
  const context = new Proxy({}, {get(_,key){return value=>{drew++; if(key==='fillText') labels.push(value)}}})
  class Element extends EventTarget {
    style={}
    children=[]
    clientWidth=940
    clientHeight=560
    setAttribute(){}
    setPointerCapture(){}
    getBoundingClientRect(){return {left:0,top:0}}
    addEventListener(name,cb,opts) {
      super.addEventListener(name,cb,opts)
      const registration={name,cb}
      listeners.add(registration)
      opts.signal.addEventListener('abort',()=>listeners.delete(registration))
    }
    trigger(type,opts={}) {
      const event=new Event(type)
      Object.assign(event,{clientX:380,clientY:210,button:0,pointerId:1,pointerType:'mouse',...opts})
      this.dispatchEvent(event)
    }
    appendChild(el){this.children.push(el);el.parent=this}
    remove(){this.parent.children=this.parent.children.filter(c=>c!==this)}
    getContext(){return context}
  }
  const globals={
    window:{devicePixelRatio:2,setTimeout(fn){timers.set(++next,fn);return next},clearTimeout(id){timers.delete(id)}},
    document:{createElement(){return new Element()}},
    ResizeObserver:class{observe(){observers.add(this)} disconnect(){observers.delete(this)}},
    requestAnimationFrame(fn){frames.set(++next,fn);return next},
    cancelAnimationFrame(id){frames.delete(id)}
  }
  Object.assign(globalThis,globals)
  t.after(()=>Object.keys(globals).forEach(k=>delete globalThis[k]))
  return {
    frames,timers,listeners,observers,labels,container:new Element(),
    draw(){labels.length=0;for(const [id,fn] of [...frames]){frames.delete(id);fn(performance.now())} return drew}
  }
}
function audit(obj,seen=new Set()) {
  if(!obj || typeof obj!=='object' || seen.has(obj)) return
  seen.add(obj)
  assert.equal(ArrayBuffer.isView(obj),false)
  if(Array.isArray(obj)) assert.ok(obj.length<=2)
  for(const value of Object.values(obj)) audit(value,seen)
}
const bars=Array.from({length:250},(_,i)=>({time:i*60,open:100,high:102,low:99,close:101}))
test('outage markers survive partial repair, clear on replacement and disappear after backfill',t=>{
  const env=mockBrowser(t), chart=createChart(env.container)
  const hole=[bars[0],bars[4]]
  chart.setHistory(hole)
  chart.markOutage(60,240)
  env.draw()
  assert.ok(env.labels.includes('OUTAGE'))
  chart.setHistory([bars[1]],{merge:true})
  env.draw()
  assert.ok(env.labels.includes('OUTAGE'))
  chart.setHistory(hole,{merge:false})
  env.draw()
  assert.ok(env.labels.includes('GAP') && !env.labels.includes('OUTAGE'))
  chart.markOutage(60,240)
  chart.setHistory(bars.slice(1,4),{merge:true})
  env.draw()
  assert.equal(chart.getDiagnostics().gaps,0)
  assert.ok(!env.labels.includes('OUTAGE') && !env.labels.includes('GAP'))
  chart.destroy()
})
test('live edge follows the newest candle center, independent of auto-follow or a pin',t=>{
  const env=mockBrowser(t), chart=createChart(env.container,{visibleBars:100})
  const edge=()=>chart.getDiagnostics().atLiveEdge
  assert.equal(edge(),true)
  chart.setHistory(bars)
  chart.setPin(bars.at(-10).time)
  assert.equal(edge(),true)
  chart.clearPin()
  chart.panBy(20)
  assert.equal(edge(),false)
  chart.pushTick({timestamp:15000,price:105})
  assert.equal(edge(),false)
  chart.panBy(-40)
  assert.equal(edge(),true)
  chart.panBy(150)
  assert.equal(edge(),false)
  chart.goLive()
  assert.equal(edge(),true)
  chart.panBy(150)
  chart.setHistory(bars)
  assert.equal(edge(),true)
  chart.destroy()
})
test('50 mounts audit globals, DOM, subscriptions, captures, pending touch timers and frames',t=>{
  const env=mockBrowser(t), globals=Reflect.ownKeys(globalThis)
  for(let i=0;i<50;i++){
    const chart=createChart(env.container)
    chart.setHistory(bars)
    chart.subscribe(()=>{})
    assert.ok(env.draw()>0)
    const root=env.container.children[0], layers=[...root.children]
    assert.equal(layers.length,2)
    assert.ok(layers.every(c=>c.width>0 && c.height>0))
    const detach=root.remove.bind(root)
    root.remove=()=>{
      for(const canvas of layers) {
        assert.equal(canvas.width,0)
        assert.equal(canvas.height,0)
      }
      detach()
    }
    const overlay=layers[1]
    overlay.trigger('pointermove')
    overlay.trigger('pointerdown',{pointerType:'touch'})
    const d=chart.getDiagnostics()
    assert.equal(d.activeListeners,env.listeners.size)
    assert.ok(d.activeListeners>=7)
    assert.equal(d.activeTimers,1)
    assert.equal(d.activeRafs,1)
    audit(env.container)
    audit(chart)
    assert.deepEqual(Reflect.ownKeys(globalThis),globals)
    chart.destroy()
    chart.destroy()
    const result=chart.getDiagnostics()
    for(const key of ['activeListeners','activeTimers','activeRafs','observers','subscriptions','bars'])
      assert.equal(result[key],0)
    for(const table of [env.frames,env.timers,env.listeners,env.observers]) assert.equal(table.size,0)
    assert.equal(env.container.children.length,0)
  }
})
test('bezel click unlocks ATR, reveals the chosen side, survives a live quote and releases on navigation',t=>{
  const env=mockBrowser(t), chart=createChart(env.container,{scaleMode:'locked'})
  chart.setHistory(bars)
  chart.addLevel(210)
  chart.addLevel(10)
  env.draw()
  const surface=env.container.children[0].children[1]
  const {plot}=chart.getDiagnostics()
  const events=[]
  chart.subscribe(e=>events.push(e.type))
  const click=clientY=>{
    const point={clientX:plot.left+18,clientY}
    surface.trigger('pointermove',point)
    env.draw()
    assert.equal(surface.style.cursor,'pointer')
    surface.trigger('pointerdown',point)
    surface.trigger('pointerup',point)
    env.draw()
  }
  click(plot.top+10)
  assert.equal(chart.getDiagnostics().scaleMode,'auto')
  assert.ok(events.includes('scale'))
  assert.ok(chart.getDiagnostics().priceRange.high>210)
  chart.pushTick({timestamp:15000,price:104})
  env.draw()
  assert.ok(chart.getDiagnostics().priceRange.high>210)
  click(plot.top+plot.height-10)
  const d=chart.getDiagnostics()
  assert.ok(d.priceRange.low<10 && d.priceRange.high<210)
  assert.equal(d.pinTime,undefined)
  assert.equal(d.levels,2)
  chart.goLive()
  env.draw()
  assert.ok(chart.getDiagnostics().priceRange.low>10)
  chart.destroy()
})
test('Alt-click pins the prior wick across a gap, ignores unseen prices and Escape releases the pin',t=>{
  const env=mockBrowser(t), chart=createChart(env.container,{visibleBars:10})
  const data=Array.from({length:10},(_,i)=>{
    const p=i===2?100:i<7?90:110
    return {time:i*60,open:p,close:p,high:p+1,low:p-1}
  })
  chart.setHistory(data)
  env.draw()
  const canvas=env.container.children[0].children[1]
  const {plot,barSpacing}=chart.getDiagnostics()
  const point={clientX:plot.left+plot.width-barSpacing/2,clientY:plot.top+plot.height/2,altKey:true}
  canvas.trigger('pointermove',point)
  env.draw()
  const ray=chart.getDiagnostics().ray
  assert.deepEqual(ray,{hitTime:120,crossingTime:420,unseen:false})
  ray.hitTime=0
  assert.equal(chart.getDiagnostics().ray.hitTime,120)
  canvas.trigger('pointerdown',point)
  canvas.trigger('pointerup',point)
  assert.equal(chart.getDiagnostics().pinStart,120)
  assert.equal(chart.getDiagnostics().pinTime,150)
  canvas.trigger('keydown',{key:'Escape'})
  assert.equal(chart.getDiagnostics().pinTime,undefined)
  const above={...point,clientY:plot.top+2}
  canvas.trigger('pointerdown',above)
  canvas.trigger('pointerup',above)
  assert.equal(chart.getDiagnostics().pinTime,undefined)
  chart.destroy()
})
test('drop-in API handles clicks, pinch, events, local switching, merges and duplicate prices',t=>{
  const env=mockBrowser(t), chart=createChart(env.container)
  chart.setHistory(bars)
  const events=[]
  const off=chart.subscribe(e=>events.push(e.type))
  env.draw()
  const canvas=env.container.children[0].children[1]
  canvas.trigger('pointerdown')
  canvas.trigger('pointerup')
  const {pinX,pinTime}=chart.getDiagnostics()
  assert.equal(pinX,380)
  for(const frame of ['5m','15m','1h','1m']){
    chart.setTimeframe(frame)
    env.draw()
    assert.equal(chart.getDiagnostics().pinTime,pinTime)
    assert.equal(chart.getDiagnostics().pinX,pinX)
  }
  for(const count of [1,0]) {
    canvas.trigger('pointerdown')
    canvas.trigger('pointerup',{shiftKey:true})
    assert.equal(chart.getDiagnostics().levels,count)
  }
  canvas.trigger('pointerdown',{pointerType:'touch'})
  canvas.trigger('pointerdown',{pointerType:'touch',pointerId:2,clientX:420})
  canvas.trigger('pointermove',{pointerType:'touch',pointerId:2,clientX:430})
  assert.equal(env.timers.size,0)
  chart.pushTick({timestamp:15180,price:105})
  chart.pushTick({timestamp:15180,price:105})
  assert.equal(chart.getDiagnostics().duplicates,1)
  assert.equal(chart.getDiagnostics().gaps,1)
  chart.setHistory([15000,15060,15120].map(time=>({...bars[0],time})),{merge:true})
  assert.equal(chart.getDiagnostics().gaps,0)
  assert.ok(events.includes('tick') && events.includes('pin'))
  off()
  chart.destroy()
})
