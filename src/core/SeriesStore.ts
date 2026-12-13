export type Bar = { time: number; open: number; high: number; low: number; close: number; volume?: number }
export type Tick = { timestamp: number; price: number }
export type GapSpan = { from: number; to: number } // half open
export type Hit = { index: number; kind: 'hit' | 'gap' | 'unseen' }
export const bucket = (time: number, seconds: number) => Math.floor(time / seconds) * seconds

function validate(b: Bar) {
  if (!Number.isSafeInteger(b.time) || ![b.open, b.high, b.low, b.close].every(Number.isFinite)
    || b.low > Math.min(b.open, b.close) || b.high < Math.max(b.open, b.close)
    || (b.volume != null && !Number.isNaN(b.volume) && (!Number.isFinite(b.volume) || b.volume < 0)))
    throw new RangeError('Invalid candle')
}

type Live = {
  seen: Set<string>; first: number; last: number; o: number; h: number; l: number; c: number; history?: Bar
  settled?: boolean
}

export function createStore(seconds = 60) {
  if (!Number.isSafeInteger(seconds) || seconds < 1) throw new RangeError('Invalid interval')
  let cap = 16, n = 0, version = 0, historyEnd = -Infinity
  let [time, open, high, low, close, volume] = Array.from({ length: 6 }, () => new Float64Array(cap))
  let max = new Float64Array(2 * cap).fill(-Infinity)
  let min = new Float64Array(2 * cap).fill(Infinity)
  let sum = new Float64Array(2 * cap)
  let gaps: GapSpan[] = []
  const live = new Map<number, Live>()
  const at = (i: number): Bar => {
    if (i < 0 || i >= n || !Number.isInteger(i)) throw new RangeError('Invalid index')
    return { time: time[i], open: open[i], high: high[i], low: low[i], close: close[i], volume: volume[i] }
  }
  function lowerBound(t: number) {
    let a = 0, b = n
    while (a < b) {
      const m = (a + b) >>> 1
      if (time[m] < t) a = m + 1
      else b = m
    }
    return a
  }
  function join(i: number) {
    max[i] = Math.max(max[i * 2], max[i * 2 + 1])
    min[i] = Math.min(min[i * 2], min[i * 2 + 1])
    sum[i] = sum[i * 2] + sum[i * 2 + 1]
  }
  function reserve(size: number) {
    if (size <= cap) return
    while (cap < size) cap *= 2
    ;[time, open, high, low, close, volume] = [time, open, high, low, close, volume].map(old => {
      const next = new Float64Array(cap)
      next.set(old)
      return next
    })
    max = new Float64Array(2 * cap).fill(-Infinity)
    min = new Float64Array(2 * cap).fill(Infinity)
    sum = new Float64Array(2 * cap)
  }
  function write(i: number, b: Bar) {
    time[i] = b.time
    open[i] = b.open
    high[i] = b.high
    low[i] = b.low
    close[i] = b.close
    volume[i] = b.volume ?? NaN
  }
  function trackGap(i: number) {
    if (i && time[i] > time[i - 1] + seconds) gaps.push({ from: time[i - 1] + seconds, to: time[i] })
  }
  function reindex() {
    gaps = []
    max.fill(-Infinity)
    min.fill(Infinity)
    sum.fill(0)
    for (let i = 0; i < n; ++i) {
      trackGap(i)
      max[cap + i] = high[i]
      min[cap + i] = low[i]
      sum[cap + i] = volume[i]
    }
    for (let j = cap - 1; j; --j) join(j)
    version++
  }
  function put(b: Bar) {
    const i = lowerBound(b.time)
    const insert = i === n || time[i] !== b.time
    const rebuild = insert && (i < n || n === cap)
    if (insert) {
      reserve(n + 1)
      if (i < n) for (const col of [time, open, high, low, close, volume]) col.copyWithin(i + 1, i, n)
      n++
    }
    write(i, b)
    if (rebuild) reindex()
    else {
      if (insert) trackGap(i)
      max[cap + i] = high[i]
      min[cap + i] = low[i]
      sum[cap + i] = volume[i]
      for (let j = (cap + i) >> 1; j; j >>= 1) join(j)
      version++
    }
  }
  function combine(t: number, v: Live): Bar {
    const h = v.history
    return { time: t, open: h?.open ?? v.o, high: Math.max(h?.high ?? -Infinity, v.h),
      low: Math.min(h?.low ?? Infinity, v.l), close: v.settled && h ? h.close : v.c, volume: h?.volume }
  }
  function ingestTick({ timestamp: ts, price: p }: Tick) {
    if (!Number.isSafeInteger(ts) || !Number.isFinite(p)) throw new RangeError('Invalid tick')
    const t = bucket(ts, seconds), key = ts + '/' + p
    let v = live.get(t)
    if (!v) {
      const i = lowerBound(t)
      v = { first: ts, last: ts, o: p, h: p, l: p, c: p, seen: new Set(),
        history: i < n && time[i] === t ? at(i) : undefined, settled: t < historyEnd }
      live.set(t, v)
    } else if (ts === v.last && p === v.c) {
      return false
    } else if (ts < v.last || (ts === v.last && t < time[n - 1])) {
      // A tied minute stamp after rollover is late too. Preserve that minute's close.
      if (v.seen.has(key)) return false
      if (ts < v.first) { v.first = ts; v.o = p }
    } else {
      // The forming minute can revisit a price at the same wire timestamp.
      v.last = ts
      v.c = p
    }
    v.seen.add(key)
    v.h = Math.max(v.h, p)
    v.l = Math.min(v.l, p)
    put(combine(t, v))
    return true
  }
  function normalize(b: Bar) {
    validate(b)
    return { ...b, time: bucket(b.time, seconds) }
  }
  function reconcile(b: Bar, settled = false) {
    const v = live.get(b.time)
    if (!v) return b
    v.history = b
    v.settled = settled
    return combine(b.time, v)
  }
  function mergeHistory(rows: readonly Bar[], replace = false) {
    const sorted = rows.map(normalize).sort((a,b) => a.time - b.time)
    historyEnd = Math.max(replace ? -Infinity : historyEnd, sorted.at(-1)?.time ?? -Infinity)
    if (replace) {
      live.clear()
      if (cap > Math.max(16, sorted.length * 4)) {
        cap = 16
        while (cap < sorted.length) cap *= 2
        ;[time,open,high,low,close,volume] = Array.from({length:6},()=>new Float64Array(cap))
        min = new Float64Array(2*cap)
        max = new Float64Array(2*cap)
        sum = new Float64Array(2*cap)
      }
    }
    if (!replace && sorted.length <= 1) {
      if (sorted.length) put(reconcile(sorted[0], sorted[0].time < historyEnd))
      return
    }
    // Merge backwards so unread columns survive insertion of older rows.
    if (replace) n = 0
    let size = n
    for (let j = 0; j < sorted.length; j++) {
      const t = sorted[j].time
      if (j && sorted[j - 1].time === t) continue
      const i = lowerBound(t)
      if (i === n || time[i] !== t) size++
    }
    reserve(size)
    let i = n - 1, j = sorted.length - 1, k = size
    while (j >= 0) {
      const b = sorted[j]
      while (i >= 0 && time[i] > b.time) write(--k, at(i--))
      if (i >= 0 && time[i] === b.time) i--
      --k
      write(k, reconcile(b, b.time < historyEnd))
      while (j >= 0 && sorted[j].time === b.time) j--
    }
    n = size
    reindex()
  }
  function range(a = 0, b = n) {
    let hi = -Infinity, lo = Infinity
    for (a += cap, b += cap; a < b; a >>= 1, b >>= 1) {
      if (a & 1) { hi = Math.max(hi, max[a]); lo = Math.min(lo, min[a++]) }
      if (b & 1) { hi = Math.max(hi, max[--b]); lo = Math.min(lo, min[b]) }
    }
    return { high: hi, low: lo }
  }
  // A complete subtree fits in one bin if both endpoint centers share a pixel.
  // Two adjacent subtrees in the same pixel are folded into a single OHLC.
  function bins(a: number, b: number, pixelsPerSecond: number, origin: number) {
    const out: Bar[] = []
    let pixel = -Infinity
    function visit(node: number, i: number, end: number) {
      if (end <= a || i >= b) return
      const j = end - 1
      const x = Math.floor((time[i] + seconds/2 - origin) * pixelsPerSecond)
      if (i >= a && end <= b && x === Math.floor((time[j] + seconds/2 - origin) * pixelsPerSecond)) {
        if (x === pixel) {
          const last = out[out.length - 1]
          last.high = Math.max(last.high, max[node])
          last.low = Math.min(last.low, min[node])
          last.close = close[j]
          last.volume = (last.volume ?? NaN) + sum[node]
        } else {
          out.push({ time: time[i], open: open[i], high: max[node], low: min[node], close: close[j], volume: sum[node] })
          pixel = x
        }
        return
      }
      const mid = (i + end) >> 1
      visit(node * 2, i, mid)
      visit(node * 2 + 1, mid, end)
    }
    visit(1, 0, cap)
    return out
  }
  // Right-first search. Include the previous close in each subtree envelope
  // so pruning cannot skip a discontinuity at its left boundary.
  function lastSeen(before: number, p: number, includeCrossing = true): Hit {
    function find(node: number, a: number, b: number): Hit | undefined {
      if (a >= before || a >= n) return
      if ((p > max[node] && (!includeCrossing || !a || p > close[a - 1])) ||
          (p < min[node] && (!includeCrossing || !a || p < close[a - 1]))) return
      if (b === a + 1) {
        if (low[a] <= p && p <= high[a]) return { index: a, kind: 'hit' }
        if (includeCrossing && a && (open[a] - p) * (close[a - 1] - p) < 0) return { index: a, kind: 'gap' }
        return
      }
      const m = (a + b) >> 1
      return find(node * 2 + 1, m, b) ?? find(node * 2, a, m)
    }
    return find(1, 0, cap) ?? { index: -1, kind: 'unseen' }
  }
  return {
    seconds, get length() { return n }, get version() { return version },
    get gaps() { return gaps.map(g => ({ ...g })) },
    at, lowerBound, range, bins, lastSeen, mergeHistory, ingestTick
  }
}
export type SeriesStore = ReturnType<typeof createStore>
