// True trajectories for calibration and benchmarking: either flown by the autopilot
// or recorded from the human pilot. Stored at 20 Hz and linearly interpolated.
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
  const L = A => [A[i][0] + (A[j][0] - A[i][0]) * a, A[i][1] + (A[j][1] - A[i][1]) * a];
  return { p: L(tr.p), v: L(tr.v) };
}

// Records the human pilot's TRUE flight (only while moving) so it can be replayed
// with thousands of different spoofs and noise draws.
export class Recorder {
  constructor(rate = 20) { this.dt = 1 / rate; this.p = []; this.v = []; this.acc = 0; }
  push(st, dt) {
    this.acc += dt;
    while (this.acc >= this.dt) {
      this.acc -= this.dt;
      this.p.push([...st.p]);
      this.v.push([...st.v]);
      if (this.p.length > 36000) { this.p.shift(); this.v.shift(); }   // keep 30 min
    }
  }
  get seconds() { return this.p.length * this.dt; }
  traj() { return { dt: this.dt, p: this.p.slice(), v: this.v.slice(), T: (this.p.length - 1) * this.dt }; }
}
