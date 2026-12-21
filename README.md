# Spoof detection bench

Fly a drone, make its DroneID broadcast lie about its position, and watch seven detectors (D2–D8) race to catch it.
The detection side only sees what an RF detection platform would: decoded broadcast packets plus the
bearing of the radio signal at two receivers.

## Run it

**In your browser (nothing to install):** https://isaacv15.github.io/spoof-detector-sim/

**On your own computer:** download or clone the repo, then
- **macOS:** double-click `start.command`. If macOS blocks a downloaded ZIP, right-click it and choose **Open**.
- **Windows:** double-click `start.bat`.

Both start a small local web server and open the sim in your browser. They need Python 3 or Node.js.
Close the terminal window to stop the server.

**From a terminal:** `python3 -m http.server 8080` in this folder, then open http://localhost:8080
(or `npm start`). In VS Code, the Live Server extension also works: right-click `index.html`,
then **Open with Live Server**.

Double-clicking `index.html` does **not** work. The page uses JavaScript modules, and browsers refuse to
load those from a plain file, so it has to be served.

Open a layout directly with `?layout=mission|cinematic|split` (the old names pilot, flight, race, analysis, study and learn still work and map to these).

### Publishing (GitHub Pages)

Everything runs in the browser, so GitHub Pages can host it for free with no server:
1. Push this repo to GitHub.
2. **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, folder `/ (root)`.
3. After a minute the site is live at `https://<username>.github.io/<repo>/`. Put that link at the top of this README.

On a free GitHub account, Pages only works for **public** repos. If the repo is private, people with
access can still run it on their own computer with the launchers above.

### Older versions
Every version is tagged (v1, v2, …). The live site shows only the latest. To run an older one locally: `sh tools/try-version.sh v5 [port]`.

## Screen layout

The page fits on one screen and has three layouts. The **Layout** button (or the **L** key) cycles through them:

- **Mission control** (default): the pilot view on the left; on the right the live **Detector race** (one lane per
  detector, a time bar that fills until it fires, ordered by finish) over the **Detection console**; a status strip along the bottom.
- **Cinematic**: the pilot view fills the screen; the top bar, strip and right-hand panel are translucent glass overlays.
- **Split**: the screen is split between flying and detection.

The top bar has the Beginner/FPV chips, a status pill (Honest, Spoofing, Detected) and one menu (Layout, Save,
Quality, Settings, shortcuts, How it works). The right panel switches between **Race, Console, Inspect, Log** and
**Benchmark**. The console starts in 3D (drag to orbit, wheel to zoom) with a 2D toggle. The bottom strip follows the flow
Fly → Spoof armed → Spoofing → Detected; attack sliders are in the Attack drawer, calibration and gamepad in Settings.
**How it works** opens on first run. "Save as default view" remembers the layout and panel. Layout, panel, spacing and
type sizes are driven by `data-` attributes on the page body (see `docs/UI-SPEC.md`).

## Controls

| Key | Action |
|---|---|
Mode 2 sticks: WASD is the left stick, the arrow keys are the right stick. Keys can be combined
(e.g. W + A = more throttle while yawing left). The two squares in the pilot view show the stick positions;
on a touch screen they are draggable sticks.

| Key | Action |
|---|---|
| W / S | Throttle up / down (Beginner: climb / descend; FPV: throttle stays where you leave it) |
| A / D | Yaw left / right |
| ↑ / ↓ | Pitch forward / back |
| ← / → | Roll left / right |
| M | Switch flight mode: Beginner (DJI-style, self-levelling, altitude hold) or FPV (acro / rate mode) |
| C | Switch camera: chase or on-board FPV |
| Enter | Respawn (also automatic 2 s after a crash) |
| Space | Start or stop the spoof |
| 1 – 4 | Jump A, Jump B, Drift, GPS glitch |
| R | Reset the track and counters |

A gamepad, or an RC radio in USB joystick mode, also works (axes 0,1 = left stick, 2,3 = right; change the
mapping in the controls panel).

## How the code is laid out

The most important rule is the **truth firewall**: only the simulation side reads the true position.

```
js/
  config.js      every constant (noise levels, flight model, receiver sites, detector list)
  rng.js         seeded random numbers so runs repeat exactly

  ── simulation side (may read truth) ──────────────────────────────
  quad.js        3-D quadcopter: rigid body, acro (rate) and beginner (DJI-style) controllers
  flight.js      2-D point-mass drone + honest autopilot (used for calibration/benchmark flights)
  attacks.js     spoof models: Jump A, Jump B, Drift, and an honest GPS glitch
  broadcast.js   truth + attack offset -> frame {t, pos, vel, bearings}
  traj.js        autopilot trajectories and the recorder for your own flying

  ── detection side (frames only, never truth) ─────────────────────
  kalman.js      constant-velocity Kalman filters (2-D, 3-D) and the bias EKF used by D8
  detectors.js   D2–D8, each turns the frame stream into one test statistic

  ── evaluation ────────────────────────────────────────────────────
  calibrate.js   sets every threshold to the same false-alarm rate
  benchmark.js   Monte Carlo replay: random attack times, fresh noise
  render.js      2-D canvas drawing (detection console; pilot-view fallback without WebGL)
  view3d.js      3-D pilot view (three.js, vendored in js/vendor/): chase and FPV cameras
  sticks.js      Mode 2 stick input: keyboard, touch pads, gamepad
  layout.js      the three layouts (mission, cinematic, split), the right-panel switch and saved view (UI only)
  main.js        game loop, live scoring, UI wiring
```

## The math in one page

**Flight model** (per axis): `a ← a + (a_cmd − a)·dt/τ`, `v̇ = a − c·v`, `ṗ = v`. Top speed is `a_max / c ≈ 18 m/s`.

**Spoof**: the packet reports `y = p_true + b + noise`. The attack only controls `b`.
A smart attacker also reports `v_true + ḃ` so the packet stays consistent with itself.

**Kalman filter** (per axis, state `[p, v]`):
- Predict: `x̂⁻ = A x̂`, `P⁻ = A P Aᵀ + Q`, with `Q = σa²[[dt⁴/4, dt³/2], [dt³/2, dt²]]`
- Innovation: `ν = y − C x̂⁻`, `S = C P⁻ Cᵀ + R`
- Correct: `K = P⁻ Cᵀ S⁻¹`, `x̂ = x̂⁻ + Kν`, `P = (I − KC) P⁻`

**Detectors**

| ID | Statistic | Why it works / fails |
|---|---|---|
| D2 | `Σ_axes ((Δp/Δt − v̄_reported)/σ_axis)²`, v̄ = average of the two packets' velocities (χ², 3 dof) | Catches spoofs that forget to fake velocity. |
| D3 | `ε = νᵀS⁻¹ν` from a 3-D Kalman filter (χ², 3 dof, σa = 20 m/s²) | Instant, but a big σa lets slow steps pass as manoeuvres. |
| D4 | `Σ ε` over 5 packets | Steadier, slower. |
| D5 | CUSUM `g = clip(g + ε − dof − k, 0, 2·h)` (dof 3, k = 2), reset after each alarm | Builds up evidence for small persistent errors. |
| D6 | Ramp GLR on raw azimuth + elevation residuals | The bearing comes from the real emitter, so a drift makes the residual grow linearly. |
| D8 | Bias EKF, state `[p, v, b]` (azimuth + elevation updates), `T = b̂ᵀ P_bb⁻¹ b̂` | Estimates the broadcast offset directly from position + bearings. |
| D7 | `max(D3/h3, D8/h8)` | Fusion, calibrated as one detector. |

(D1, a plain speed limit, was retired: it only caught what D3 already catches.)

**Fair comparison**: every threshold is calibrated on honest, aggressive flying, separately for beginner and FPV
mode, so all detectors share one false-alarm rate (default 1 alarm episode per 10 minutes, reported with a 95%
confidence interval). Only then is detection delay compared.

**Observability**: with the broadcast alone, `y = p + b`. Since `p` and `b` only appear as a sum, a smooth
`b` can't be separated from real motion (rank-deficient observability matrix). The bearing measures `p`
without `b`, which makes `b` observable. That's why D6 and D8 (which use the bearings) are the only detectors that reliably catch drift.

## Ideas for v2

- Detection delay vs false-alarm curves (sweep α) for each detector
- EKF that fuses the bearings into the state instead of only checking them
- IMM filter (cruise + maneuver models) to cut false alarms during hard flying
- Separate decoy emitter scenario (scenario b)
- Python port of `detectors.js` for offline analysis and plots
