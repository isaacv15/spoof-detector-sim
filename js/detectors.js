// DETECTION SIDE — this module must never see the truth.
// Its only input is a frame from broadcast.js: { t, seq, pos: [x, y, z], vel: [vx, vy, vz], bearings: [{ rid, theta, phi }] },
// plus the fixed receiver sites and noise levels from config.js (things a real platform knows).
// Every detector turns the stream into one test statistic; an alarm is statistic > threshold.
//
// How the code is laid out
//   DetectorBank.process(frame)  one packet in → { D2, D3, D4, D5, D6, D8 } (the ids listed in config.js
//                                DETECTORS without `fuse`), or null while the track warms up.
//     D2  packet consistency: reported velocity vs the change in reported position, each axis divided by
//         its own noise, so the statistic is χ²(3) when honest (needs no track history).
//     D3  single-packet NIS of a 3-D constant-velocity Kalman filter (KF3D, σa = 20 m/s² for both modes).
//     D4  the same NIS summed over the last W packets.
//     D5  CUSUM on the NIS, capped at cap5 × threshold and reset to 0 when an alarm episode ends (TF-24).
//     D6  RF bearing: the signed azimuth and elevation residuals against the RAW reported position, tested
//         for a ramp with unknown start (3-D GLR). A drift makes the residual grow linearly, which this test integrates.
//     D8  bias EKF (kalman.js BiasEKF): estimates the broadcast offset b̂ from position + bearings;
//         statistic T = b̂ᵀ P_bb⁻¹ b̂, held at 0 for the first d8Warmup seconds of a track.
//   fuse(stats, h, members) / addFused(stats, h)
//     Fused detectors (D7 = max(D3/h3, D8/h8)) are computed OUTSIDE the bank, after thresholds exist
//     (TF-3), and calibrated as one unit.
//   cusumStep(state, eps, dof, h)
//     The D5 recursion. Exported so calibration can replay D5 for a candidate threshold from the stored
//     D3 stream: the cap and reset depend on the threshold, so the D5 stream does too.
import { CFG, DETECTORS } from './config.js';
import { KF3D, BiasEKF } from './kalman.js';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const D2R = Math.PI / 180;

// Ids the bank computes, and the fused detectors built from them.
export const FUSED = DETECTORS.filter(d => d.fuse);
export const BANK_IDS = DETECTORS.filter(d => !d.fuse).map(d => d.id);

// D5 — one CUSUM step: g = clip(g + ε − dof − k, 0, cap·h). Honest ε averages dof, so g hovers near 0;
// a persistent offset makes ε run above dof + k and g climbs. The cap bounds how long g takes to come
// back down; when an alarm episode ends (g falls back to h or below) g restarts from 0, as a CUSUM
// restarts after a detection. h = Infinity (before calibration) means no cap and no reset.
// state = { g, al } is updated in place; returns the new g.
export function cusumStep(st, eps, dof, h) {
  let g = st.g + eps - dof - CFG.det.k5;
  if (g < 0) g = 0;
  const cap = CFG.det.cap5 * h;
  if (g > cap) g = cap;
  const al = g > h;
  if (st.al && !al) g = 0;
  st.g = g; st.al = al;
  return g;
}

// A fused statistic: the worst member, each member scaled by its own threshold.
export function fuse(s, h, members) {
  let m = -Infinity;
  for (const id of members) { const v = s[id] / h[id]; if (v > m) m = v; }
  return m;
}

// Adds every fused detector to a bank output (in place). Needs the members' thresholds.
export function addFused(s, h) {
  if (s) for (const d of FUSED) s[d.id] = fuse(s, h, d.fuse);
  return s;
}

export class DetectorBank {
  // h: thresholds (only h.D5 is used inside the bank, for the CUSUM cap/reset; missing → none).
  // opts: only the receiver-side settings are kept (TF-32): bearing noise and packet rate.
  constructor(h, opts = {}) {
    this.h = h || {};
    this.bearingSigDeg = opts.bearingSigDeg ?? 1.5;
    this.rate = opts.rate ?? 2;
    const need = new Set(BANK_IDS);
    for (const d of FUSED) for (const m of d.fuse) need.add(m);
    this.ids = [...need];            // what process() returns: the bank detectors and every fused member
    const g = CFG.gps;
    this.sigP = [g.sigP, g.sigP, g.sigPz ?? g.sigP];
    this.sigV = [g.sigV, g.sigV, g["sigVz"] ?? g.sigV];   // same fallback as broadcast.js
    this.kf = new KF3D({ sigA: CFG.kf.sigA, sigP: g.sigP, sigPz: this.sigP[2] });
    this.useD6 = need.has('D6');
    this.ekf = need.has('D8') ? new BiasEKF({
      receivers: CFG.receivers, sigA: CFG.kf.sigA, qb: CFG.det.qb, nearR: CFG.det.nearR,
      sigP: g.sigP, sigPz: this.sigP[2], bearingSigDeg: this.bearingSigDeg
    }) : null;
    this.rids = CFG.receivers.map(r => r.id);
    this.chans = [...this.rids, ...this.rids.map(id => id + ':el')];   // D6 residual channels: azimuth, elevation
    this.rx = new Map(CFG.receivers.map(r => [r.id, r]));
    this.n = 0;
    this.win = [];
    this.c5 = { g: 0, al: false };   // D5 CUSUM state
    this.hist = [];                  // D6: recent { t, u: { channel: normalised residual } }
    this.d8 = null;                  // D8: latest EKF output { T, b, Pbb, p, v, ... } (for display)
    this.last = null;
    this.trace = null;               // read-only per-packet internals for the inspector panel (derived from frames only)
  }

  process(f) {
    this.n++;
    if (!this.last) {
      this.kf.init(f.pos);
      this.t0 = f.t;
      if (this.ekf) this.d8 = this.ekf.step(f);
      this.last = f;
      return null;
    }
    const dt = f.t - this.last.t;
    if (!(dt > 0)) return null;
    const s = {};

    // D2 — packet consistency. Per axis, r = Δp/Δt − (v_k + v_{k−1})/2 (trapezoid rule). Honest noise:
    // var r = 2σp²/Δt² (two position errors) + σv²/2 (average of two velocity errors). Dividing each axis
    // by its own variance keeps the larger altitude noise from swamping the horizontal axes.
    const dims = Math.min(3, f.pos.length, this.last.pos.length);
    let d2 = 0;
    const tr = { t: f.t, n: this.n, dt, d2: { dpdt: [], vavg: [], r: [], sd: [] }, kf: null, d6: null, d8: null };
    for (let i = 0; i < dims; i++) {
      const dpdt = (f.pos[i] - this.last.pos[i]) / dt, vavg = ((f.vel[i] || 0) + (this.last.vel[i] || 0)) / 2;
      const r = dpdt - vavg, v = 2 * this.sigP[i] ** 2 / (dt * dt) + this.sigV[i] ** 2 / 2;
      d2 += r * r / v;
      tr.d2.dpdt.push(dpdt); tr.d2.vavg.push(vavg); tr.d2.r.push(r); tr.d2.sd.push(Math.sqrt(v));
    }
    s.D2 = d2;

    // Kalman filter: predict, compare the new packet with the prediction, then correct.
    this.kf.predict(dt);
    const inn = this.kf.innov(f.pos);
    const kd = this.kf.dims;
    tr.kf = { z: f.pos.slice(0, kd), pred: this.kf.pos(), predSig: this.kf.sigPos(), nu: inn.nu, S: inn.S, eps: inn.eps, dof: inn.dof,
              K: inn.S.map((S, i) => this.kf.P[i][0] / S), Kv: inn.S.map((S, i) => this.kf.P[i][1] / S), post: null, postSig: null };
    s.D3 = inn.eps;                                   // NIS, χ²(3) when honest
    this.win.push(inn.eps);
    if (this.win.length > CFG.det.W) this.win.shift();
    let w = 0;
    for (const e of this.win) w += e;
    s.D4 = w;                                         // χ²(3W) when honest
    s.D5 = cusumStep(this.c5, inn.eps, inn.dof, this.h.D5 ?? Infinity);
    this.kf.update(inn);
    tr.kf.post = this.kf.pos(); tr.kf.postSig = this.kf.sigPos();
    tr.win = this.win.length; tr.g5 = this.c5.g;

    if (this.useD6) { s.D6 = this.bearingGLR(f); tr.d6 = { u: this.lastU, n: this.hist.length }; }
    if (this.ekf) {
      this.d8 = this.ekf.step(f);
      // The offset estimate needs some bearing geometry before its size means anything; until then D8 reads 0.
      s.D8 = this.d8 && f.t - this.t0 >= CFG.det.d8Warmup ? this.d8.T : 0;
      if (this.d8) tr.d8 = { T: this.d8.T, b: this.d8.b.slice(), Pbb: this.d8.Pbb, p: this.d8.p.slice(), nisPos: this.d8.nisPos, nisBrg: this.d8.nisBrg,
                             nBrg: this.d8.nBrg, warm: f.t - this.t0 < CFG.det.d8Warmup };
    }
    this.trace = tr;

    this.last = f;
    if (this.n <= CFG.det.warmup) { this.win.length = 0; this.c5.g = 0; this.c5.al = false; this.hist.length = 0; return null; }
    const o = {};
    for (const id of this.ids) o[id] = s[id];
    return o;
  }

  // D6 — the bearing points at the REAL emitter. Residual against the raw reported position, per receiver:
  //   azimuth    e = wrap(θ − atan2(y − r_y, x − r_x)),  var = σθ² + σp²/ρ²  (bearing noise + position noise seen at range ρ)
  //   elevation  e = wrap(φ − atan2(z − r_z, ρ)),        var = σθ² + ((Δz σp)² + (ρ σpz)²)/d⁴,  d² = ρ² + Δz²
  //              (only when the frame is 3-D and carries φ; it senses the drop in range a horizontal spoof causes)
  //   u = e/√var  (signed, ≈ N(0, 1) when honest); every (receiver, azimuth/elevation) pair is its own channel
  // A drift makes u grow like a ramp s·(t − τ) from an unknown start τ. For each candidate τ (each packet
  // time in the last glrWin seconds) the least-squares slope gives the log-likelihood ratio
  //   G(τ) = Σᵢ Aᵢ²/Bᵢ,  Aᵢ = Σₖ (tₖ − τ) uᵢₖ,  Bᵢ = Σₖ (tₖ − τ)²   (sum over packets after τ, per receiver i)
  // (per channel i, summed over all azimuth and elevation channels) and the statistic is max over τ. With τ just before the newest packet, G is that packet's χ², so a jump
  // is still caught at once. One backward pass with running sums makes it O(window) per packet.
  bearingGLR(f) {
    const sig = this.bearingSigDeg * D2R, sp2 = this.sigP[0] ** 2;
    const u = {};
    for (const b of f.bearings || []) {
      const r = this.rx.get(b.rid);
      if (!r || !Number.isFinite(b.theta)) continue;
      const dx = f.pos[0] - r.x, dy = f.pos[1] - r.y;
      const rho2 = Math.max(400, dx * dx + dy * dy);
      u[b.rid] = wrap(b.theta - Math.atan2(dy, dx)) / Math.sqrt(sig * sig + sp2 / rho2);
      if (f.pos.length > 2 && Number.isFinite(b.phi)) {
        const dz = f.pos[2] - (r.z || 0), d2 = rho2 + dz * dz;
        const v = sig * sig + ((dz * this.sigP[0]) ** 2 + rho2 * this.sigP[2] ** 2) / (d2 * d2);
        u[b.rid + ':el'] = wrap(b.phi - Math.atan2(dz, Math.hypot(dx, dy))) / Math.sqrt(v);
      }
    }
    this.lastU = u;
    const H = this.hist;
    H.push({ t: f.t, u });
    while (H.length > 1 && f.t - H[0].t >= CFG.det.glrWin) H.shift();
    const C = this.chans, R = C.length, K = H.length, t0 = f.t;   // times relative to the newest packet keep sums small
    const Su = new Float64Array(R), Stu = new Float64Array(R), St = new Float64Array(R), Stt = new Float64Array(R), N = new Float64Array(R);
    let best = 0;
    for (let a = K - 1; a >= 0; a--) {
      const t = H[a].t - t0, ua = H[a].u;
      for (let i = 0; i < R; i++) {
        const v = ua[C[i]];
        if (v === undefined) continue;
        Su[i] += v; Stu[i] += t * v; St[i] += t; Stt[i] += t * t; N[i]++;
      }
      const tau = (a === 0 ? H[0].t - 1 / this.rate : H[a - 1].t) - t0;
      let g = 0;
      for (let i = 0; i < R; i++) {
        if (!N[i]) continue;
        const A = Stu[i] - tau * Su[i], B = Stt[i] - 2 * tau * St[i] + N[i] * tau * tau;
        if (B > 0) g += A * A / B;
      }
      if (g > best) best = g;
    }
    return best;
  }
}
