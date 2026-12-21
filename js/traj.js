// True trajectories for calibration and benchmarking: either flown by the autopilot
// or recorded from the human pilot. Stored at 20 Hz and linearly interpolated.
//
// Trajectory object: { dt, p: [[x, y(, z)], ...], v: [[vx, vy(, vz)], ...], T }
//   One CONTIGUOUS piece of flight. The 2-D autopilot gives 2-vectors; the recorded quad gives
//   3-vectors (x, y, altitude). sampleTraj interpolates every component the samples have.
//
// Recorder API (segment breaks, TF-35):
//   rec.push(state, dt)    sample the true state at 20 Hz while the pilot flies
//   rec.cut()              end the current segment. Call it on respawn, teleport or reset, so the
//                          jump to the spawn point is never spliced into the honest flight.
//                          The recorder also cuts by itself when a new sample lands more than
//                          `jumpCut` metres (default 5) from where the previous sample's velocity
//                          predicts, which catches a respawn even if the caller forgot to cut.
//   rec.trajs(minSec = 0)  every segment as its own trajectory object, oldest first,
//                          skipping segments shorter than minSec seconds
//   rec.traj()             the LONGEST segment (before any cut: the whole recording, as before)
//   rec.seconds            total recorded seconds over all segments
//   rec.longestSeconds     length of the longest segment (what a single-window benchmark can use)
//   rec.segments           number of non-empty segments
// Calibration consumers must treat segments separately: run the honest replay on each trajectory
// from rec.trajs() and pool the per-packet statistics, e.g.
//   for (const tr of rec.trajs(30)) append(collectHonest(tr, opts, seed, passes).stats)
// Never concatenate segments: interpolating across a break would replay the teleport as flight.
import { Drone, AutoPilot } from './flight.js';
import { makeRng } from './rng.js';

export function genAutoTraj(seed, minutes, rate = 20) {
  const r = makeRng(seed), d = new Drone(), ap = new AutoPilot(r);
  const dt = 1 / 60, every = Math.round(60 / rate), N = minutes * 3600;
  const p = [], v = [];
  for (let k = 0; k < N; k++) {
    if (k % every === 0) { p.push([...d.p]); v.push([...d.v]); }
    d.step(ap.cmd(d, dt), dt);
  }
  return { dt: 1 / rate, p, v, T: (p.length - 1) / rate };
}

export function sampleTraj(tr, t) {
  const f = Math.max(0, Math.min(tr.p.length - 1.0001, t / tr.dt));
  const i = Math.floor(f), a = f - i, j = i + 1;
  const L = A => A[i].map((x, c) => x + (A[j][c] - x) * a);
  return { p: L(tr.p), v: L(tr.v) };
}

// Records the human pilot's TRUE flight (only while moving) so it can be replayed
// with thousands of different spoofs and noise draws. Keeps the last 30 min over all segments.
export class Recorder {
  constructor(rate = 20, { maxSamples = 36000, jumpCut = 5 } = {}) {
    this.dt = 1 / rate; this.maxSamples = maxSamples; this.jumpCut = jumpCut;
    this.segs = [{ p: [], v: [] }]; this.n = 0; this.acc = 0;
  }

  push(st, dt) {
    this.acc += dt;
    while (this.acc >= this.dt) {
      this.acc -= this.dt;
      this._add(st);
    }
  }

  // Start a new segment (no-op if the current one is still empty). Drops the partial sample period.
  cut() {
    if (this.segs[this.segs.length - 1].p.length) this.segs.push({ p: [], v: [] });
    this.acc = 0;
  }

  _add(st) {
    let s = this.segs[this.segs.length - 1];
    const k = s.p.length - 1;
    if (k >= 0) {
      // Where the previous sample, moving at the mean of the two velocities, says this one should be.
      const q = s.p[k], u = s.v[k];
      let e2 = 0;
      for (let c = 0; c < q.length; c++) {
        const d = st.p[c] - (q[c] + 0.5 * (u[c] + st.v[c]) * this.dt);
        e2 += d * d;
      }
      if (e2 > this.jumpCut * this.jumpCut) { this.cut(); s = this.segs[this.segs.length - 1]; }
    }
    s.p.push([...st.p]); s.v.push([...st.v]); this.n++;
    while (this.n > this.maxSamples) {                 // drop the oldest sample
      const o = this.segs[0];
      o.p.shift(); o.v.shift(); this.n--;
      if (!o.p.length && this.segs.length > 1) this.segs.shift();
    }
  }

  get seconds() { return this.n * this.dt; }
  get segments() { return this.segs.filter(s => s.p.length).length; }
  get longestSeconds() { return Math.max(0, ...this.segs.map(s => s.p.length)) * this.dt; }

  _traj(s) { return { dt: this.dt, p: s.p.slice(), v: s.v.slice(), T: (s.p.length - 1) * this.dt }; }

  trajs(minSec = 0) {
    return this.segs.filter(s => s.p.length >= 2 && (s.p.length - 1) * this.dt >= minSec).map(s => this._traj(s));
  }

  traj() {
    let best = this.segs[0];
    for (const s of this.segs) if (s.p.length > best.p.length) best = s;
    return this._traj(best);
  }
}
