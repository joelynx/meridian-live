import { bucket, createStore, type Bar, type SeriesStore, type Tick } from './SeriesStore.ts'

export const frames = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400 } as const
export type Timeframe = keyof typeof frames

export function rollup(base: SeriesStore, seconds: number, start = 0, end = base.length) {
  if (seconds < base.seconds || seconds % base.seconds) throw new RangeError('Invalid rollup')
  const rows: Bar[] = []
  let current: Bar | undefined
  for (let i = start; i < end; ++i) {
    const b = base.at(i), t = bucket(b.time, seconds)
    if (!current || current.time !== t) {
      current = { ...b, time: t }
      rows.push(current)
    } else {
      current.high = Math.max(current.high, b.high)
      current.low = Math.min(current.low, b.low)
      current.close = b.close
      current.volume = (current.volume ?? NaN) + (b.volume ?? NaN)
    }
  }
  return rows
}
export function createAggregator() {
  const base = createStore()
  const views = new Map<number, SeriesStore>()
  function view(frame: Timeframe) {
    const s = frames[frame]
    if (!s) throw new RangeError('Invalid timeframe')
    if (s === 60) return base
    if (!views.has(s)) {
      const result = createStore(s)
      result.mergeHistory(rollup(base, s), true)
      views.set(s, result)
    }
    return views.get(s)!
  }
  function update(ts: number) {
    for (const [s, series] of views) {
      const t = bucket(ts, s)
      series.mergeHistory(rollup(base, s, base.lowerBound(t), base.lowerBound(t + s)))
    }
  }
  return { base, view,
    history(rows: readonly Bar[], replace = true) {
      base.mergeHistory(rows, replace)
      views.clear()
    },
    tick(t: Tick) {
      if (!base.ingestTick(t)) return false
      update(t.timestamp)
      return true
    },
    bar(b: Bar) { base.mergeHistory([b]); update(b.time) }
  }
}
