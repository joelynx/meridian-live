import { bucket, type SeriesStore, type Hit, type GapSpan } from './SeriesStore.ts'
import { niceTicks, scaleEngine, viewport, volatility, type ScaleMode, type Pin } from './ScaleEngine.ts'
import { pen, type DrawCommand } from './DrawCommand.ts'

const bg = 0xff10141d, grid = 0xff1e2531, border = 0xff293140, ink = 0xffdbe3f2, muted = 0xff8c99af
const up = 0xff24c5a0, down = 0xfff36779, accent = 0xffa99aff, amber = 0xfff5bb69
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v,max))
const format = (v: number, decimals: number) => v.toFixed(decimals).replace(/\B(?=(\d{3})+\.)/g, ',')
const date = (t: number) => new Date(t * 1000).toISOString()
const hour = (t: number) => date(t).slice(11,16)
const day = (t: number) => date(t).slice(5,10).replace('-', '/')
const age = (sec: number) => {
  const m = Math.floor(sec / 60)
  return (m >= 1440 ? Math.floor(m/1440) + 'd ' : '') + (m >= 60 ? Math.floor(m/60)%24 + 'h ' : '') + m%60 + 'm'
}
export type Features = { ray: boolean; pin: boolean; caliper: boolean; bezel: boolean }
export type Point = { x: number; y: number }
type Ray = { hitTime?: number; crossingTime?: number; unseen: boolean }
type Guide = { name:'SESSION HIGH'|'SESSION LOW'|'PIN'|'LEVEL'; value:number; color:number }
export function createScene(spacing = 9) {
  const view = viewport(1, 60, spacing), scale = scaleEngine()
  function price(v: number) {
    const span = scale.span
    return format(v, span < 0.05 ? 5 : span < 1 ? 4 : span < 10 ? 3 : 2)
  }
  const features: Features = { ray: true, pin: true, caliper: true, bezel: true }
  const levels = new Set<number>()
  const pills: {x:number; y:number; w:number; guide:Guide}[] = []
  let revealed: Guide | undefined
  let mode: ScaleMode = 'auto', pin: Pin | undefined
  let width = 0, height = 0, L = 32, R = 0, H = 0
  const T = 40
  let series: SeriesStore, gaps: GapSpan[] = [], baseline = { atr: 1 }
  let revision = -1, cachedBase: SeriesStore | undefined, baseVersion = -1
  const memo = new Map<number,{index:number;value:number;result:Hit;crossing?:number}>()
  let target: Point | undefined
  let ray: Ray | undefined
  const py = (p: number) => T + scale.y(p)
  const X = (t: number) => L + view.x(t)
  const center = (t: number) => X(t + view.seconds / 2)
  const inside = (p: Point) => p.x >= L && p.x <= R && p.y >= T && p.y <= T+H
  function bezelAt(p: Point) {
    return pills.find(b=>p.x>=b.x && p.x<=b.x+b.w && Math.abs(p.y-b.y)<=9)?.guide
  }
  function clearReveal() {
    revealed = undefined
    pills.length = 0
  }
  function revealAt(p: Point) {
    const guide = bezelAt(p)
    if (!features.bezel || !guide) return false
    mode = 'auto'
    revealed = guide
    pills.length = 0
    return true
  }
  function resize(w: number, h: number) {
    pills.length = 0
    width = w
    height = h
    L = features.caliper ? 32 : 7
    R = Math.max(L + 1, w - (w < 480 ? 77 : 92))
    H = Math.max(1, h - T - 36)
    view.resize(R - L)
  }
  function prepare(data: SeriesStore, base: SeriesStore, dt: number, reset: boolean) {
    if (series !== data || revision !== data.version) {
      memo.clear()
      ray = target = undefined
      series = data
      revision = data.version
      if (series.length) baseline = volatility(series)
    }
    if (cachedBase !== base || baseVersion !== base.version) {
      cachedBase = base
      gaps = base.gaps
      baseVersion = base.version
    }
    if (!series.length) { clearReveal(); return false }
    const {a,b} = view.window(series)
    const range = series.range(Math.min(a, series.length - 1), Math.max(1,b))
    if (revealed) {
      const selected = revealed
      revealed = features.bezel ? marks().find(m => m.name===selected.name &&
        (m.name!=='LEVEL' || m.value===selected.value)) : undefined
      if (revealed) {
        range.low = Math.min(range.low,revealed.value)
        range.high = Math.max(range.high,revealed.value)
      }
    }
    return scale.update(range.low, range.high,H,baseline.atr,mode,dt,reset)
  }
  function axes(p: ReturnType<typeof pen>) {
    for (const value of niceTicks(scale.price(H),scale.price(0), H / 64)) {
      const y = py(value)
      if (y < T + 8 || y > H + T - 7) continue
      p.line(L,y,R,y,grid)
      p.text(R+12,y,price(value),muted)
    }
    const seconds = view.seconds, spacing = view.spacing
    const step = [60,120,300,600,900,1800,3600,7200,14400,21600,43200,86400,172800,604800,2592000]
      .find(s => s * spacing >= 95 * seconds) ?? Math.ceil(95 * seconds / spacing)
    const start = Math.ceil(view.time(0) / step) * step
    for (let t = start; t < view.time(view.width); t += step) {
      const x = X(t)
      p.line(x,T,x,T+H,grid)
      if (x > 22 && x < R-16) p.text(x,height-17,t%86400 === 0 || step >= 86400 ? day(t) : hour(t),muted,11,'center')
    }
    p.line(R,T,R,T+H,border)
    p.line(L,H+T,R,H+T,border)
    p.text((width+R)/2,height-17,'UTC',muted,10,'center')
    if (!features.caliper) return
    const pixels = H * baseline.atr / scale.span
    const mid = T + H / 2, top = mid - pixels / 2, bottom = mid + pixels / 2
    const a = clamp(top,T+14,T+H-34), b = clamp(bottom,T+14,T+H-34)
    const cx = L/2
    if (H >= 48) {
      p.line(cx,a,cx,b,accent)
      for (const [y,dir] of [[a,top<a?1:0],[b,bottom>b?-1:0]]) {
        p.line(cx-5,y,cx+5,y,accent)
        if (dir) {
          const d = dir * Math.min(4,(b-a)/2)
          p.line(cx-4,y+d,cx,y,accent)
          p.line(cx+4,y+d,cx,y,accent)
        }
      }
    }
    p.text(cx,b+13,'ATR',accent,9,'center')
    const pixelLabel = Math.round(pixels)+'px'
    p.text(cx,b+25,pixelLabel,muted,Math.min(9,46/pixelLabel.length),'center')
    const ratio = pixels / 14
    const label = mode === 'locked' ? 'ATR LOCK' : ratio.toFixed(1)+'× '+(ratio > 1.2 ? 'STRETCHED' : ratio < 0.8 ? 'COMPRESSED' : 'TRUE SCALE')
    if (width >= 560) p.text(R-4,19,label,ratio > 1.2 ? amber : accent,11,'right')
    else {
      const short = ratio.toFixed(1)+'×'
      p.text(cx,a-12,short,ratio>1.2?amber:accent,Math.min(9,46/short.length),'center')
    }
  }
  function marks() {
    const result: Guide[] = []
    if (features.bezel) {
      const all = series.range()
      result.push({name:'SESSION HIGH',value:all.high,color:muted},{name:'SESSION LOW',value:all.low,color:muted})
    }
    if (pin && features.pin) result.push({name:'PIN',value:pin.price,color:accent})
    for (const value of levels) result.push({name:'LEVEL',value,color:amber})
    return result
  }
  function guides(p: ReturnType<typeof pen>, last: number) {
    const space = [L+5,L+5], hidden = [0,0]
    for (const guide of marks()) {
      const {name,value,color} = guide
      const y = py(value)
      if (y >= T && y <= T+H) {
        p.line(L,y,R,y,(color & 0xffffff) + 0x66000000)
        if (Math.abs(y-py(last)) > 17 && y > T+10 && y < T+H-10)
          p.text(L+6,y-8,name+'  '+price(value),color,10)
      } else if (features.bezel) {
        const side = y < T ? 0 : 1, pos = side ? T+H-10 : T+10
        const delta = value-last, distance = Math.abs(delta)/baseline.atr
        const pct = delta / (Math.abs(last) || 1) * 100
        const label = (width < 620 ? name.replace('SESSION ','') : name)+' '+(pct>=0?'+':'')+pct.toFixed(2)+'% · '+distance.toFixed(distance<10?1:0)+' ATR'
        const w = 29 + label.length * 6.7, x = space[side]
        if (x+w > R-28) { hidden[side]++; continue }
        const tint = (((color===muted?ink:color) & 0xffffff) + Math.round(180+75*Math.exp(-distance/4))*0x1000000) >>> 0
        pills.push({x,y:pos,w,guide})
        p.rect(x,pos-9,w,18,0xf5212938,4)
        p.line(x+6,pos+(side?-2:2),x+10,pos+(side?2:-2),tint,1.5)
        p.line(x+10,pos+(side?2:-2),x+14,pos+(side?-2:2),tint,1.5)
        p.text(x+20,pos,label,tint,11)
        space[side] += w+6
      }
    }
    hidden.forEach((n,i) => { if (n) p.text(R-4,i ? T+H-10 : T+10,'+'+n,muted,10,'right') })
  }
  function base(outages: readonly GapSpan[] = []) {
    pills.length = 0
    const out: DrawCommand[] = [], p = pen('base',out)
    p.rect(0,0,width,height,bg)
    if (!series?.length) {
      p.text(width/2,height/2,'Waiting for history…',muted,12,'center')
      return out
    }
    axes(p)
    const { a,b,left,right } = view.window(series)
    const dense = view.spacing < 1
    const bars = dense ? series.bins(a,b,view.spacing/view.seconds,left)
      : Array.from({length:b-a},(_,i)=>series.at(i+a))
    let lo = 0, hi = gaps.length, previous = -Infinity, nextLabel = -Infinity
    while (lo < hi) {
      const mid = (lo+hi) >> 1
      if (gaps[mid].to < left) lo = mid+1
      else hi = mid
    }
    for (let i = lo; i < gaps.length && gaps[i].from <= right; i++) {
      const g = gaps[i]
      const x = Math.max(L,X(g.from)), w = Math.max(2, Math.min(R,X(g.to))-x)
      if (x < previous+2) continue
      previous = x
      const outage = outages.some(o => o.from < g.to && o.to > g.from)
      p.rect(x,T,w,H,outage ? 0x22f06a78 : 0x16f5bb69)
      if (x >= nextLabel) {
        p.dash(x,T,x,T+H,outage ? 0x99f06a78 : 0x88f5bb69)
        p.text(x+3,T+H-28,outage ? 'OUTAGE' : 'GAP',outage ? down : amber,10)
        nextLabel = x + (outage ? 50 : 36)
      }
    }
    if (pin && features.pin) {
      const x = X(pin.time), l = Math.max(L,X(pin.start)), r = Math.min(R,X(pin.start+pin.duration))
      if (r > l) p.rect(l,T,Math.max(1,r-l),H,0x30a99aff)
      if (x >= L && x <= R) {
        p.dash(x,T,x,T+H,accent)
        p.dot(x,T+6,4,accent)
        p.text(x,T+H-27,'PIN',accent,10,'center')
      }
    }
    const body = Math.max(1, Math.floor(view.spacing * 0.71))
    const clip = (price: number) => clamp(py(price),T,T+H)
    let maxVol = 0
    for (const b of bars) maxVol = Math.max(maxVol,b.volume || 0)
    for (const b of bars) {
      const x = dense ? Math.floor(center(b.time)) : center(b.time)
      if (x < L || x >= R) continue
      const color = b.close >= b.open ? up : down
      const w = Math.min(body, 2*(x-L), 2*(R-x))
      if (maxVol && b.volume) {
        const h = H * 0.12 * b.volume / maxVol
        p.rect(x-w/2,T+H-h,w,h,(color & 0xffffff)+0x44000000)
      }
      if (py(b.low) < T || py(b.high) > T+H) continue
      const top = clip(b.high), bottom = clip(b.low)
      if (view.spacing <= 2) p.rect(x,top,1,Math.max(1,bottom-top),color)
      else {
        p.line(x,top,x,bottom,color)
        const a = clip(b.open), c = clip(b.close)
        p.rect(x-w/2,Math.min(a,c),w,Math.max(1,Math.abs(a-c)),color)
      }
    }
    const last = series.at(series.length-1)
    guides(p,last.close)
    const y = py(last.close), color = last.close >= last.open ? up : down
    if (y >= T && y <= T+H) {
      p.dash(L,y,R,y,(color & 0xffffff)+0xaa000000,3,4)
      p.rect(R+1,y-11,width-R-3,22,color,4)
      p.text((R+width)/2,y,price(last.close),bg,11,'center')
      const x = center(last.time)
      if (x >= L && x < R) {
        p.dot(x,y,7,(color & 0xffffff)+0x30000000)
        p.dot(x,y,3,color)
      }
    }
    return out
  }
  function memoryAt(pointer: Point) {
    if (!features.ray || !series?.length || !inside(pointer)) return
    const y = Math.round(pointer.y), value = scale.price(y-T)
    const t = bucket(view.time(pointer.x-L),view.seconds), index = series.lowerBound(t)
    let entry = memo.get(y)
    if (!entry || entry.index !== index || entry.value !== value) {
      const first = series.lastSeen(index,value)
      const i = view.indexAt(series,pointer.x-L)
      const currentGap = i > 0 && (series.at(i).open-value)*(series.at(i-1).close-value)<0
      const crossing = currentGap ? i : first.kind==='gap' ? first.index : undefined
      const result = first.kind==='gap' ? series.lastSeen(index,value,false) : first
      entry = {index,value,result,crossing}
      memo.set(y,entry)
    }
    const hitTime = entry.result.index >= 0 ? series.at(entry.result.index).time : undefined
    const crossingTime = entry.crossing === undefined ? undefined : series.at(entry.crossing).time
    return { hitTime, crossingTime, unseen:hitTime===undefined, bars:index-entry.result.index }
  }
  function overlay(pointer?: Point) {
    const out: DrawCommand[] = [], p = pen('overlay',out)
    ray = target = undefined
    if (!series?.length) return out
    let i = series.length - 1
    if (pointer && inside(pointer) && !bezelAt(pointer)) {
      const x = pointer.x, y = Math.round(pointer.y)
      const t = bucket(view.time(x-L),view.seconds)
      i = view.indexAt(series,x-L)
      const value = scale.price(y-T)
      p.dash(x,T,x,T+H,0xaa9caabe)
      p.dash(features.ray ? x : L,y,R,y,0xaa9caabe)
      p.rect(R+1,y-11,width-R-3,22,ink,3)
      p.text((R+width)/2,y,price(value),bg,11,'center')
      // Count actual source minutes, including holes within a coarse candle.
      const partial = i >= 0 && cachedBase && view.seconds > cachedBase.seconds &&
        cachedBase.lowerBound(t+view.seconds)-cachedBase.lowerBound(t) < view.seconds/cachedBase.seconds
      const half = partial ? 82 : 54
      const tx = clamp(x,half+2,R-half-2)
      p.rect(tx-half,T+H+4,half*2,24,border,4)
      p.text(tx,height-19,day(t)+' '+hour(t)+(partial?' (partial)':''),ink,11,'center')
      const memory = memoryAt(pointer)
      if (memory) {
        const {hitTime,crossingTime,unseen,bars} = memory
        ray = {hitTime,crossingTime,unseen}
        const found = !unseen, start = hitTime ?? view.time(0)
        const sx = Math.max(L,center(start)), color = found ? accent : amber
        p.dash(found?sx:L,y,x,y,color,5,3)
        if (found && center(start) >= L) {
          target = {x:sx,y}
          p.dot(sx,y,5,color)
        }
        if (crossingTime !== undefined) {
          const gx = X(crossingTime)
          if (gx>=L && gx<=R) {p.dot(gx,y,5,amber);p.dot(gx,y,3,bg)}
        }
        const label = found ? 'last here · '+bars+(bars===1?' bar':' bars')+' · '+age(t-start)+' ago' : 'unseen in loaded window'
        const w = label.length * 6.7 + 14, lx = clamp(x-w-8,L,R-w)
        const ly = y < T+36 ? y+17 : y-17
        p.rect(lx,ly-10,w,20,0xf5222838,4)
        p.text(lx+7,ly,label,color,11)
      }
    }
    if (i < 0) p.text(L+5,19,'No candle at this time',muted)
    else {
      const b = series.at(i), color = b.close >= b.open ? up : down
      const compact = width<440
      let x = compact?5:L+4
      for (const [key,number] of [['O',b.open],['H',b.high],['L',b.low],['C',b.close],['V',b.volume]] as const) {
        if (number == null || !Number.isFinite(number)) continue
        const label = key==='V' ? format(number,2) : price(number)
        const w = compact ? label.length*6.1+18 : label.length*6.7+30
        if (x+w > (width>=560?R-110:width)) break
        p.text(x,19,key,muted,compact?10:11)
        p.text(x+(compact?10:14),19,label,color,compact?10:11)
        x += w
      }
    }
    return out
  }
  return { view,scale,features,levels,resize,prepare,base,overlay,inside,memoryAt,revealAt,clearReveal,
    overBezel:(p:Point)=>!!bezelAt(p),
    get mode(){return mode},
    get priceRange(){return {low:scale.price(H),high:scale.price(0)}},
    get ray(){return ray && {...ray}},
    get lastPriceLabel(){return series?.length ? price(series.at(series.length-1).close) : undefined},
    get plot(){return {left:L,top:T,width:view.width,height:H}},
    get left(){return L}, get pin(){return pin}, get target(){return target},
    priceAt: (y: number) => scale.price(y-T),
    setMode(value: ScaleMode) { clearReveal(); mode = value },
    setPin(value?: Pin) {
      if (revealed?.name==='PIN') clearReveal()
      pin = value
    }
  }
}
