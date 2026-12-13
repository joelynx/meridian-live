# Meridian engineering decisions

The [original brief](SPEC.md) sets the target. A trader should be able to follow a moving price, inspect a previous trade and change timeframes without losing the instant under investigation. A host should be able to discard the chart completely.

## How the benchmark informed the product

The design brief names seven comparison products. The table records the design takeaways and trade-offs. The measurements below cover the core and three browser renderers.

| Reference | Useful idea | Choice and cost |
| --- | --- | --- |
| TradingView | Familiar crosshair inspection and timeframe controls | Keep the interaction vocabulary. Highlight the previous trade at a price and carry the exact inspected instant through timeframe changes. Omit drawing palettes and indicator menus. |
| [Lightweight Charts](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/IChartApi) | A small imperative chart lifecycle | Use a single factory, explicit data methods and a destructor. Add testable resource counters. Building the time and price scales in-house makes their semantics portable. |
| Highcharts Stock | Fast navigation through long history | Keep direct wheel and touch navigation. A second navigator would take height from the main plot on a phone. |
| amCharts | Configurable layers and interaction states | Keep four independently switchable features and two drawing layers. Avoid a general scene graph and theme DSL. |
| ECharts | Separation of data, coordinate systems and rendering | Keep explicit input and output contracts. Omit generic layout and chart-type registries. |
| [uPlot](https://github.com/leeoniya/uPlot/blob/master/dist/uPlot.d.ts) | Aligned series and a small imperative update surface | Store private numeric columns. Expose point and batch mutations so hosts cannot accidentally mutate prices behind the renderer. |
| D3 | Composable scales and transforms | Implement reversible transforms and nice ticks as pure functions. Use canvas primitives instead of a DOM node for each datum. |

Neither competitor library ships in the chart. The optional comparison document loads [Lightweight Charts 5.0.8](https://cdn.jsdelivr.net/npm/lightweight-charts@5.0.8/dist/) and [uPlot 1.6.31](https://www.npmjs.com/package/uplot/v/1.6.31) from jsDelivr. The uPlot comparison uses a local candle drawing hook and its own axes. The Lightweight Charts comparison uses its candlestick series. The two adapters share only the benchmark workload with Meridian.

## Measurements

### Headless core

Run `npm run bench:core`. The following run used Node 24.13.0 on Windows, Intel Xeon Gold 6430. Each cell reports **p50 / p95 / p99 in milliseconds per operation** from 501 samples after 100 warm-ups. Scans read every high and low from the same synthetic values, exclude construction, and average batches of 100, 10 or 1 calls respectively. A checksum keeps results observable. The indexed ray column averages batches of 50 queries across varied prices and cursor positions. Percentiles of batch averages hide some single-call variability.

| Bars | JS object scan | Float64Array scan | Indexed last-seen lookup |
| ---: | ---: | ---: | ---: |
| 1,000 | 0.002817 / 0.002910 / 0.003150 | 0.001827 / 0.001892 / 0.002332 | 0.000232 / 0.000870 / 0.001794 |
| 10,000 | 0.019530 / 0.031810 / 0.032360 | 0.018400 / 0.020820 / 0.022290 | 0.000240 / 0.000852 / 0.001052 |
| 100,000 | 0.618600 / 0.632200 / 0.643100 | 0.294100 / 0.302600 / 0.311200 | 0.000342 / 0.000440 / 0.000532 |

The full 100k column scan took about 48% of the median time of the object scan. The smaller datasets also favored columns here. These measurements justify testing a column store in the hot path. They do not isolate garbage collection or prove a speedup for entire applications.

A second test moved a 1,000-pixel plot over 100k loaded bars and built the base command list. It includes scale and geometry work and excludes rasterization, GPU composition, networking and initial indexing.

| Visible bars | p50 ms | p95 ms | p99 ms |
| ---: | ---: | ---: | ---: |
| 2,000 | 0.198300 | 0.432900 | 0.561500 |
| 100,000 | 0.346600 | 0.492200 | 0.829800 |

### Browser run

Manual QA confirmed 5,000 real one-minute BTC/USD bars and live Twelve Data WebSocket quotes. The live `/bench` run used Edge at 1440 × 900, DPR 1, with the same 5,000-bar snapshot plus 95,000 resampled bars for each renderer. The table reports the 22.60 KiB Meridian bundle measured in that run. The current ESM bundle measures 23.13 KiB. These are single-machine results. The earlier headless smoke test used software rendering. The live run's GPU mode was not recorded. Display refresh, hardware acceleration and browser scheduling can all change these numbers.

| Renderer | JS KiB | First candle ms | Build and paint ms | Pan FPS | Worst frame ms | Tick to frame ms | Residuals after 20 cycles | Visible series properties |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Meridian | 22.60 | 18.00 | 108.00 | 60.0 | 16.80 | 16.50 | 0 | None seen |
| Lightweight Charts 5.0.8 | 176.20 | 53.00 | 252.50 | 60.0 | 16.80 | 38.80 | 480 | None seen |
| uPlot 1.6.31 | 49.13 | 15.70 | 32.90 | 60.0 | 16.80 | 16.60 | 20 | None seen |

All three reached 60.0 FPS with the same worst frame. Meridian had the smallest bundle. uPlot drew the first candle and completed the 100k build fastest. Meridian and uPlot measured 0.10 ms apart on tick latency, too close to infer a consistent advantage from one run. The residual counts are instrument readings. They cannot establish memory leaks or retained bytes.

To reproduce, open `/bench` in a visible tab and click **Run benchmark**. Verify the dataset label. The harness takes one 5,000-bar BTC/USD snapshot. A seeded generator samples short contiguous blocks of returns backwards, scales every OHLC component by the same positive factor, then appends the original, unmodified snapshot. The parent passes an identical structured clone to each newly created iframe and removes each frame before starting the next. No extrapolated prices enter the live feed.

- Bundle size counts decoded JavaScript bytes divided by 1,024. CSS, transport, the parent page, benchmark adapters and wire compression are excluded.
- First candle and full build use separate fresh mounts. Data conversion is included. Two animation callbacks estimate a paint opportunity. Browsers do not directly report the pixel presentation time here.
- The pan moves a 2,000-bar time window across 100k in 120 steps. Worst frame is the maximum consecutive callback interval. Tick latency is the median of 15 last-bar replacements through the next animation callback.
- Teardown instruments listener registrations, timeouts, intervals, animation frames, resize observers and remaining host children across 20 smaller mounts. Cached browser functions, once-only handlers, detached nodes and GC timing can affect this proxy. The hygiene probe checks direct window and DOM properties for large arrays. Neither probe is a heap profiler. A separate Node test counts registrations and pending work independently for 50 cycles, with an active touch hold and a scheduled animation frame.

### Public API harness

[`/harness`](http://127.0.0.1:3000/harness) uses only the shipped ESM factory and browser events. Add `?run=1` for a self-starting run. The title and banner report **PASS 8/8** or **FAIL n/8**. The chart’s **Chaos** drawer remains available for manual demonstrations.

Each lifecycle iteration destroys a mounted chart with an active touch timer and a pending frame. Both canvases must have zero width and height after teardown, and all resource counters and the host child count must reach zero. Further checks exercise reordered quotes, duplicates, a three-minute repair, five-decimal FX updates, exact timeframe hops, ray hits and price crossings, a 100k-bar pan, synthetic input and direct property scans. The pan covers 60 frames with 2,000 bars visible. The harness uses a 30 FPS minimum and a 50 ms p95 ceiling to flag severe stalls across machines. The target remains 60 FPS. Keep the tab visible. Synthetic pointer events exercise the event handlers without emulating hardware pointer capture.

## Data and time

- **Ownership.** A closure owns six doubling Float64Array columns and a binary tree of high, low and volume summaries. Each capacity slot uses 48 bytes of column storage plus about 48 bytes of tree storage, before allocation slack, per-tick bookkeeping and cached timeframes. We accepted the index cost for range queries, reverse search and dense views. Single-bar reads return copies. Missing volume is NaN internally, omitted in JSON and absent from the display. A rollup with an unknown constituent volume stays unknown.
- **REST.** Decode the specified UTC strings explicitly, convert OHLC to numbers, validate invariants, normalize a complete batch before mutation, then merge sorted unique timestamps. Repeated timestamps use the last supplied row. A historical insertion shifts the relevant columns and rebuilds summaries. Large backfills use one backward merge. Appends and edits normally update a single ancestor chain.
- **Live ordering.** In live testing, Twelve Data stamped roughly 1 Hz quotes with the minute start and frequently repeated the same price. For the forming candle, equal-timestamp quotes preserve the first open and advance the close in arrival order, dropping consecutive exact repeats while accepting returns to earlier prices. Strictly older quotes and delayed minute stamps after rollover can widen wicks without rewriting the close.
- **Discontinuities.** Missing intervals keep their elapsed width on every timeframe. A gap runs from the first missing bar up to the next observed bar. If it overlaps a client-recorded disconnect, the band reads `OUTAGE` in rose. Market closures and unexplained gaps read `GAP` in amber. Backfill removes repaired bands. A jump between a close and the next open gets a hollow marker on the ray. We omitted per-tick intra-bar paths to keep 100k bars packed in fixed-width `Float64Array` columns, the ESM bundle near 23 KiB and panning at 60 FPS in the measured Edge run.
- **Market hours.** Proportional UTC time preserves the duration of a crypto outage because trading is expected around the clock. For equities, inject a session calendar at the viewport’s time-to-index boundary. Map UTC to elapsed open-market minutes and back for X coordinates, and use the same calendar to skip scheduled closures when classifying gaps. The OHLC columns, price math and draw commands can stay unchanged.
- **Quote sampling.** A roughly 1 Hz price stream can miss trades between observations. A live wick can therefore be narrower than the exchange trade tape implies. When settled REST candles arrive, reconciliation incorporates their high and low along with observed prices.
- **Rollups.** The same UTC floor function defines 1m, 5m, 15m, 1h and 4h. On first access each higher series is aggregated directly from the minute columns. A tick or bar rebuilds only the affected bucket of each materialized view. A batch merge invalidates those caches. The demo exposes four intervals to leave room on touch screens. All switches are local.
- **Partial buckets.** A 1h bar built from 1m data uses only available minutes. A load starting at 10:17 UTC contributes at most 43 minutes to the 10:00 bar. Hover shows `(partial)` when a bucket has fewer source minutes than expected, including leading, gapped and forming bars. Backfill clears the label when coverage is complete.
- **Transport.** A server-side 15-second REST cache coalesces matching requests and keeps at most 16 entries. Replay entries expire after five seconds. One upstream subscribes to both pairs for all local live clients. A successful subscription acknowledgement immediately marks connected live clients and new joiners as live. The watchdog tracks quote delivery separately, so an acknowledgement cannot conceal a stalled stream. On socket failure the feed waits 0.5, 1, 2, 4 seconds and so on up to 30 seconds, asks for elapsed minutes plus overlap, then opens a new socket. A single request covers up to 5,000 minutes. Larger outages can leave older marked gaps. A watchdog detects silent sockets. Repeated failures before a first price can switch to an explicitly labeled replay snapshot. Source changes replace history so synthetic prices cannot rewrite real candles. Click the badge to retry the provider.

## Scale and rendering

1. The UI adapter passes logical dimensions, elapsed time and pointer coordinates into the engine. An anchored affine time scale maps instants to X. Binary search selects visible bars with a one-bar margin. The inverse rejects holes. Y uses a center and a positive span. Nice ticks choose multiples of 1, 2, 2.5, 5 or 10. The price formatter uses five decimals for spans under 0.05, four under 1, three under 10 and two otherwise. The same precision applies to ticks, levels, OHLC and crosshair prices.
2. Past one bar per pixel, the renderer collapses indexed subtrees whose first and last candle centers share a pixel. Each bin keeps first open, maximum high, minimum low, last close and summed known volume. Sampling every nth bar would lose wick extremes. Output is bounded by plot width plus the culling margin. Walking bin boundaries additionally depends on tree depth, bounded by the fixed-width index representation. Gaps and annotations are separate work.
3. Auto scale adds 32% total headroom. A wick outside the displayed bounds expands the range immediately, even mid-spring. An inward move keeps the 3.5% midpoint and 7.5% span deadbands and settles with a critically damped spring at ω = 8 s⁻¹. Initial loads, timeframe changes and distant jumps reset the spring. ATR lock retains its fixed ruler and can clip extremes.
4. A flat command stream carries ARGB integers, logical coordinates, fixed monospace label estimates and already segmented lines. The core has no DOM library, font measurement or canvas state. The web renderer applies DPR and physical-pixel alignment. The base canvas is reused on hover. Input, inertia and settling request frames on demand. A permanent idle animation loop would waste work.
5. The [Dart adapter](flutter/custom_painter_adapter.dart) maps the same rect, line, circle and middle-baseline text fields to a Stack of two repaint boundaries. TextPainter lays out the final glyphs. The TypeScript engine would need a bridge or a separate Dart implementation. Flutter was unavailable in the verification environment, so the adapter received schema review only.

## Four linked interactions

| Question | Implementation and compromise |
| --- | --- |
| When was this price last traded? | Search the high/low tree right-first, pruning nonmatching envelopes. Include prior closes when looking for a price crossing. If a crossing is encountered first, continue searching for the exact hit. Cache by pixel row, cursor index and mapped price until data changes. A filled dot marks a visible hit. Hover reports elapsed time and observed bars separately. Alt+click pins the center of the exact earlier candle and brings an off-screen hit into view. The pin retains its known instant to avoid a floating-point round trip. |
| Am I still looking at the same moment? | TradingView added an [opt-in left-edge lock for interval changes](https://www.tradingview.com/blog/en/lock-chart-position-switch-intervals-48558/) in November 2024. Chrono-Pin anchors the exact fractional UTC instant of a click to the same screen X pixel (0 px drift across 1,000 tested round trips) and shades the original bar’s footprint inside coarser candles. Alt+Click on a Memory Ray hit pins that historical bar directly. |
| Is this range really large? | Use the median true range of up to 501 recent completed bars, independent of the visible window. True range includes the prior close. With no completed bar, use the first bar. A tiny price-relative floor handles constant series. The 32-pixel gutter clips the bracket with cap markers and preserves the full pixel count. The badge divides the true height by 14 logical pixels, a chosen reference height. The lock fixes that height after settling and allows clipping. This robust baseline differs from Wilder's smoothed ATR. |
| What is just beyond the visible prices? | Compare loaded-session extremes, pin price and manual levels to the scale. Use 18-pixel edge markers outside and horizontal lines inside. Percentages use the latest close. Divide absolute distance by the caliper’s median true range for the active timeframe. The earlier standard deviation of minute returns produced distracting 45–79σ readings for ordinary multi-day extremes. ATR lets the user compare the edge distance with the visible ruler directly. Opacity increases with proximity. Clicking a rendered pill returns to auto scale and includes that level alongside visible candles until navigation or a scale change. Crowded edges count overflow. Session means all loaded bars. |

The four tools share the same viewport and price transform. The host owns market selection, scenario controls, quote summaries, benchmarking and the stream. The library retains no link to a particular provider. Pointer capture unifies pan, hover, clicks, pinch and long press. One AbortController owns listeners. Destroy disconnects the observer, clears pending timeouts and frames, releases data and subscriptions, zeros both canvas backing dimensions before detaching the subtree, and removes only the chart's child.

## Data hygiene and deployment

The client is a presentation endpoint. Private closures, narrow methods and a canvas keep raw OHLC arrays out of public chart properties, global variables and DOM data attributes. Small visible numbers and a copied last candle are intentionally available to the host. The script element exposes just the factory. Any authorized browser can inspect network responses, WebSocket frames, memory, drawing calls or screenshots. Minification and canvas do not confer confidentiality.

Only the Node process reads the credential. The web server has an explicit asset allowlist, symbol and interval constraints, same-origin socket checks, bounded history sizes, normalized price messages and generic errors. It does not proxy arbitrary URLs or return upstream errors. Keep this demo on loopback. Before public deployment add authenticated access, entitlement checks, per-user quotas, TLS, origin configuration, server-side aggregation where warranted and provider-aware retention rules. Suppress upstream query strings in infrastructure logs. Review redistribution rights before sharing live data with comparison code or publishing a recording.
