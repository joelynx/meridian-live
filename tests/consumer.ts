// Compiled against the generated types by npm run verify.
import { createChart, type Bar, type Tick, type Timeframe } from '../dist/chart.esm.js'

export function install(host: HTMLElement, initial: Bar[], timeframe: Timeframe) {
  const chart = createChart(host, { timeframe, features: { ray: true } })
  chart.setHistory(initial)
  chart.markOutage(60,240)
  const atLiveEdge:boolean = chart.getDiagnostics().atLiveEdge
  const stop = chart.subscribe(event => void event.last?.close)
  return {
    atLiveEdge,
    quote: (tick: Tick) => chart.pushTick(tick),
    dispose() {
      stop()
      chart.destroy()
      return chart.getDiagnostics().activeRafs
    }
  }
}
