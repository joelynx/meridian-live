import { bucket, type SeriesStore } from './SeriesStore.ts'

export type Pin = { time: number; start: number; duration: number; price: number; fraction: number }
export type ScaleMode = 'auto' | 'locked'
export function viewport(width: number, seconds = 60, barWidth = 9) {
  let anchorTime = 0, anchorX = 0, step = seconds, spacing = barWidth
  const x = (t: number) => anchorX + (t - anchorTime) / step * spacing
  const time = (px: number) => anchorTime + (px - anchorX) * step / spacing
  function anchor(t: number, px: number) { anchorTime = t; anchorX = px }
  function indexAtTime(series: SeriesStore, instant: number) {
    const t = bucket(instant,step), i = series.lowerBound(t)
    return i < series.length && series.at(i).time === t ? i : -1
  }
  function pinAt(series: SeriesStore, px: number, t = time(px)): Pin | undefined {
    const start = bucket(t, step), i = indexAtTime(series,t)
    if (i < 0) return
    anchor(t, px)
    return { time: t, start, duration: step, fraction: (t - start) / step, price: series.at(i).close }
  }
  function window(series: SeriesStore) {
    const left = time(0), right = time(width)
    const a = Math.max(0, series.lowerBound(bucket(left, step)) - 1)
    const b = Math.min(series.length, series.lowerBound(right) + 1)
    return { a, b, left, right }
  }
  return {
    x, time, anchor, pinAt, window,
    indexAt: (series: SeriesStore, px: number) => indexAtTime(series,time(px)),
    indexToX: (series: SeriesStore, i: number) => x(series.at(i).time + step/2),
    get width() { return width }, get spacing() { return spacing }, get seconds() { return step },
    resize(w: number) { width = w },
    pan(dx: number) { anchorX += dx },
    zoom(factor: number, px: number) {
      anchor(time(px), px)
      spacing = Math.min(110, Math.max(0.0001, spacing * factor))
    },
    hop(s: number, pin?: Pin) {
      const t = pin?.time ?? time(width)
      anchor(t, pin ? x(t) : width)
      step = s
    }
  }
}
export type ViewportState = ReturnType<typeof viewport>

export function scaleEngine() {
  const center = { x: 0, v: 0, target: 0 }, span = { x: 0, v: 0, target: 0 }
  let height = 1
  function show(mid: number, width: number) {
    center.x = mid
    span.x = width
    center.v = span.v = 0
  }
  function step(state: typeof center, dt: number) {
    const dx = state.x - state.target, k = state.v + 8 * dx, decay = Math.exp(-8 * dt)
    state.x = state.target + (dx + k * dt) * decay
    state.v = (state.v - 8 * k * dt) * decay
    if (Math.abs(state.x - state.target) + Math.abs(state.v) < span.target * 0.00005) {
      state.x = state.target
      state.v = 0
    }
  }
  return {
    y: (p: number) => height * (0.5 - (p - center.x) / span.x),
    price: (y: number) => center.x + span.x * (0.5 - y / height),
    get span() { return span.x },
    update(low: number, high: number, h: number, atr: number, mode: ScaleMode, dt: number, reset = false) {
      height = h
      const mid = (low + high) / 2
      const wanted = mode === 'locked' ? h * atr / 14 : Math.max((high - low) * 1.32, atr * 2)
      const shift = Math.abs(mid - center.target)
      const outside = () => mode === 'auto' && (low < center.x - span.x/2 || high > center.x + span.x/2)
      const breach = outside()
      if (reset || breach || shift > span.target * 0.035 || Math.abs(wanted - span.target) > span.target * 0.075
        || (mode === 'locked' && wanted !== span.target)) {
        center.target = mid
        span.target = wanted
      }
      if (reset || !span.x || shift > span.x * 1.5) {
        show(center.target,span.target)
      } else if (!breach) {
        step(center, dt)
        step(span, dt)
      }
      // Check again after stepping: inward velocity can otherwise clip a wick.
      // Extend breached edges now and let the opposite edge contract gradually.
      if (outside()) {
        center.target = mid
        span.target = wanted
        const lower = Math.min(center.x - span.x/2, mid - wanted/2)
        const upper = Math.max(center.x + span.x/2, mid + wanted/2)
        if (lower === mid - wanted/2 && upper === mid + wanted/2) show(mid,wanted)
        else show((lower+upper)/2,upper-lower)
      }
      return center.x !== center.target || span.x !== span.target
    }
  }
}
export type ScaleEngine = ReturnType<typeof scaleEngine>

export function volatility(series: SeriesStore) {
  const ranges: number[] = []
  const end = Math.max(1, series.length - 1)
  for (let i = Math.max(0, end - 501); i < end; i++) {
    const b = series.at(i), prev = i ? series.at(i - 1).close : b.open
    ranges.push(Math.max(b.high, prev) - Math.min(b.low, prev))
  }
  ranges.sort((a, b) => a - b)
  const n = ranges.length, median = (ranges[n >> 1] + ranges[(n - 1) >> 1]) / 2
  const atr = median || Math.max(1e-8, Math.abs(series.at(end - 1).close) * 0.0001)
  return { atr }
}

export function niceTicks(low: number, high: number, count: number) {
  const raw = (high - low) / Math.max(1, count)
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find(x => x * power >= raw) ?? 10) * power
  const out = []
  const first = Math.ceil(low / step)
  for (let i = 0; i <= count + 1 && (first + i) * step <= high; i++) out.push((first + i) * step)
  return out
}
