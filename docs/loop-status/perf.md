# Perf agent status (TF-21: lag / frame rate)

## Done
- **js/perf.js** (new): frame-time overlay, F toggles it. EMA (α = 0.05) of frame interval, physics, render (3D + console),
  UI, "other" (browser + idle), worst frame in the last second, 3-D pixel count / DPR / AA / quality. Text refresh ≤ 4 Hz,
  only while visible. `perf.mark()` / `perf.windowAvg()` give plain means for scripted profiling.
- **js/main.js**: `lap()` timing hooks; F and Q keys in `onKey`; board updated once per frame when a packet marks it
  dirty; `setText/setClass/setWidth` write only on change (board, chips, HUD); `calMine.disabled` only on change;
  per-frame `DETECTORS.filter` and tag-array allocations removed; all DOM writes moved after drawing; console redrawn
  only when a packet arrives, on resize, reset, or while "Reveal truth" is on; quality setting (localStorage
  `sdb.quality.v1`, default `med`) with antialias change done by swapping in a fresh canvas and rebuilding View3D.
- **js/view3d.js**: `QUALITY` presets (low / med / high: DPR cap, pixel budget, AA, anisotropy, tree count);
  canvas size from a ResizeObserver (no per-frame `clientWidth` read → no forced layout); `setQuality()`, `info()`;
  ResizeObserver disconnected in `dispose()`.
- **js/render.js**: `View` size from a ResizeObserver, DPR capped at 2 (1 on low), `resize()` returns whether the size
  changed, grid cached in an offscreen canvas (one drawImage per redraw instead of ~30 strokes).
- **css/fpv.css**: `.perf` overlay style; `.q-low` drops the stick pads' backdrop blur; `.pair` row for the two selects.
- **index.html**: hint shortened and `F perf` added (Q is in the select's tooltip); "Gamepad" + "Quality" selects
  share one row in "Calibration & display".
- Zero console errors in every headless run; flying, spoofing, alarms and the runtime AA canvas swap all work.

## Numbers (headless Chrome, SwiftShader software GL, 1440×900, Pilot preset, flying + Jump A spoof, 8 s window)
Software GL makes the GPU part ~100× slower than real hardware, so absolute fps are meaningless; compare ratios.
"JS" columns are main-thread ms per frame; fps is dominated by pixel rasterisation.

| Run | 3-D buffer | fps | 3D ms | console ms | UI ms | physics ms |
|---|---|---|---|---|---|---|
| Baseline (HEAD + hooks), DPR 1 | 958×530, AA | 5.0 | 1.44 | 0.26 | 0.06 | 0.11 |
| After fixes, med, DPR 1 | 958×524, AA | 3.4* | 0.72 | 0.14 | 0.03 | 0.15 |
| Baseline, DPR 2 | 1916×1062 = 2.03 MP, AA | 1.14 | (blocked) | 0.28 | 0.08 | 0.12 |
| After, med, DPR 2 | 1437×787 = 1.13 MP, AA | 2.11 | 0.91 | 0.13 | 0.05 | 0.15 |
| After, high, DPR 2 | 1916×1050, AA | 1.19 | (blocked) | 0 | 0.02 | 0.10 |
| After, low, DPR 2 | 958×525 = 0.50 MP, no AA | 13.6 | 0.67 | 0.13 | 0.04 | 0.12 |

\* fps at DPR 1 is noise (one 15 s stall in that run); the per-section JS times are the comparable part.
Takeaways: physics is ~0.1 ms (not the problem); JS render and DOM work halved; the real cost is pixels × MSAA.
On a 2× screen the default (med) draws 44–57 % fewer pixels than before (≈1.9× fps in software); low is ≈12×.
Not separable in software: backdrop-filter cost, real GPU time. Needs a run on real hardware with the F overlay.

## Half-done / not done
- Not measured per fix individually (only baseline vs all fixes), because each software run takes 1–4 min.
- No real-GPU numbers yet: open the live page, press F, fly, compare Low / Medium / High.
- Gamepad select shows "Standar" (truncated) in the shared row at 1440 px; cosmetic.
- Under `--virtual-time-budget` the overlay reads 0.00 ms (virtual clock); profile with `run.sh`, which uses real time.
- Possible further win if real hardware is still slow: merge the ~95 static meshes (posts, pillars, gates, drone parts)
  into a few InstancedMesh / merged geometries (fewer draw calls); cap rendering at 60 fps on 120 Hz screens for low.

## How to resume
- Server: `python3 -m http.server 8120 --bind 127.0.0.1` from the project root, log to `dev/perf/server8120.log`
  (the profiler reports through that log). PID in `dev/perf/server8120.pid`.
- Build page: `python3 dev/perf/make.py cur ../../` (baseline snapshot: `make.py s0 ./s0/`, files in `dev/perf/s0/`).
- Run: `dev/perf/run.sh cur "dur=8&quality=med" 200 [--force-device-scale-factor=2]` → one JSON line
  (fps, per-section ms, buffer sizes, HUD text, errors). Options: `sync=1` (readPixels after each 3-D frame),
  `overlay=1`, `cam=fpv`, `reveal=1`, `spoof=0`. Driver: `dev/perf/drive.js`.

## Bugs found (symptom | repro | suspected cause | severity)
- Top bar overflowed at 1440 px: tabs wrapped to two lines and the hint ran under "Layout" | 1440×900, any preset | hint too long for `.topbar` flex row, `css/style.css:37,41` (hint only hidden below 1280 px) | med — fixed by shortening the hint; verified in `dev/perf/shot1440b.png` (top bar on one line, control strip fits)
- Every frame forced a layout: `clientWidth` read after DOM writes | perf overlay / DevTools | `js/view3d.js` `_resize`, `js/render.js` `View.resize` | med — fixed (ResizeObserver)
- Console canvas used the full devicePixelRatio with no cap and was redrawn 60×/s though it changes at 2 Hz | DPR 3 phone / any | `js/render.js:12`, `js/main.js` loop | med — fixed
- 3-D view drew 2× DPR with 4× MSAA at any size (7 MP+ on a 2560-wide 2× screen) | big retina window | `js/view3d.js:327` | high (main lag cause) — fixed by quality presets (default med)
- Recorder drops old samples with `Array.shift()` on a 36 000-entry array once 30 min are recorded | fly > 30 min | `js/traj.js:33` | low (not mine)
- `Quad.state()` allocates 5 arrays per call (each frame + each packet); trail keeps `st.p` so it can't simply be reused | — | `js/quad.js:282` | low (not mine)
