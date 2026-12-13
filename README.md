# Meridian (Live Deployment Wrapper)

> **Deployment wrapper only.** The frozen hackathon submission lives untouched at **[github.com/joelynx/Meridian](https://github.com/joelynx/Meridian)** (`4d404f5`). This repository adds only `deploy-server.mjs`, `Dockerfile`, `render.yaml`, and `.dockerignore` to host the exact same build over HTTPS on Render/Railway with `TWELVE_DATA_API_KEY` injected server-side via platform secrets.

An independent, framework-free market chart for the Twelve Data hackathon. The TypeScript engine emits portable drawing primitives. The browser package has zero runtime dependencies. The optional Node server uses `ws`.

[Original hackathon brief](SPEC.md) · [Decisions and measured results](DECISIONS.md)

## Run locally

Use Node 24. Put the provider credential in the ignored `.env` file under `TWELVE_DATA_API_KEY`. Keep this file on the server. No credential is required for replay.

```sh
npm install
npm run dev
```

Open [the terminal](http://127.0.0.1:3000/), [the embed proof](http://127.0.0.1:3000/embed), [the public API harness](http://127.0.0.1:3000/harness) or [the benchmark](http://127.0.0.1:3000/bench). `npm run dev` builds once, then starts the server. Use `npm run build` after changing TypeScript. Use `npm start` to serve an existing build. Set `PORT` to change the loopback port.

The quote badge reports **Live** as soon as Twelve Data confirms the subscription or sends a validated price event. **Replay** identifies synthetic history and quotes. **Simulation** identifies Chaos drawer actions. Click the badge to reconnect. To force an offline demo in PowerShell, run `$env:REPLAY='1'` before starting the server. Clear it with `Remove-Item Env:REPLAY` before the next live start.

## Try the chart

- Select BTC/USD or ETH/USD. Scroll to zoom at the pointer. Drag and release to coast. On touch, drag to pan, pinch to zoom and hold for 420 ms to inspect.
- Hover to see OHLC and the **Memory ray**. A filled dot marks a previous wick touch. An amber ring marks a price jump. An amber ray means no earlier matching bar was loaded. **Alt+click** while hovering to pin the earlier hit directly. On higher timeframes, `(partial)` in the hover timestamp indicates missing or still-forming source minutes.
- Click a candle to **Chrono-Pin** it, then choose 5m, 15m or 1h. The shaded span shows the original candle. Click the pin or press Escape to clear it. When you pan away, **Latest (+N)** counts new one-minute bars. Click it or pan back to the live edge to clear the count.
- **Caliper** measures the on-screen height of one median true range. If the bracket clips, its label still shows the full pixel height. **ATR lock** fixes that height at 14 logical pixels. Shift-click to add a price level or Shift-click within six pixels to remove it. **Bezel** shows each off-screen level’s percentage difference from the latest close and its distance in the same ATR units as the caliper. Click a bezel pill to unlock the scale and reveal its level. Pan, zoom, switch timeframes or use **Latest** to return to the usual range.
- Open **Chaos** to replay a disconnect and three missing minutes, reject 500 duplicate ticks, deliver 500 out-of-order ticks, stress 100k bars or inspect teardown counters after remount. Restore the stream to leave a simulation.

## Drop-in API

Give the host a real width and height. The chart owns only its child subtree. No framework, stylesheet or provider connection is required.

```html
<div id="market" style="height:420px"></div>
<script type="module">
  import { createChart } from '/dist/chart.esm.js'
  const chart = createChart(document.getElementById('market'), {
    timeframe: '1m', scaleMode: 'auto', features: { ray: true }
  })
  chart.setHistory([
    { time: 1800000000, open: 100, high: 104, low: 99, close: 102 }
  ])
  chart.pushTick({ timestamp: 1800000061, price: 103 })
  const unsubscribe = chart.subscribe(event => {
    if (event.type === 'pin') document.title = String(event.pinTime ?? 'Market')
  })
  window.addEventListener('pagehide', () => {
    unsubscribe()
    chart.destroy()
  }, { once: true })
</script>
```

Vanilla script users can retrieve the factory from the loading script element. This avoids a new window property. The [embed example](public/embed.html) uses the identical script in both documents.

```html
<div id="market" style="height:420px"></div>
<script id="lib" src="/dist/chart.iife.js"></script>
<script>
  (() => {
    const { createChart } = document.getElementById('lib')
    const chart = createChart(document.getElementById('market'))
    chart.setHistory([{ time: 1800000000, open: 10, high: 12, low: 9, close: 11 }])
  })()
</script>
<iframe title="Ether chart" src="/embed?frame" width="100%" height="474"></iframe>
```

The ESM entry has TypeScript declarations. All timestamps are UTC Unix **seconds**. History uses one-minute OHLC numbers with optional nonnegative volume. Input order can be ascending or descending. The library copies values, validates the batch before committing, and preserves missing volume as `NaN`. No bar arrays appear on the returned interface.

| Method | Behavior |
| --- | --- |
| `setHistory(bars, { merge?: boolean })` | Replace and return to the tail, or merge overlapping backfill while retaining viewport, pins and levels. |
| `markOutage(from, to)` | Record a client disconnect in Unix seconds over `[from, to)`. Overlapping gaps show a rose `OUTAGE` band. Other gaps stay amber. Backfill heals the bands and replacing history clears the records. |
| `pushTick({ timestamp, price })` / `pushBar(bar)` | Reconcile one quote or a one-minute bar. |
| `setTimeframe(frame)` | Local 1m, 5m, 15m, 1h or 4h. The demo offers the first four. |
| `setPin(time)` / `clearPin()` | Anchor an exact instant inside a loaded candle. Fractional seconds are allowed for the pin. |
| `addLevel(price)` / `removeLevel(price)` | Manage one level per numeric price. |
| `setScaleMode('auto' or 'locked')` | Switch between visible-range and invariant scaling. |
| `setFeatures({ ray, pin, caliper, bezel })` | Pass any subset of booleans. All four start enabled. |
| `resize(width?, height?)` | Refresh backing buffers and DPR. ResizeObserver handles host size changes. |
| `panBy(pixels)` / `zoomBy(factor)` / `goLive()` | Programmatic navigation. Positive pan moves candles to the right. |
| `subscribe(fn)` | Returns an unsubscribe function. Events include type, a copied last bar if available, and optional pin time. Types are history, tick, bar, timeframe, level, pin, scale and paint. |
| `getDiagnostics()` / `destroy()` | `atLiveEdge` is true when the newest candle center is at or left of the right plot edge, or the series is empty. Inspect resource counts, pin coordinates and bucket start, plot bounds, scale mode, price range, bar spacing, formatted last price and the latest ray result. Release resources idempotently and recheck counts. |

### Optional stream

```js
import { connect } from '/dist/feed.js'
const feed = connect('BTC/USD', {
  history: (bars, merge) => chart.setHistory(bars, { merge }),
  tick: tick => chart.pushTick(tick),
  status: state => { document.title = state }
})
// On unmount, stop the separately owned transport first.
feed.close()
chart.destroy()
```

The proxy accepts `GET /api/history?symbol=BTC/USD&interval=1min&outputsize=5000` and returns `{ source, bars }`. The local WebSocket uses `/ws?symbol=BTC/USD&source=live` or `source=replay`. The feed requests history on startup and overlapping REST backfill before reopening a dropped socket. Price frames carry only event, symbol, timestamp and price. The server serves a fixed list of files and binds to loopback.

## Verification

| Command | Coverage |
| --- | --- |
| `npm run typecheck:core` | Strict ES2022 compilation with no browser or ambient package types. |
| `npm run typecheck` | Core, feed and web types together. |
| `npm test` | Node's built-in runner, TypeScript stripping, local HTTP/WS, simulated inputs, replay, 10k fuzz, 100k decimation, scene, pin, lifecycle and hygiene tests. No browser or provider credential required. |
| `npm run bench:core` | Warmed p50/p95/p99 scans, indexed price search and scene creation. |
| `npm run build` | Both type checks, declarations, ESM, script bundle and separate feed. |
| `npm run verify` | Build, tests, TypeScript consumer check, script and module export checks, and a local credential scan when configured. |

### Browser verification

Open [the harness](http://127.0.0.1:3000/harness) and click **Run all checks**, or use [`/harness?run=1`](http://127.0.0.1:3000/harness?run=1) for automation. The page imports only `createChart` from the ESM build. No feed connection is needed. Keep the tab visible. The title and banner finish with **PASS 8/8** or **FAIL n/8**, where n is the number of passing checks.

The checklist covers 50 mid-touch destroys, adversarial ingestion and backfill, five-decimal EUR/USD prices, pin drift, ray hits and crossings, a 100k-bar pan, mouse/keyboard/touch gestures and DOM/global data hygiene. Prices use 5, 4, 3 or 2 decimals for visible spans below 0.05, below 1, below 10 or at least 10, respectively.

For a browser comparison, open `/bench`, run the test and keep the tab visible. Only the isolated runner loads external comparison code. Its table reports unavailable engines explicitly. See [the live Edge results](DECISIONS.md#browser-run) for the 5,000-bar Twelve Data snapshot extended to 100,000 bars.

The [Flutter painter](flutter/custom_painter_adapter.dart) demonstrates consuming the drawing schema. It is a rendering adapter and requires an engine or bridge to supply commands.

**Data hygiene.** A chart user can inspect delivered prices in browser tools, WebSocket frames, memory and canvas output. Encapsulation reduces accidental exposure. Access control and data entitlements belong on the server. See [the threat model](DECISIONS.md#data-hygiene-and-deployment) before exposing this local demo beyond loopback.
