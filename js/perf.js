// Frame-time overlay, toggled with F. It shows where each frame's main-thread time goes, so lag can be
// traced to a cause instead of guessed at. UI only: it never touches the simulation.
//
// What is measured (main.js brackets each part of its frame with performance.now()):
//   frame    time between two animation frames; fps = 1000 / frame
//   physics  the fixed-step loop: stick input, 120 Hz quad steps, packets and the detector bank
//   render   3-D pilot view (View3D.render) + 2-D detection console (drawConsole)
//   UI       DOM writes: scoreboard, status chips, HUD, stick dots
//   other    frame − (physics + render + UI): the browser's own work (style, layout, paint,
//            compositing) plus idle time until the next display refresh
// "render" is the CPU time to issue the drawing. The GPU draws afterwards, in parallel, so when the GPU
// is the bottleneck the frame time grows while "render" stays small. That is why the last line shows the
// pixel count of the 3-D view: GPU cost scales with it.
//
// Smoothing: each value is an exponential moving average, x ← x + α·(sample − x) with α = 0.05, i.e.
// roughly the mean of the last 1/α = 20 frames. "worst" is the longest single frame in the last second
// (a hitch the average hides). The overlay text is rewritten at most 4 times a second and only while it
// is visible, so measuring costs a few performance.now() calls per frame.
//
// For scripted profiling (dev pages): mark() starts a window, windowAvg() returns plain per-frame means
// over it, which are easier to compare between runs than the moving averages.

const KEYS = ['phys', 'r3d', 'r2d', 'ui'];
const ALPHA = 0.05;
const TEXT_MS = 250;     // overlay refresh period (≤ 4 Hz)

class Perf {
  constructor() {
    this.on = false;
    this.cur = { phys: 0, r3d: 0, r2d: 0, ui: 0 };              // this frame, ms
    this.ema = { frame: 0, phys: 0, r3d: 0, r2d: 0, ui: 0 };    // smoothed, ms
    this.win = null;                                             // profiling window sums
    this.el = null;
    this.info = null;                                            // () => extra line (resolution, quality)
    this._last = 0; this._worst = 0; this._worstShown = 0; this._worstT = 0; this._textT = 0;
  }

  // Creates the (hidden) overlay inside `parent`. `info` returns one more line of text, or ''.
  attach(parent, info) {
    const el = this.el = document.createElement('div');
    el.className = 'perf';
    el.hidden = true;
    el.setAttribute('aria-hidden', 'true');
    parent.append(el);
    this.info = info || null;
  }

  toggle(force) {
    this.on = force === undefined ? !this.on : !!force;
    if (this.el) this.el.hidden = !this.on;
    this._textT = 0;                                             // draw on the next frame
    return this.on;
  }

  // Add `ms` to section k ('phys' | 'r3d' | 'r2d' | 'ui') for the current frame.
  add(k, ms) { this.cur[k] += ms; }

  // Call once at the end of each animation frame with the frame's timestamp.
  frame(now) {
    const c = this.cur, e = this.ema, dt = this._last ? now - this._last : 0;
    this._last = now;
    if (dt > 0 && dt < 1000) {                                   // skip the first frame and returns from a hidden tab
      if (!e.frame) { e.frame = dt; for (const k of KEYS) e[k] = c[k]; }
      else {
        e.frame += ALPHA * (dt - e.frame);
        for (const k of KEYS) e[k] += ALPHA * (c[k] - e[k]);
      }
      if (dt > this._worst) this._worst = dt;
    }
    const w = this.win;
    if (w && dt > 0) {                                           // profiling window: every frame, slow ones too
      w.frames++; w.frame += dt;
      for (const k of KEYS) w[k] += c[k];
      if (dt > w.worst) w.worst = dt;
    }
    for (const k of KEYS) c[k] = 0;
    if (now - this._worstT >= 1000) { this._worstShown = this._worst; this._worst = 0; this._worstT = now; }
    if (this.on && this.el && now - this._textT >= TEXT_MS) { this._textT = now; this._draw(); }
  }

  mark() { this.win = { frames: 0, frame: 0, phys: 0, r3d: 0, r2d: 0, ui: 0, worst: 0 }; }

  windowAvg() {
    const w = this.win;
    if (!w || !w.frames) return null;
    const o = { frames: w.frames, worst: w.worst };
    for (const k of ['frame', ...KEYS]) o[k] = w[k] / w.frames;
    return o;
  }

  _draw() {
    const e = this.ema;
    if (!e.frame) { this.el.textContent = 'Frame time: measuring…'; return; }
    const f = x => x.toFixed(2).padStart(6);
    const render = e.r3d + e.r2d, js = e.phys + render + e.ui;
    const lines = [
      `${Math.round(1000 / e.frame)} fps · ${e.frame.toFixed(1)} ms/frame · worst ${this._worstShown.toFixed(1)} ms`,
      `physics ${f(e.phys)} ms`,
      `render  ${f(render)} ms  3D ${e.r3d.toFixed(2)} · console ${e.r2d.toFixed(2)}`,
      `UI      ${f(e.ui)} ms`,
      `other   ${f(Math.max(0, e.frame - js))} ms  browser + idle`
    ];
    const extra = this.info ? this.info() : '';
    if (extra) lines.push(extra);
    lines.push('F hides this');
    this.el.textContent = lines.join('\n');
  }
}

export const perf = new Perf();
