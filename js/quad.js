// 3D quadcopter: rigid-body model plus two flight controllers (FPV rate mode and a self-levelling
// beginner mode). Simulation side only: this is the TRUE drone.
//
// Frames and notation
//   World W: x east, y north, z up (ẑ). Body B: FLU, +x nose, +y left, +z thrust axis.
//   R    body → world rotation, row-major R[3i+j]; column 0 = nose, column 2 = thrust axis b3.
//   p, v world position / velocity (m, m/s).   ω = [p, q, r] body rates (rad/s) about +x, +y, +z.
//   Signs: p > 0 rolls the right side down, q > 0 pitches the nose down, r > 0 yaws left (CCW).
//   Heading ψ = atan2(R[3], R[0]) (nose angle from +x, CCW). Start: landed, level, nose north (ψ = 90°).
//
// Plant (both modes) — why each piece is there
//   Motors:  T' = (T_cmd − T) / τm          spin-up lag; T = throttle fraction 0..1
//   Thrust:  a_T = T · (T/W) · g · b3        thrust only along the body axis, so tilting is how a quad moves
//   Drag:    a_D = −(kLin + kQuad·|v|) · v   quadratic dominates at speed, linear keeps low speeds damped
//   Motion:  v' = a_T − g ẑ + a_D,  p' = v   (semi-implicit Euler)
//   Rates:   ω' = (ω_cmd − ω) / τω           the onboard rate loop is fast, so model it as a first-order lag
//   Attitude: R ← R · Exp([ω·dt]×)           exact for constant ω (Rodrigues), then Gram–Schmidt to stay orthonormal
//
// Controller 'acro' (FPV rate mode): the stick is a rate command, nothing self-levels.
//   ω_cmd = [ rate(rx), rate(ry), −rate(lx) ],  T_cmd = (ly + 1) / 2  (raw throttle, hover ≈ 1/(T/W))
//   Rates track the sticks at any throttle, including zero (air mode), so flips and dives stay controllable.
//   rate(x) is the Betaflight "Actual" curve, x ∈ [−1, 1], C = centre rate, M = max rate, e = expo:
//     s(x)    = |x| · ( e·x⁵ + (1 − e)·x )        shaped stick (s(±1) = ±1, s'(0) = 0)
//     rate(x) = C·x + max(0, M − C) · s(x)         slope at centre = C, value at full stick = M  (deg/s)
//
// Controller 'beginner' (camera-drone style): cascaded velocity → tilt → rate, self-levelling.
//   1. Right stick → target horizontal velocity in the heading frame: v_t = vMax·(ry·f + rx·r̂),
//      f = nose direction flattened, r̂ = f rotated −90°. Centred stick ⇒ v_t = 0 ⇒ auto-brake.
//   2. Left vertical → climb rate (+climb / −desc). Centred ⇒ altitude hold at the predicted stop height
//      z_h = z + v_z / Kvz. Descent slows near the ground (soft landing).
//   3. Desired acceleration a = [Kv(v_t − v_h), Kvz(v_zt − v_z)]. Required specific thrust vector
//      F = a + g ẑ + (kLin + kQuad|v|)·v (cancels gravity and drag), tilt-limited to tiltMax.
//   4. Throttle = (F · b3) / ((T/W)·g): projecting onto the current thrust axis is the tilt-compensated hover.
//   5. Attitude: ω_cmd,xy = Katt · Rᵀ(b3 × F/|F|) (rotate b3 toward F); yaw stick commands a WORLD yaw rate
//      ψ' = −yawRate·lx, mapped into the body as ψ'·Rᵀẑ so the attitude loop isn't fighting it.
//
// Ground, crash, walls
//   z clamps at 0. Ground contact latches crashed (motion freezes until reset()) when any of these hold:
//     v_z < −crashVz (hard vertical hit), horizontal speed > crashSkid (fast skim into the ground),
//     tilt > crashTilt with |v| > crashSpeed (tumbling in), or tilt > crashFlip (upside down, any speed).
//   While landed and not producing lift the craft sits level on its legs (rates drive it level, yaw frozen)
//   and Coulomb friction slows sliding at a constant μ·g (a skid, not an instant stop).
//   Horizontal walls keep the craft wallMargin inside CFG.world. Hitting one with normal speed v_n > crashWall
//   crashes; slower contact bounces: v_n → −e·v_n, and the sliding component loses μ·(1 + e)·v_n (impulse
//   friction). Beginner mode also has a soft keep-in fence: within the last fenceBuf + v/fenceK metres the
//   target velocity toward a wall shrinks as fenceK·(distance − fenceBuf), so it brakes before the wall.
//   Ceiling at QUAD.ceiling: the upward velocity component is zeroed.
//   Attitude error beyond 90° uses a unit-size b3 × d (and a fixed roll axis when exactly inverted), so the
//   self-levelling loops never stall at 180° where sin(error) = 0.
import { CFG, OBSTACLES } from './config.js';

const D2R = Math.PI / 180;

export const QUAD = {
  g: 9.81,              // gravity (m/s²)
  tw: 4.5,              // thrust-to-weight at full throttle (–); acro hover throttle = 1/tw ≈ 0.22.
                        //   Real freestyle quads are 8–10; lower is easier to fly on a keyboard.
  tauMotor: 0.025,      // motor spin-up time constant (s)
  tauRate: 0.03,        // body-rate tracking time constant (s)
  kLin: 0.1,            // linear drag (1/s)
  kQuad: 0.024,         // quadratic drag (1/m); ≈ 15 m/s at 35° tilt, ≈ 40 m/s flat-out in acro

  // Acro rate curves (Betaflight "Actual"): centre rate C (deg/s), max rate M (deg/s), expo e (0..1)
  rates: {
    roll:  { c: 150, max: 800, expo: 0.55 },
    pitch: { c: 150, max: 800, expo: 0.55 },
    yaw:   { c: 120, max: 500, expo: 0.5 }
  },

  // Beginner (self-levelling) mode
  vMax: 12,             // max horizontal speed (m/s)
  tiltMax: 35 * D2R,    // max tilt (rad)
  climb: 5,             // max climb rate (m/s)
  desc: 3,              // max descent rate (m/s)
  yawRate: 90 * D2R,    // yaw rate at full stick (rad/s)
  kv: 2.0,              // horizontal velocity loop gain (1/s)
  kvz: 3,               // vertical velocity loop gain (1/s)
  kAlt: 1.0,            // altitude-hold gain (1/s)
  kAtt: 8,              // attitude loop gain (1/s)
  rateMaxBeg: 4,        // body-rate limit in beginner mode (rad/s)
  db: 0.05,             // stick deadband for altitude hold / takeoff (–)
  landK: 1.0,           // descent limited to max(landMin, landK·z) near ground (1/s)
  landMin: 0.6,         // slowest final-descent rate (m/s)

  // Ground and world
  kLevel: 6,            // levelling gain while sitting on the ground (1/s)
  mu: 0.5,              // ground / wall friction coefficient (–); a ground skid decelerates at μ·g
  crashVz: 6,           // vertical impact speed that crashes (m/s)
  crashSkid: 8,         // horizontal speed at ground contact that crashes (m/s)
  crashTilt: 70 * D2R,  // tilt at touchdown that crashes when moving (rad)
  crashSpeed: 3,        // speed above which a tilted touchdown crashes (m/s)
  crashFlip: 90 * D2R,  // tilt at ground contact that always crashes: props or top on the ground (rad)
  crashWall: 6,         // wall impact speed (normal component) that crashes (m/s)
  wallBounce: 0.3,      // coefficient of restitution for a slow wall bump (–)
  fenceK: 0.5,          // beginner keep-in fence: target speed toward a wall per metre of room (1/s); kv/4 = no overshoot
  fenceBuf: 2,          // beginner keep-in fence: stop this far short of the wall (m)
  wallMargin: 5,        // keep-in distance from the world edges (m)
  obstR: 0.3,           // craft radius for obstacle contact (m)
  ceiling: 120          // max altitude (m)
};

// Betaflight "Actual" rate curve, deg/s for stick x ∈ [−1, 1] (formula in header).
export function actualRate(x, rc) {
  const ax = Math.abs(x), x5 = x * x * x * x * x;
  const s = ax * (rc.expo * x5 + (1 - rc.expo) * x);
  return rc.c * x + Math.max(0, rc.max - rc.c) * s;
}

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

export class Quad {
  constructor(x = CFG.world.w / 2, y = CFG.world.h / 2, z = 0) {
    this.p = new Float64Array(3);
    this.v = new Float64Array(3);
    this.R = new Float64Array(9);
    this.w = new Float64Array(3);
    this._wc = new Float64Array(3);   // commanded body rates (scratch)
    this._E = new Float64Array(9);    // rotation increment (scratch)
    this._T = new Float64Array(9);    // R·E product (scratch)
    this.obstacles = true;            // obstacle collision (pilot flight); calibration autopilots switch it off
    this.reset(x, y, z);
  }

  reset(x = CFG.world.w / 2, y = CFG.world.h / 2, z = 0) {
    this.p[0] = x; this.p[1] = y; this.p[2] = Math.max(0, z);
    this.v.fill(0); this.w.fill(0);
    // Level, nose north: nose (col 0) = +y, left (col 1) = −x, up (col 2) = +z
    this.R.set([0, -1, 0,
                1,  0, 0,
                0,  0, 1]);
    this.thr = 0;
    this.onGround = this.p[2] <= 0;
    this.crashed = false;
    this.mode = null;
    this.holding = false;
    this.zHold = this.p[2];
    this.psiLast = Math.PI / 2;
  }

  step(sticks, mode, dt) {
    if (this.crashed || !(dt > 0)) return;
    const Q = QUAD, g = Q.g, R = this.R, p = this.p, v = this.v, w = this.w, wc = this._wc;
    const lx = clamp(+sticks.lx || 0, -1, 1), ly = clamp(+sticks.ly || 0, -1, 1);
    const rx = clamp(+sticks.rx || 0, -1, 1), ry = clamp(+sticks.ry || 0, -1, 1);
    if (mode !== this.mode) { this.mode = mode; this.holding = false; }

    let thrCmd;
    if (mode === 'beginner') thrCmd = this._beginner(lx, ly, rx, ry);
    else {
      wc[0] = actualRate(rx, Q.rates.roll) * D2R;
      wc[1] = actualRate(ry, Q.rates.pitch) * D2R;
      wc[2] = -actualRate(lx, Q.rates.yaw) * D2R;
      thrCmd = (ly + 1) / 2;
    }

    // Sitting on the ground without enough lift: legs hold it level, no yaw
    if (this.onGround && this.thr * Q.tw * R[8] < 1) {
      this._attRates(0, 0, 1, Q.kLevel, 4);
      wc[2] = 0;
    }

    // Rate loop and motor lag (first-order)
    const ar = dt / (Q.tauRate + dt), am = dt / (Q.tauMotor + dt);
    w[0] += (wc[0] - w[0]) * ar; w[1] += (wc[1] - w[1]) * ar; w[2] += (wc[2] - w[2]) * ar;
    this.thr += (clamp(thrCmd, 0, 1) - this.thr) * am;

    // Translational dynamics
    const aT = this.thr * Q.tw * g;
    const sp = Math.hypot(v[0], v[1], v[2]), kd = Q.kLin + Q.kQuad * sp;
    v[0] += (aT * R[2] - kd * v[0]) * dt;
    v[1] += (aT * R[5] - kd * v[1]) * dt;
    v[2] += (aT * R[8] - g - kd * v[2]) * dt;
    p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;

    this._rotate(w[0] * dt, w[1] * dt, w[2] * dt);
    this._limits(dt);
  }

  // Beginner cascade; writes body-rate command into _wc, returns throttle command.
  _beginner(lx, ly, rx, ry) {
    const Q = QUAD, g = Q.g, R = this.R, p = this.p, v = this.v, wc = this._wc;

    // On the ground with the left stick not pushed up: motors idle (takeoff = push ly up)
    if (this.onGround && ly <= Q.db) {
      this.holding = false;
      wc[0] = wc[1] = wc[2] = 0;
      return 0;
    }

    // Heading frame from the flattened nose (keep last heading if the nose is near vertical)
    let fx = R[0], fy = R[3];
    const n = Math.hypot(fx, fy);
    if (n > 1e-3) { fx /= n; fy /= n; this.psiLast = Math.atan2(fy, fx); }
    else { fx = Math.cos(this.psiLast); fy = Math.sin(this.psiLast); }

    // 1. Target horizontal velocity (stick vector clipped to the unit circle); right r̂ = (fy, −fx)
    let sx = rx, sy = ry;
    const m = Math.hypot(sx, sy);
    if (m > 1) { sx /= m; sy /= m; }
    let vtx = Q.vMax * (sy * fx + sx * fy), vty = Q.vMax * (sy * fy - sx * fx);
    // Keep-in fence: limit the target speed toward each wall to fenceK · (room left − fenceBuf)
    const lo = Q.wallMargin + Q.fenceBuf, X = CFG.world.w - lo, Y = CFG.world.h - lo, kf = Q.fenceK;
    vtx = clamp(vtx, kf * (lo - p[0]), kf * (X - p[0]));
    vty = clamp(vty, kf * (lo - p[1]), kf * (Y - p[1]));

    // 2. Climb-rate command / altitude hold
    let vzt;
    if (Math.abs(ly) > Q.db) {
      this.holding = false;
      vzt = ly > 0 ? ly * Q.climb : ly * Q.desc;
    } else {
      if (!this.holding) {
        this.holding = true;
        this.zHold = clamp(p[2] + 0.5 * v[2] / Q.kvz, 0, Q.ceiling - 2);   // half the stopping distance: less overshoot on release
      }
      vzt = clamp(Q.kAlt * (this.zHold - p[2]), -Q.desc, Q.climb);
    }
    if (vzt < 0) vzt = Math.max(vzt, -Math.max(Q.landMin, Q.landK * p[2]));

    // 3. Required specific-thrust vector (gravity + drag cancelled), tilt-limited
    const kd = Q.kLin + Q.kQuad * Math.hypot(v[0], v[1], v[2]);
    let Fx = Q.kv * (vtx - v[0]) + kd * v[0];
    let Fy = Q.kv * (vty - v[1]) + kd * v[1];
    const Fz = Math.max(0.3 * g, g + Q.kvz * (vzt - v[2]) + kd * v[2]);
    const h = Math.hypot(Fx, Fy), hMax = Fz * Math.tan(Q.tiltMax);
    if (h > hMax) { Fx *= hMax / h; Fy *= hMax / h; }
    const Fn = Math.hypot(Fx, Fy, Fz);

    // 5. Attitude → body rates, plus world yaw rate mapped into the body (ψ'·Rᵀẑ = ψ'·row 2 of R)
    this._attRates(Fx / Fn, Fy / Fn, Fz / Fn, Q.kAtt, Q.rateMaxBeg);
    const psiDot = -Q.yawRate * lx;
    wc[0] += psiDot * R[6]; wc[1] += psiDot * R[7]; wc[2] = psiDot * R[8];

    // 4. Throttle: project F onto the current thrust axis (tilt-compensated hover)
    return (Fx * R[2] + Fy * R[5] + Fz * R[8]) / (Q.tw * g);
  }

  // Body rates that rotate b3 toward unit vector d: ω_xy = k · Rᵀ(b3 × d), clamped to ±lim.
  // |b3 × d| = sin(error) fades to 0 at 180°, so beyond 90° the error vector is held at unit size, and when
  // exactly inverted (b3 × d ≈ 0) the body roll axis is used: the craft rolls upright instead of stalling.
  _attRates(dx, dy, dz, k, lim) {
    const R = this.R, wc = this._wc;
    const bx = R[2], by = R[5], bz = R[8];
    let ex = by * dz - bz * dy, ey = bz * dx - bx * dz, ez = bx * dy - by * dx;
    if (bx * dx + by * dy + bz * dz < 0) {
      const s = Math.hypot(ex, ey, ez);
      if (s > 1e-6) { ex /= s; ey /= s; ez /= s; }
      else { ex = R[0]; ey = R[3]; ez = R[6]; }           // world nose axis → pure roll in the body
    }
    wc[0] = clamp(k * (R[0] * ex + R[3] * ey + R[6] * ez), -lim, lim);
    wc[1] = clamp(k * (R[1] * ex + R[4] * ey + R[7] * ez), -lim, lim);
    wc[2] = 0;
  }

  // R ← R · Exp([φ]×), φ = ω·dt.  Exp = (1 − bθ²)I + a[φ]× + bφφᵀ, a = sinθ/θ, b = (1 − cosθ)/θ².
  _rotate(x, y, z) {
    const R = this.R, E = this._E, T = this._T;
    const t2 = x * x + y * y + z * z;
    let a, b;
    if (t2 < 1e-8) { a = 1 - t2 / 6; b = 0.5 - t2 / 24; }
    else { const t = Math.sqrt(t2); a = Math.sin(t) / t; b = (1 - Math.cos(t)) / t2; }
    const d = 1 - b * t2;
    E[0] = d + b * x * x;      E[1] = -a * z + b * x * y; E[2] = a * y + b * x * z;
    E[3] = a * z + b * x * y;  E[4] = d + b * y * y;      E[5] = -a * x + b * y * z;
    E[6] = -a * y + b * x * z; E[7] = a * x + b * y * z;  E[8] = d + b * z * z;
    for (let i = 0; i < 3; i++) {
      const r0 = R[3 * i], r1 = R[3 * i + 1], r2 = R[3 * i + 2];
      T[3 * i]     = r0 * E[0] + r1 * E[3] + r2 * E[6];
      T[3 * i + 1] = r0 * E[1] + r1 * E[4] + r2 * E[7];
      T[3 * i + 2] = r0 * E[2] + r1 * E[5] + r2 * E[8];
    }
    // Gram–Schmidt on columns: nose c0, left c1, up c2 = c0 × c1
    let n = Math.hypot(T[0], T[3], T[6]);
    const ax = T[0] / n, ay = T[3] / n, az = T[6] / n;
    const dp = ax * T[1] + ay * T[4] + az * T[7];
    let bx = T[1] - dp * ax, by = T[4] - dp * ay, bz = T[7] - dp * az;
    n = Math.hypot(bx, by, bz); bx /= n; by /= n; bz /= n;
    R[0] = ax; R[3] = ay; R[6] = az;
    R[1] = bx; R[4] = by; R[7] = bz;
    R[2] = ay * bz - az * by; R[5] = az * bx - ax * bz; R[8] = ax * by - ay * bx;
  }

  // Ground contact, crash detection, walls and ceiling.
  _limits(dt) {
    const Q = QUAD, p = this.p, v = this.v;
    if (p[2] <= 0) {
      p[2] = 0;
      const vh = Math.hypot(v[0], v[1]), sp = Math.hypot(vh, v[2]);
      const tilt = Math.acos(clamp(this.R[8], -1, 1));
      if (-v[2] > Q.crashVz || vh > Q.crashSkid || tilt > Q.crashFlip || (tilt > Q.crashTilt && sp > Q.crashSpeed)) {
        this._crash();
        return;
      }
      if (v[2] < 0) v[2] = 0;
      this.onGround = true;
      // Coulomb skid: constant deceleration μ·g against the sliding direction, stopping exactly at 0
      if (vh > 0) { const f = Math.max(0, 1 - Q.mu * Q.g * dt / vh); v[0] *= f; v[1] *= f; }
    } else this.onGround = false;

    if (this.obstacles && this._hitObstacle()) { this._crash(); return; }
    if (p[2] > Q.ceiling) { p[2] = Q.ceiling; if (v[2] > 0) v[2] = 0; }
    const mg = Q.wallMargin, X = CFG.world.w - mg, Y = CFG.world.h - mg;
    if (p[0] < mg) { p[0] = mg; if (v[0] < 0 && this._wall(0, 1)) return; }
    else if (p[0] > X) { p[0] = X; if (v[0] > 0 && this._wall(0, 1)) return; }
    if (p[1] < mg) { p[1] = mg; if (v[1] < 0 && this._wall(1, 0)) return; }
    else if (p[1] > Y) { p[1] = Y; if (v[1] > 0 && this._wall(1, 0)) return; }
  }

  // Pillars (square prisms, ground to h) and gates (square frame, thickness 0.45, poles to the ground
  // when z0 > 0). The craft is a sphere of radius obstR; touching solid material is a crash.
  _hitObstacle() {
    const p = this.p, r = QUAD.obstR;
    for (const [x, y, w, h] of OBSTACLES.pillars) {
      if (Math.abs(p[0] - x) < w / 2 + r && Math.abs(p[1] - y) < w / 2 + r && p[2] < h + r) return true;
    }
    const t = 0.45;
    for (const [x, y, z0, yawDeg, a] of OBSTACLES.gates) {
      const psi = yawDeg * D2R, dx = p[0] - x, dy = p[1] - y;
      const d = Math.abs(dx * Math.cos(psi) + dy * Math.sin(psi));      // distance along the gate normal
      if (d > t / 2 + r) continue;
      const l = Math.abs(-dx * Math.sin(psi) + dy * Math.cos(psi)), z = p[2] - z0, o = a + 2 * t;
      if (l > o / 2 + r || z > o + r) continue;
      if (z < -r) { if (z0 > 0 && l < (a + t) / 2 + 0.15 + r && l > (a + t) / 2 - 0.15 - r) return true; continue; }
      if (l < a / 2 - r && z > t + r && z < o - t - r) continue;         // through the opening
      return true;
    }
    return false;
  }

  // Wall hit along axis n (0 = x, 1 = y), sliding axis t; velocity component v[n] points into the wall.
  // Returns true if the impact crashed the craft.
  _wall(n, t) {
    const Q = QUAD, v = this.v, vn = Math.abs(v[n]);
    if (vn > Q.crashWall) { this._crash(); return true; }
    v[n] = -Q.wallBounce * v[n];                                     // restitution
    const dvt = Math.min(Math.abs(v[t]), Q.mu * (1 + Q.wallBounce) * vn);   // impulse friction on the slide
    v[t] -= Math.sign(v[t]) * dvt;
    return false;
  }

  _crash() {
    this.crashed = true;
    this.v.fill(0); this.w.fill(0); this.thr = 0;
  }

  // Snapshot (fresh arrays, safe to keep). pitch > 0 = nose up, roll > 0 = right side down (HUD convention).
  state() {
    const R = this.R, v = this.v;
    return {
      p: [this.p[0], this.p[1], this.p[2]],
      v: [v[0], v[1], v[2]],
      R: Array.from(R),
      w: [this.w[0], this.w[1], this.w[2]],
      yaw: Math.atan2(R[3], R[0]),
      pitch: Math.asin(clamp(R[6], -1, 1)),
      roll: Math.atan2(R[7], R[8]),
      throttle: this.thr,
      onGround: this.onGround,
      crashed: this.crashed,
      speed: Math.hypot(v[0], v[1], v[2])
    };
  }
}
