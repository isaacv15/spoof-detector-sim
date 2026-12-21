// Honest 3-D autopilots: scripted pilots that fly the REAL quad model (quad.js) in either flight mode,
// so calibration and benchmarking replay flights the human could actually fly. Simulation side only:
// this module reads the true drone state and must never be imported by detectors.js or kalman.js.
//
// Why this exists (TF-25): every threshold is set from honest flights so that all detectors share one
// false-alarm rate. That only holds if the honest flights look like the flights being scored. The old
// 2-D autopilot (flight.js) flies a point mass at ≤ ~18 m/s with gentle turns. A human in FPV (acro)
// mode flies up to ~40 m/s, brakes hard and flips, so thresholds calibrated on the 2-D track fire
// dozens of false alarms per 10 min in FPV flight. The receiver can't see the flight mode (Remote ID
// doesn't carry it), so calibration must cover BOTH modes with one mode-blind set of thresholds.
//
// How the code is laid out
//   BeginnerPilot   camera-drone style: random 3-D waypoints, random speed cap, random pauses. Its sticks go
//                   through Quad's self-levelling beginner controller (velocity command, ≤ vMax = 12 m/s).
//   FpvPilot        racing style: picks a desired acceleration, turns it into a thrust vector, then into
//                   body-RATE sticks through the inverse Betaflight rate curve, so the Quad acro controller
//                   flies it exactly as it would fly a human's sticks. 15–42 m/s, tilt up to 85°, hard
//                   brakes and full roll flips. A stopping-distance check keeps it off the walls.
//   genQuadTraj     runs a pilot + Quad at 120 Hz and stores the true state at `rate` Hz in the same
//                   {dt, p, v, T} format as traj.js (p and v are [x, y, z]), so sampleTraj() in traj.js
//                   (x, y) and sampleTraj3() here (x, y, z) both read it.
//   trajStats       kinematic summary of a stored track (speed / acceleration quantiles).
//
// Everything is seeded (rng.js): the same seed, minutes, mode and rate give the same track bit for bit.
// Flights start airborne at 30 m in the middle of the world with hover throttle.
import { Quad, QUAD, actualRate } from './quad.js';
import { CFG } from './config.js';
import { makeRng } from './rng.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const D2R = Math.PI / 180;

// Flight modes as the rest of the sim names them → the Quad controller that flies them.
export const AP_MODES = ['beginner', 'fpv'];
const QUAD_MODE = { beginner: 'beginner', fpv: 'acro', acro: 'acro' };

// Inverse of the monotonic Actual rate curve: wanted body rate (deg/s) → stick in [−1, 1] (bisection).
function invRate(wDeg, rc) {
  const t = clamp(wDeg, -rc.max, rc.max);
  let lo = -1, hi = 1;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (actualRate(m, rc) < t) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// Beginner pilot. The beginner controller takes the right stick as a horizontal velocity command in the
// heading frame (v = vMax·(ry·forward + rx·right)), the left stick as climb rate and yaw rate.
// Waypoints stay 60 m inside the walls and 5–100 m up; the pilot yaws toward the waypoint.
export class BeginnerPilot {
  constructor(rng) { this.r = rng; this.wp = null; this.stopT = 0; this.mode = 'go'; }

  pick() {
    const r = this.r, W = CFG.world;
    this.wp = [r.uni(60, W.w - 60), r.uni(60, W.h - 60), r.uni(5, 100)];
    this.lim = r.uni(0.4, 1);      // speed cap as a fraction of vMax
    this.kp = r.uni(0.2, 1.2);     // position gain (1/s): how eagerly it closes on the waypoint
    this.t = 0;
  }

  sticks(q, dt) {
    if (!this.wp) this.pick();
    this.t += dt;
    const p = q.p, R = q.R, Q = QUAD;
    if (this.stopT > 0) { this.stopT -= dt; return { lx: 0, ly: 0, rx: 0, ry: 0 }; }   // pause: hover
    const ex = this.wp[0] - p[0], ey = this.wp[1] - p[1], ez = this.wp[2] - p[2];
    if (Math.hypot(ex, ey) < 15 || this.t > 40) { this.pick(); if (this.r() < 0.3) this.stopT = this.r.uni(1, 3); }
    // wanted horizontal velocity, capped
    let vx = this.kp * ex, vy = this.kp * ey;
    const m = Math.hypot(vx, vy), cap = this.lim * Q.vMax;
    if (m > cap) { vx *= cap / m; vy *= cap / m; }
    // project onto the heading frame (forward f = nose direction in the horizontal plane)
    let fx = R[0], fy = R[3]; const n = Math.hypot(fx, fy) || 1; fx /= n; fy /= n;
    const ry = (vx * fx + vy * fy) / Q.vMax, rx = (vx * fy - vy * fx) / Q.vMax;
    let ly = clamp(0.6 * ez / (ez > 0 ? Q.climb : Q.desc), -1, 1);
    if (q.onGround) ly = 1;
    const psi = Math.atan2(R[3], R[0]), err = wrap(Math.atan2(ey, ex) - psi);
    const lx = -clamp(1.5 * err, -Q.yawRate, Q.yawRate) / Q.yawRate;
    return { lx, ly, rx: clamp(rx, -1, 1), ry: clamp(ry, -1, 1) };
  }
}

// FPV (acro) pilot. Acro sticks are body-rate commands and nothing self-levels, so the pilot works backwards:
//   1. wanted acceleration a (waypoint tracking, a hard brake, or the wall-safety brake);
//   2. thrust per unit mass F = a + g·ẑ + drag·v, with the tilt and total thrust clipped to what the airframe
//      can give (|F| ≤ 0.98·tw·g);
//   3. body rates that rotate the thrust axis b3 toward d = F/|F|: ω = k·Rᵀ(b3 × d);
//   4. yaw so the nose follows the horizontal velocity; throttle = (F·b3)/(tw·g);
//   5. rates → sticks through the inverse rate curve.
// A flip is a full-rate roll at low throttle until 360° has turned, only above 35 m.
export class FpvPilot {
  constructor(rng) { this.r = rng; this.wp = null; this.mode = 'go'; this.modeT = 0; this.flipA = 0; }

  pick() {
    const r = this.r, W = CFG.world;
    this.wp = [r.uni(90, W.w - 90), r.uni(90, W.h - 90), r.uni(8, 110)];
    this.vlim = r.uni(15, 42);       // horizontal speed cap (m/s)
    this.kp = r.uni(0.6, 2.5);       // position → velocity gain (1/s)
    this.kd = r.uni(2, 5);           // velocity → acceleration gain (1/s)
    this.tilt = r.uni(55, 85) * D2R; // max tilt from vertical
    this.t = 0;
  }

  sticks(q, dt) {
    const r = this.r, Q = QUAD, g = Q.g, p = q.p, v = q.v, R = q.R;
    if (!this.wp) this.pick();
    this.t += dt;
    if (this.mode === 'flip') {
      this.flipA += Math.abs(q.w[0]) * dt;
      if (this.flipA >= 2 * Math.PI - 0.3) this.mode = 'go';
      return { lx: 0, ly: -0.7, rx: this.flipDir, ry: 0 };
    }
    const ex = this.wp[0] - p[0], ey = this.wp[1] - p[1], ez = this.wp[2] - p[2];
    if (Math.hypot(ex, ey) < 25 || this.t > 30) {
      this.pick();
      const u = r();
      if (u < 0.2) { this.mode = 'brake'; this.modeT = r.uni(0.8, 2); this.kb = r.uni(2, 6); }
      else if (u < 0.35 && p[2] > 35) { this.mode = 'flip'; this.flipA = 0; this.flipDir = r() < 0.5 ? -1 : 1; }
    }
    // 1. wanted acceleration
    let ax, ay, az;
    if (this.mode === 'brake') {
      this.modeT -= dt; if (this.modeT <= 0) this.mode = 'go';
      ax = -this.kb * v[0]; ay = -this.kb * v[1]; az = 2 * (this.wp[2] - p[2]) - 2 * v[2];
    } else {
      let vx = this.kp * ex, vy = this.kp * ey;
      const vz = clamp(0.8 * ez, -15, 15);
      const m = Math.hypot(vx, vy); if (m > this.vlim) { vx *= this.vlim / m; vy *= this.vlim / m; }
      ax = this.kd * (vx - v[0]); ay = this.kd * (vy - v[1]); az = 3 * (vz - v[2]);
    }
    // wall safety: brake any axis whose stopping distance (v²/2a with a = 25 m/s², plus 15 m) reaches the wall
    const lim = [CFG.world.w, CFG.world.h], acc = [ax, ay];
    for (let i = 0; i < 2; i++) {
      const sd = v[i] * v[i] / 50 + 15;
      if ((v[i] > 0 && p[i] + sd > lim[i] - 10) || (v[i] < 0 && p[i] - sd < 10)) acc[i] = -6 * v[i];
    }
    if (p[2] < 5 && v[2] < 0) az = Math.max(az, -4 * v[2]);   // ground safety
    // 2. thrust vector, clipped to tilt and thrust limits
    const kdrag = Q.kLin + Q.kQuad * Math.hypot(v[0], v[1], v[2]);
    let Fx = acc[0] + kdrag * v[0], Fy = acc[1] + kdrag * v[1];
    let Fz = Math.max(0.2 * g, az + g + kdrag * v[2]);
    const hMax = Fz * Math.tan(this.tilt), h = Math.hypot(Fx, Fy);
    if (h > hMax) { Fx *= hMax / h; Fy *= hMax / h; }
    let Fn = Math.hypot(Fx, Fy, Fz); const Fmax = Q.tw * g * 0.98;
    if (Fn > Fmax) { const s = Fmax / Fn; Fx *= s; Fy *= s; Fz *= s; Fn = Fmax; }
    // 3. body rates toward the thrust direction: ω = k Rᵀ (b3 × d)
    const dx = Fx / Fn, dy = Fy / Fn, dz = Fz / Fn, bx = R[2], by = R[5], bz = R[8];
    const cx = by * dz - bz * dy, cy = bz * dx - bx * dz, cz = bx * dy - by * dx;
    const k = 14;
    const wp = k * (R[0] * cx + R[3] * cy + R[6] * cz), wq = k * (R[1] * cx + R[4] * cy + R[7] * cz);
    // 4. yaw: nose toward the horizontal velocity (world yaw rate mapped onto body z), and throttle
    const psi = Math.atan2(R[3], R[0]), hs = Math.hypot(v[0], v[1]);
    const psiDot = hs > 3 ? clamp(3 * wrap(Math.atan2(v[1], v[0]) - psi), -4, 4) : 0;
    const wr = psiDot * R[8];
    const thr = clamp((Fx * bx + Fy * by + Fz * bz) / (Q.tw * g), 0, 1);
    // 5. sticks
    return {
      rx: invRate(wp / D2R, Q.rates.roll), ry: invRate(wq / D2R, Q.rates.pitch),
      lx: invRate(-wr / D2R, Q.rates.yaw), ly: 2 * thr - 1
    };
  }
}

// Flies `minutes` of honest flight in `mode` ('beginner' | 'fpv'; 'acro' accepted) at 120 Hz physics and
// stores the true state at `rate` Hz. Returns {dt, p, v, T, mode, info}; info holds the safety counters
// (walls, crashed: both should stay 0) and the kinematic summary from trajStats().
export function genQuadTraj(seed, minutes, mode = 'beginner', rate = 20) {
  const qmode = QUAD_MODE[mode];
  if (!qmode) throw new Error(`unknown autopilot mode: ${mode}`);
  const r = makeRng(seed), W = CFG.world;
  const q = new Quad(W.w / 2, W.h / 2, 30);
  q.obstacles = false;                                  // calibration flights ignore obstacles
  const pilot = qmode === 'acro' ? new FpvPilot(r) : new BeginnerPilot(r);
  q.thr = 1 / QUAD.tw;                                  // start at hover throttle
  const dt = 1 / 120, every = Math.round(120 / rate), N = Math.round(minutes * 60 * 120);
  const p = [], v = [];
  let walls = 0, crashed = 0, flips = 0, vmax = 0, minWall = Infinity, zmin = Infinity, zmax = -Infinity;
  const mg = QUAD.wallMargin + 1e-6;
  for (let k = 0; k < N; k++) {
    if (k % every === 0) { p.push([q.p[0], q.p[1], q.p[2]]); v.push([q.v[0], q.v[1], q.v[2]]); }
    const before = pilot.mode;
    q.step(pilot.sticks(q, dt), qmode, dt);
    if (pilot.mode === 'flip' && before !== 'flip') flips++;
    const x = q.p[0], y = q.p[1], z = q.p[2];
    vmax = Math.max(vmax, Math.hypot(q.v[0], q.v[1]));
    minWall = Math.min(minWall, x, y, W.w - x, W.h - y);
    zmin = Math.min(zmin, z); zmax = Math.max(zmax, z);
    if (x <= mg || y <= mg || x >= W.w - mg || y >= W.h - mg) walls++;
    // Never expected; if it happens the test fails on `crashed`, and the flight continues from 30 m.
    if (q.crashed) { crashed++; q.reset(x, y, 30); q.thr = 1 / QUAD.tw; }
  }
  const tr = { dt: 1 / rate, p, v, T: (p.length - 1) / rate, mode: qmode === 'acro' ? 'fpv' : 'beginner' };
  tr.info = { ...trajStats(tr), vmaxPhys: vmax, walls, crashed, flips, minWall, zmin, zmax };
  return tr;
}

// Several honest flights for a mode-blind calibration set: one per mode, independent seeds.
export function genHonestSet(seed, minutesPerMode, rate = 20) {
  return AP_MODES.map((m, i) => genQuadTraj(seed + 1000 * i, minutesPerMode, m, rate));
}

// 3-D linear interpolation of a stored track (traj.js sampleTraj keeps x, y only).
export function sampleTraj3(tr, t) {
  const f = Math.max(0, Math.min(tr.p.length - 1.0001, t / tr.dt));
  const i = Math.floor(f), a = f - i, j = i + 1;
  const L = A => [A[i][0] + (A[j][0] - A[i][0]) * a, A[i][1] + (A[j][1] - A[i][1]) * a,
                  A[i][2] + (A[j][2] - A[i][2]) * a];
  return { p: L(tr.p), v: L(tr.v) };
}

// Horizontal speed and acceleration quantiles of a stored track. Acceleration is the finite difference of
// the stored velocity (|Δv_xy|/dt), the same quantity a 20 Hz recording of the human would give.
export function trajStats(tr) {
  const v = tr.v, acc = [], spd = v.map(x => Math.hypot(x[0], x[1]));
  for (let i = 1; i < v.length; i++) acc.push(Math.hypot(v[i][0] - v[i - 1][0], v[i][1] - v[i - 1][1]) / tr.dt);
  acc.sort((a, b) => a - b); spd.sort((a, b) => a - b);
  const qa = f => acc[Math.min(acc.length - 1, Math.floor(acc.length * f))];
  const qs = f => spd[Math.min(spd.length - 1, Math.floor(spd.length * f))];
  return { vmax: spd[spd.length - 1], v50: qs(0.5), v99: qs(0.99),
           a50: qa(0.5), a90: qa(0.9), a99: qa(0.99), amax: acc[acc.length - 1] };
}
