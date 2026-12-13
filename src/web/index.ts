import { createAggregator, frames, type Timeframe } from '../core/Aggregator.ts'
import { createScene, type Features, type Point } from '../core/SceneBuilder.ts'
import type { Bar, GapSpan, Tick } from '../core/SeriesStore.ts'
import type { ScaleMode } from '../core/ScaleEngine.ts'
import { renderer } from './CanvasRenderer.ts'
import { inputController } from './InputController.ts'

export type { Bar, Tick, Timeframe, Features, ScaleMode }
export type Options = { timeframe?: Timeframe; features?: Partial<Features>; scaleMode?: ScaleMode; visibleBars?: number }
export type Update = { type:'history'|'tick'|'bar'|'pin'|'timeframe'|'level'|'scale'|'paint'; last?: Bar; pinTime?: number }

export function createChart(container: HTMLElement, options: Options = {}) {
  const data=createAggregator(), scene=createScene(), view=scene.view
  const root=document.createElement('div')
  root.style.cssText='position:relative;width:100%;height:100%;overflow:hidden'
  const layers = (['base','overlay'] as const).map(name=>{
    const canvas=document.createElement('canvas')
    canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;touch-action:none;user-select:none;cursor:crosshair'
    canvas.setAttribute('aria-label',name==='base'?'Price chart':'Chart interaction')
    root.appendChild(canvas)
    return { canvas, ...renderer(canvas) }
  })
  container.appendChild(root)
  let frame=options.timeframe ?? '1m'
  Object.assign(scene.features,options.features)
  scene.setMode(options.scaleMode ?? 'auto')
  view.hop(frames[frame])
  const subs=new Set<(e:Update)=>void>()
  const series=()=>data.view(frame)
  let raf:number|undefined, previous=0, dirty=true, reset=true, dead=false, follow=true
  let pointer: Point|undefined, w=0,h=0, paints=0,duplicates=0
  let outages:GapSpan[]=[]
  function emit(type:Update['type']) {
    if(!subs.size) return
    const s=series()
    const event={type,last:s.length?s.at(s.length-1):undefined,pinTime:scene.pin?.time}
    for(const fn of subs) fn(event)
  }
  function invalidate(base=true) {
    if (dead) return
    dirty ||= base
    if(raf===undefined) raf=requestAnimationFrame(paint)
  }
  function paint(now:number) {
    raf=undefined
    const dt=Math.min(0.05,Math.max(0.001,(now-previous)/1000))
    previous=now
    input.advance(dt)
    if(dirty) {
      const moving=scene.prepare(series(),data.base,dt,reset)
      reset=dirty=false
      layers[0].paint(scene.base(outages))
      if(moving) invalidate()
    }
    layers[1].paint(scene.overlay(pointer))
    layers[1].canvas.style.cursor=pointer && scene.overBezel(pointer)?'pointer':'crosshair'
    paints++
    emit('paint')
  }
  function latest() {
    const s=series()
    return s.length ? s.at(s.length-1).time+view.seconds : 0
  }
  function atLiveEdge() {
    const s=series()
    return !s.length || view.indexToX(s,s.length-1)<=view.width
  }
  function tail() {
    view.anchor(latest(),view.width-(options.visibleBars?0:Math.min(view.width*0.08,65)))
  }
  function bound() {
    const s=series()
    if(!s.length) return
    const first=view.x(s.at(0).time), end=view.x(latest())
    if(end < view.width*0.15) view.pan(view.width*0.15-end)
    else if(first>view.width*0.85) view.pan(view.width*0.85-first)
    follow=!scene.pin && atLiveEdge() && Math.abs(view.x(latest())-view.width)<view.width*0.1
  }
  function resize(width=container.clientWidth,height=container.clientHeight) {
    if(dead) return
    w=Math.max(1,width)
    h=Math.max(1,height)
    for(const layer of layers) layer.resize(w,h)
    scene.resize(w,h)
    if(follow) tail()
    reset=true
    invalidate()
  }
  function clearPin() {
    scene.setPin()
    emit('pin')
    invalidate()
  }
  function pinX(px:number,exactTime?:number) {
    if(!scene.features.pin) return
    const pin=view.pinAt(series(),px,exactTime)
    if(!pin) return
    input.stop()
    scene.setPin(pin)
    follow=false
    emit('pin')
    invalidate()
  }
  function pan(dx:number) {scene.clearReveal(); view.pan(dx); bound(); invalidate()}
  function zoom(factor:number,x:number) {
    const s=series()
    if(!s.length) return
    scene.clearReveal()
    const count=(latest()-s.at(0).time)/view.seconds
    view.zoom(Math.max(factor,Math.min(9,view.width*0.8/count)/view.spacing),x-scene.left)
    bound()
    invalidate()
  }
  const input=inputController(layers[1].canvas,{
    pan,zoom,invalidate,clearPin,
    hover(p) {pointer=p; invalidate(false)},
    click(p,shift,alt) {
      if(!scene.inside(p) || !series().length) return
      if(!shift && !alt && scene.revealAt(p)) {
        input.stop()
        pointer=undefined
        reset=true
        emit('scale')
        invalidate()
        return
      }
      if (shift) {
        const price=scene.priceAt(p.y)
        const near=[...scene.levels].find(v=>Math.abs(v-price)<Math.abs(scene.priceAt(p.y+6)-price))
        if(near!==undefined) scene.levels.delete(near)
        else scene.levels.add(price)
        emit('level')
        invalidate()
        return
      }
      if(alt && scene.features.ray && scene.features.pin) {
        const start=scene.memoryAt(p)?.hitTime
        if(start===undefined) return
        const time=start+view.seconds/2
        const px=view.x(time)
        pinX(px<0 ? p.x-scene.left : px,time)
        return
      }
      const hit=scene.target
      const x=hit && Math.hypot(hit.x-p.x,hit.y-p.y)<7?hit.x:p.x
      if(scene.pin && Math.abs(view.x(scene.pin.time)+scene.left-x)<5) clearPin()
      else pinX(x-scene.left)
    }
  })
  const observer=new ResizeObserver(()=>{if(!dead) resize()})
  observer.observe(container)
  resize()
  function afterData(before:number,type:'bar'|'tick'|'history') {
    if(outages.length && data.base.length) {
      const gaps=data.base.gaps, newest=data.base.at(data.base.length-1).time
      // A reconnect can be reported before the first post-outage bar arrives.
      outages=outages.filter(o=>o.to>newest || gaps.some(g=>o.from<g.to && o.to>g.from))
    }
    if(follow && latest()!==before) tail()
    emit(type)
    invalidate()
  }
  return {
    setHistory(rows: readonly Bar[], {merge=false}={}) {
      if(dead) return
      const before=latest()
      data.history(rows,!merge)
      if(!merge) {
        input.stop()
        outages=[]
        scene.clearReveal()
        scene.setPin()
        scene.levels.clear()
        pointer=undefined
        duplicates=0
        follow=reset=true
        view.zoom((options.visibleBars?view.width/options.visibleBars:9)/view.spacing,0)
        tail()
      }
      afterData(before,'history')
    },
    markOutage(from:number,to:number) {
      if(dead) return
      if(!Number.isFinite(from) || !Number.isFinite(to) || from>=to) throw new RangeError('Invalid outage span')
      outages.push({from,to})
      invalidate()
    },
    pushTick(t:Tick) {
      if(dead) return
      const before=latest()
      if(!data.tick(t)) {duplicates++; return}
      afterData(before,'tick')
    },
    pushBar(b:Bar) {
      if(dead) return
      const before=latest()
      data.bar(b)
      afterData(before,'bar')
    },
    setTimeframe(next:Timeframe) {
      if(dead || next===frame) return
      data.view(next)
      input.stop()
      scene.clearReveal()
      view.hop(frames[next],scene.pin)
      frame=next
      if(follow) tail()
      reset=true
      emit('timeframe')
      invalidate()
    },
    setPin(time:number) {if(!dead) pinX(view.x(time),time)},
    clearPin,
    addLevel(price:number) {
      if(!Number.isFinite(price)) throw new RangeError('Invalid level')
      if(!dead) {scene.levels.add(price); emit('level'); invalidate()}
      return price
    },
    removeLevel(price:number) {scene.levels.delete(price); emit('level'); invalidate()},
    setScaleMode(mode:ScaleMode) {scene.setMode(mode); emit('scale'); invalidate()},
    setFeatures(features:Partial<Features>) {
      Object.assign(scene.features,features)
      if(features.pin===false) clearPin()
      resize(w,h)
    },
    resize, panBy:pan, zoomBy:(factor:number)=>zoom(factor,scene.left+view.width/2),
    goLive() {input.stop(); scene.clearReveal(); clearPin(); follow=true; tail(); reset=true; invalidate()},
    subscribe(fn:(e:Update)=>void) {
      if(!dead) subs.add(fn)
      return ()=>{subs.delete(fn)}
    },
    getDiagnostics() {
      return {activeListeners:input.listeners,activeTimers:input.timers,activeRafs:Number(raf!==undefined),
        observers:Number(!dead),subscriptions:subs.size,paints,duplicates,frame,bars:series().length,atLiveEdge:atLiveEdge(),
        gaps:data.base.gaps.length,levels:scene.levels.size, pinTime:scene.pin?.time,pinStart:scene.pin?.start,
        barSpacing:view.spacing,plot:scene.plot,ray:scene.ray,lastPriceLabel:scene.lastPriceLabel,
        scaleMode:scene.mode,priceRange:scene.priceRange,
        pinX:scene.pin?view.x(scene.pin.time)+scene.left:undefined,destroyed:dead}
    },
    destroy() {
      if(dead) return
      dead=true
      observer.disconnect()
      input.destroy()
      if(raf!==undefined) cancelAnimationFrame(raf)
      raf=undefined
      subs.clear()
      outages=[]
      // Discard both backing stores before detaching the WebView subtree.
      for(const {canvas} of layers) {
        canvas.width=0
        canvas.height=0
      }
      root.remove()
      data.history([])
      scene.prepare(data.base,data.base,0,true)
      scene.setPin()
      scene.levels.clear()
    }
  }
}
export type Chart = ReturnType<typeof createChart>
