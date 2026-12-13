import type { Point } from '../core/SceneBuilder.ts'

type Hook = {
  pan(dx:number): void; zoom(factor:number,x:number):void
  hover(p?:Point):void; click(p:Point,shift:boolean,alt:boolean):void
  clearPin():void
  invalidate():void
}
export function inputController(canvas: HTMLCanvasElement, hooks: Hook) {
  const abort = new AbortController()
  const points = new Map<number, Point>()
  let count=0, timeout: number | undefined
  let start: Point | undefined, moved=false, held=false, velocity=0, lastMove=0
  const xy = (e: MouseEvent) => {
    const r=canvas.getBoundingClientRect()
    return {x:e.clientX-r.left,y:e.clientY-r.top}
  }
  const pinch = () => {
    const [a,b]=points.values()
    return {x:(a.x+b.x)/2,d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}
  }
  function on<K extends keyof HTMLElementEventMap>(name: K, fn: (event: HTMLElementEventMap[K])=>void) {
    canvas.addEventListener(name,fn,{signal:abort.signal,passive:false})
    count++
  }
  function cancelHold() {
    if (timeout !== undefined) window.clearTimeout(timeout)
    timeout=undefined
  }
  canvas.tabIndex=0
  on('keydown',e=>{
    if(e.key==='Escape') hooks.clearPin()
  })
  on('pointerdown',e=>{
    if (e.button!==0 || points.size>=2) return
    // Only hardware events have a browser-owned active pointer to capture.
    if(e.isTrusted) canvas.setPointerCapture(e.pointerId)
    const p=xy(e)
    points.set(e.pointerId,p)
    cancelHold()
    start=p
    velocity=0
    held=false
    moved=points.size>1
    lastMove=e.timeStamp
    if (moved) hooks.hover()
    else if(e.pointerType==='touch') timeout=window.setTimeout(()=>{
      timeout=undefined
      held=true
      hooks.hover(p)
    },420)
  })
  on('pointermove',e=>{
    const p=xy(e), prev=points.get(e.pointerId)
    if(!prev) {
      if(!points.size && e.pointerType!=='touch') hooks.hover(p)
      return
    }
    if(points.size===2) {
      const old=pinch()
      points.set(e.pointerId,p)
      const now=pinch()
      hooks.zoom(now.d/old.d,old.x)
      hooks.pan(now.x-old.x)
      return
    }
    if(held) { hooks.hover(p); return }
    if(!moved && start && Math.hypot(start.x-p.x,start.y-p.y)<4) return
    cancelHold()
    moved=true
    hooks.hover()
    const dx=p.x-prev.x
    velocity=0.65*velocity + 0.35*dx / Math.max(6,e.timeStamp-lastMove)
    lastMove=e.timeStamp
    hooks.pan(dx)
    points.set(e.pointerId,p)
  })
  function release(e: PointerEvent) {
    if(!points.delete(e.pointerId)) return
    cancelHold()
    if(e.type==='pointerup' && !held && !moved) hooks.click(xy(e),e.shiftKey,e.altKey)
    if(e.type!=='pointerup' || e.timeStamp-lastMove>90) velocity=0
    if(velocity) hooks.invalidate()
    if(!points.size) start=undefined
  }
  on('pointerup',release)
  on('pointercancel',release)
  on('lostpointercapture',release)
  on('pointerleave',()=>{if(!points.size && !held) hooks.hover()})
  on('wheel',e=>{
    e.preventDefault()
    velocity=0
    const p=xy(e)
    if (Math.abs(e.deltaX)>Math.abs(e.deltaY)) hooks.pan(-e.deltaX)
    else hooks.zoom(Math.exp(-Math.max(-1,Math.min(1,e.deltaY*(e.deltaMode?0.05:0.0016)))),p.x)
    hooks.hover(p)
  })
  return {
    get listeners(){return count},
    get timers(){return Number(timeout!==undefined)},
    stop(){velocity=0},
    advance(dt:number) {
      if(points.size || Math.abs(velocity)<0.02) return
      hooks.pan(velocity*dt*1000)
      velocity*=Math.exp(-7*dt)
    },
    destroy(){cancelHold(); abort.abort(); count=0; velocity=0; points.clear()}
  }
}
