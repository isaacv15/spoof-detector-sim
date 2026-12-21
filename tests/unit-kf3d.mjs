// Unit checks for the 3-D filters in js/kalman.js: KF3D (motion model for D3–D5) and BiasEKF (D8).
// Run: node tests/unit-kf3d.mjs   or   jsc -m tests/unit-kf3d.mjs
//
// What each group shows, and why it can fail:
//  - KF3D is KF2D per axis plus an altitude axis with its own noise. Checked against KF2D (exact), a hand
//    result, and NIS ~ χ²(3) on truth that follows the filter's own model. A wrong R_z breaks the z check.
//  - BiasEKF must (1) be consistent when truth follows its model, (2) stay quiet on honest flights,
//    (3) find a constant or drifting offset ONLY because the bearings see the true position: every offset
//    check is repeated with the bearings removed, and then the offset must stay invisible.
//
// Note on "T ≈ χ²(2)": T = b̂ᵀP_bb⁻¹b̂ is exactly the NEES of b when b = 0. It is χ²(2) (mean 2) when the
// truth follows the filter's model, which includes b wandering as a random walk (q_b). On an honest
// flight b is constant at 0, so P_bb is larger than the real error of b̂ and T averages about 1. That is
// the conservative side; the threshold comes from the shared calibration anyway.
import { KF2D, KF3D, BiasEKF } from '../js/kalman.js';
import { makeRng } from '../js/rng.js';
import { CFG } from '../js/config.js';
import { check, info, finish } from './lib/harness.mjs';

const f = (x, n = 2) => x.toFixed(n);
const sigP = CFG.gps.sigP, sigPz = 2.5, SIGA = 20, DT = 0.5;
const sigTh = 1.5 * Math.PI / 180;
const CHI2_3_95 = 7.815, CHI2_3_999 = 16.266, CHI2_2_999 = 13.816;
const RX = CFG.receivers;
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;

// Cholesky succeeds iff the symmetric matrix is positive definite.
function isPD(P) {
  const n = P.length, L = P.map(r => r.map(() => 0));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = P[i][j];
    for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    if (i === j) { if (!(s > 0)) return false; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) if (Math.abs(P[i][j] - P[j][i]) > 1e-9 * (1 + Math.abs(P[i][j]))) return false;
  return true;
}
const kfPD = kf => kf.P.every(P => P[0] > 0 && P[2] > 0 && P[0] * P[2] - P[1] * P[1] > 0);

// Bearings from the TRUE position (the radio wave leaves the real drone). Test-side code: it may see truth.
const bearingsOf = (rng, p, receivers = RX, el = true) =>
  receivers.map(r => {
    const b = { rid: r.id, theta: Math.atan2(p[1] - r.y, p[0] - r.x) + sigTh * rng.gauss() };
    if (el) b.phi = Math.atan2(p[2] - (r.z || 0), Math.hypot(p[0] - r.x, p[1] - r.y)) + sigTh * rng.gauss();
    return b;
  });
const frameOf = (rng, t, seq, p, b, bearings) => ({
  t, seq, pos: [p[0] + b[0] + sigP * rng.gauss(), p[1] + b[1] + sigP * rng.gauss(), p[2] + sigPz * rng.gauss()],
  vel: [0, 0, 0], bearings
});

// =============================== KF3D ===============================

// K1. x and y of KF3D are KF2D exactly (same σa, σp); z just adds a third axis.
{
  const rng = makeRng(11), a = new KF2D(SIGA, sigP), b = new KF3D({ sigA: SIGA, sigP, sigPz });
  let d = 0, t = 0;
  for (let k = 0; k < 300; k++) {
    const z = [50 * Math.sin(k / 20) + rng.gauss(), 3 * k + rng.gauss(), 40 + 2 * rng.gauss()];
    if (!a.ready) { a.init(z); b.init(z); continue; }
    const dt = DT * (rng() < 0.1 ? 2 : 1); t += dt;
    a.predict(dt); b.predict(dt);
    const ia = a.innov(z), ib = b.innov(z); a.update(ia); b.update(ib);
    for (let i = 0; i < 2; i++) d = Math.max(d, Math.abs(ia.nu[i] - ib.nu[i]), Math.abs(ia.S[i] - ib.S[i]),
      Math.abs(a.x[i][0] - b.x[i][0]), Math.abs(a.x[i][1] - b.x[i][1]), ...a.P[i].map((v, j) => Math.abs(v - b.P[i][j])));
  }
  check('K1 KF3D x/y reproduce KF2D exactly (same σa, σp)', d < 1e-9, `max difference ${d.toExponential(1)} over 300 packets`);
}

// K2. Hand result for the first predict: P11 = R + dt²·Pv0 + σa² dt⁴/4, S = P11 + R.
//   x: 2.25 + 0.25·100 + 400·0.0625/4 = 33.5, S = 35.75;  z: 6.25 + 25 + 6.25 = 37.5, S = 43.75
{
  const kf = new KF3D(); kf.init([10, 20, 30]); kf.predict(DT);
  const inn = kf.innov([13, 20, 25]);
  const epsHand = 9 / 35.75 + 0 + 25 / 43.75;
  check('K2 first step matches the hand result (defaults σa 20, σp 1.5, σz 2.5)',
    Math.abs(inn.S[0] - 35.75) < 1e-12 && Math.abs(inn.S[2] - 43.75) < 1e-12 && Math.abs(inn.eps - epsHand) < 1e-12 && inn.dof === 3,
    `S = [${inn.S.map(x => f(x))}], ε = ${f(inn.eps, 4)} (hand ${f(epsHand, 4)})`);
}

// Truth that follows the filter's model: white acceleration σa held over each interval, per axis.
function kfRun({ seed, N, drop = 0, filter = {} }) {
  const rng = makeRng(seed), kf = new KF3D(filter);
  const p = [0, 0, 50], v = [5, -3, 0];
  const eps = [], epsZ = []; let gap = 0, pd = true;
  for (let k = 0; k < N; k++) {
    if (k > 0) for (let i = 0; i < 3; i++) {
      const a = SIGA * rng.gauss(); p[i] += v[i] * DT + 0.5 * a * DT * DT; v[i] += a * DT;
    }
    gap += DT;
    if (k > 0 && rng() < drop) continue;
    const z = [p[0] + sigP * rng.gauss(), p[1] + sigP * rng.gauss(), p[2] + sigPz * rng.gauss()];
    if (!kf.ready) { kf.init(z); gap = 0; continue; }
    const inn = kf.step(z, gap); gap = 0;
    if (!kfPD(kf)) pd = false;
    if (k < 20) continue;
    eps.push(inn.eps); epsZ.push(inn.nu[2] ** 2 / inn.S[2]);
  }
  return { eps, epsZ, pd };
}

// K3. Model-consistent truth: NIS ~ χ²(3); the altitude part alone ~ χ²(1).
{
  const r = kfRun({ seed: 303, N: 20000 });
  const m = mean(r.eps), mz = mean(r.epsZ), over = r.eps.filter(e => e > CHI2_3_95).length / r.eps.length;
  check('K3a matched model: NIS mean ≈ 3 (±0.2)', Math.abs(m - 3) < 0.2, `mean ${f(m, 3)} over ${r.eps.length} packets`);
  check('K3b altitude uses its own noise: z-axis NIS mean ≈ 1 (±0.07)', Math.abs(mz - 1) < 0.07, `mean ${f(mz, 3)}`);
  check('K3c NIS exceeds the χ²(3) 95 % point about 5 % of the time (±1.5 %)', Math.abs(over - 0.05) < 0.015, `${f(over * 100)} %`);
  check('K3d covariance stays positive definite', r.pd);
  const wrongZ = kfRun({ seed: 303, N: 20000, filter: { sigPz: sigP } });
  info(`same data with σz wrongly set to σp: z-axis NIS mean ${f(mean(wrongZ.epsZ), 3)} (why K3b can fail)`);
}

// K4. 5 % dropped packets (dt doubles across a gap).
{
  const r = kfRun({ seed: 404, N: 20000, drop: CFG.dropProb });
  check('K4 matched model with dropped packets: NIS mean ≈ 3 (±0.2), P stays PD', Math.abs(mean(r.eps) - 3) < 0.2 && r.pd,
    `mean ${f(mean(r.eps), 3)}`);
}

// K5. Jumps. σa = 20 is loose on purpose (it must fit acro flight), so a single-packet jump has to be
//     ≳ 20 m to stand out: a 50 m horizontal jump (Jump A scatters up to 80 m) or a 30 m altitude jump.
{
  const track = () => {
    const rng = makeRng(505), kf = new KF3D(); const p = [0, 0, 40];
    kf.init([...p]); let maxEps = 0;
    for (let k = 0; k < 100; k++) {
      p[0] += 10 * DT;
      const inn = kf.step([p[0] + sigP * rng.gauss(), sigP * rng.gauss(), 40 + sigPz * rng.gauss()], DT);
      if (k > 10) maxEps = Math.max(maxEps, inn.eps);
    }
    kf.predict(DT); p[0] += 10 * DT;
    return { kf, p, maxEps };
  };
  const a = track(), epsH = a.kf.innov([a.p[0] + 50, 0, 40]).eps, eps30 = a.kf.innov([a.p[0] + 30, 0, 40]).eps;
  const b = track(), epsZ = b.kf.innov([b.p[0], 0, 70]).eps;
  check('K5a 50 m horizontal jump: NIS > 5 × χ²(3) 99.9 % point', epsH > 5 * CHI2_3_999, `NIS ${f(epsH, 1)} (honest max before ${f(a.maxEps, 1)})`);
  check('K5b 30 m altitude jump: NIS > χ²(3) 99.9 % point', epsZ > CHI2_3_999, `NIS ${f(epsZ, 1)}`);
  info(`30 m horizontal jump: NIS ${f(eps30, 1)}; predicted S per axis x ${f(a.kf.innov([0, 0, 0]).S[0])} m², z ${f(a.kf.innov([0, 0, 0]).S[2])} m²`);
}

// K6. 2-D positions still work (dof 2), for frames without altitude.
{
  const kf = new KF3D(); kf.init([0, 0]); const inn = kf.step([1, 1], DT);
  check('K6 a 2-vector position gives a 2-dof filter', kf.dims === 2 && inn.dof === 2 && inn.nu.length === 2);
}

// ============================= BiasEKF =============================
const ekfOpts = { receivers: RX, sigA: SIGA, qb: 2, sigP, sigPz, bearingSigDeg: 1.5 };
let allPD = true;
const noteP = ekf => { if (!isPD(ekf.P)) allPD = false; };

// Realistic honest flight: mean-reverting random acceleration around the middle of the field
// (amp 2 → ~12 m/s top speed, beginner-like; amp 10 → ~55 m/s, acro-like). Integrated in 10 substeps.
// bias(t) is the broadcast offset the attacker adds (horizontal). noBrg drops every bearing.
function flight({ seed, N, amp = 4, bias = () => [0, 0], noBrg = false, receivers = RX, centre = [400, 250, 40], opts = {} }) {
  const rng = makeRng(seed), ekf = new BiasEKF({ ...ekfOpts, receivers, ...opts });
  const p = [...centre], v = [0, 0, 0], a = [0, 0, 0], out = [];
  for (let k = 0; k < N; k++) {
    const t = k * DT;
    if (k > 0) for (let s = 0; s < 10; s++) {
      const h = DT / 10;
      for (let i = 0; i < 3; i++) {
        if (s === 0) a[i] = amp * rng.gauss();
        const ai = a[i] - 0.02 * (p[i] - centre[i]) - 0.15 * v[i];
        p[i] += v[i] * h; v[i] += ai * h;
      }
    }
    const b = bias(t);
    const r = ekf.step(frameOf(rng, t, k, p, b, noBrg ? [] : bearingsOf(rng, p, receivers)));
    noteP(ekf);
    out.push({ t, r, b, p: [...p], speed: Math.hypot(...v) });
  }
  return out;
}
const window = (o, t0, t1) => o.filter(x => x.t >= t0 && x.t < t1);

// B1. Model-consistent truth (CV σa 20 and b a random walk with q_b): NEES of b ~ χ²(2), and b is
//     actually learned (σ_b shrinks far below its 20 m prior). Trials stop if the truth comes within
//     150 m of a receiver, where the bearing linearisation is poor (reported below).
{
  let s = 0, n = 0, sClose = 0, nClose = 0; const sigB = [];
  for (let trial = 1; trial <= 300; trial++) {
    const rng = makeRng(1000 + trial), ekf = new BiasEKF(ekfOpts);
    const p = [400 + 50 * rng.gauss(), 300 + 50 * rng.gauss(), 40], v = [0, 1, 2].map(() => 10 * rng.gauss());
    const b = [20 * rng.gauss(), 20 * rng.gauss()];
    let close = false;
    for (let k = 0; k < 40; k++) {
      if (k > 0) {
        for (let i = 0; i < 3; i++) { const a = SIGA * rng.gauss(); p[i] += v[i] * DT + 0.5 * a * DT * DT; v[i] += a * DT; }
        for (let i = 0; i < 2; i++) b[i] += Math.sqrt(2 * DT) * rng.gauss();
      }
      if (Math.min(...RX.map(r => Math.hypot(p[0] - r.x, p[1] - r.y))) < 150) close = true;
      const r = ekf.step(frameOf(rng, k * DT, k, p, b, bearingsOf(rng, p)));
      noteP(ekf);
      const e = [b[0] - r.b[0], b[1] - r.b[1]], [[A, C], [, D]] = r.Pbb;
      const nees = (D * e[0] ** 2 - 2 * C * e[0] * e[1] + A * e[1] ** 2) / (A * D - C * C);
      if (close) { sClose += nees; nClose++; } else { s += nees; n++; }
      if (k === 39 && !close) sigB.push(Math.sqrt(Math.max(A, D)));
    }
  }
  const sb = mean(sigB);
  check('B1a model-consistent truth: NEES of b̂ ≈ χ²(2), mean 2 (±0.2)', Math.abs(s / n - 2) < 0.2, `mean ${f(s / n, 3)} over ${n} packets`);
  check('B1b the bearings make b observable: σ_b after 20 s < 6 m (prior 20 m)', sb < 6, `mean σ_b ${f(sb)} m`);
  info(`frames after the truth passed within 150 m of a receiver: NEES mean ${f(sClose / nClose)} over ${nClose} (linearisation; overconfident)`);
}

let honestMeanT = 0;
// B2. Honest flights (b = 0), beginner-like and acro-like: T stays small and its tail is no heavier
//     than χ²(2). The lower bound fails if the bearings are ignored (then P_bb stays huge and T ≈ 0).
for (const [label, amp] of [['beginner-like', 2], ['acro-like', 10]]) {
  const T = [], vmax = [];
  for (let seed = 1; seed <= 4; seed++) {
    const o = flight({ seed: 20 + seed, N: 2400, amp });
    for (const x of o.slice(20)) { T.push(x.r.T); vmax.push(x.speed); }
  }
  const m = mean(T), over = T.filter(x => x > CHI2_2_999).length / T.length;
  honestMeanT = Math.max(honestMeanT, m);
  check(`B2 honest ${label}: mean T in [0.5, 2], P(T > χ²(2) 99.9 % point) ≤ 0.1 %`, m >= 0.5 && m <= 2 && over <= 0.001,
    `mean T ${f(m)}, ${f(over * 100, 3)} % over, max T ${f(Math.max(...T), 1)}, top speed ${f(Math.max(...vmax), 1)} m/s, ${T.length} packets`);
}

// B3. A 10 m offset switched on at t = 20 s, in four directions. b̂ converges to it and T rises far above
//     honest. With no bearings the same offset is invisible (broadcast alone sees only p + b).
//     Mid-field σ_b is ~2.5–3.5 m (q_b = 2 keeps the filter able to follow a drift), so 10 m is only ~3–4σ:
//     T ≈ 9–18, near the top of the honest range. A step that small is a marginal catch for D8 by design.
{
  const errs = [], Tset = [], Tnob = [], bnob = [];
  for (const [j, ang] of [0, 90, 180, 270].entries()) {
    const off = [10 * Math.cos(ang * Math.PI / 180), 10 * Math.sin(ang * Math.PI / 180)];
    const bias = t => (t >= 20 ? off : [0, 0]);
    const o = window(flight({ seed: 40 + j, N: 240, bias }), 60, 120);
    const bm = [mean(o.map(x => x.r.b[0])), mean(o.map(x => x.r.b[1]))];
    errs.push(Math.hypot(bm[0] - off[0], bm[1] - off[1]));
    Tset.push(mean(o.map(x => x.r.T)));
    const n = window(flight({ seed: 40 + j, N: 240, bias, noBrg: true }), 60, 120);
    Tnob.push(Math.max(...n.map(x => x.r.T))); bnob.push(Math.max(...n.map(x => Math.hypot(...x.r.b))));
  }
  check('B3a 10 m offset: mean b̂ over 40–100 s after onset within 2 m of the offset (4 directions)', Math.max(...errs) < 2,
    `errors ${errs.map(e => f(e)).join(', ')} m`);
  check('B3b 10 m offset: settled mean T > 5 × the honest mean T in every direction', Math.min(...Tset) > 5 * honestMeanT,
    `mean T ${Tset.map(x => f(x, 1)).join(', ')} vs honest ${f(honestMeanT)}; χ²(2) 99.9 % point ${CHI2_2_999}`);
  check('B3c without bearings the 10 m offset is invisible: |b̂| < 1 m, T < 1', Math.max(...bnob) < 1 && Math.max(...Tnob) < 1,
    `max |b̂| ${f(Math.max(...bnob))} m, max T ${f(Math.max(...Tnob), 3)}`);
}

// B4. A constant 30 m offset present from the very first packet (spoof active at takeoff):
//     b̂ settles on it within 20 s (design-doc test) and T stays far above threshold.
{
  const off = [24, -18];   // |off| = 30 m
  const o = flight({ seed: 61, N: 160, bias: () => off });
  const late = window(o, 20, 80);
  const err = late.map(x => Math.hypot(x.r.b[0] - off[0], x.r.b[1] - off[1]));
  const bm = [mean(late.map(x => x.r.b[0])), mean(late.map(x => x.r.b[1]))];
  const mErr = Math.hypot(bm[0] - off[0], bm[1] - off[1]), minT = Math.min(...late.map(x => x.r.T));
  check('B4 30 m offset from takeoff: from 20 s on, mean b̂ within 2 m, every packet within 8 m, min T > 2 × 13.8',
    mErr < 2 && Math.max(...err) < 8 && minT > 2 * CHI2_2_999,
    `mean error ${f(mErr)} m, worst ${f(Math.max(...err))} m, RMS ${f(Math.sqrt(mean(err.map(e => e * e))))} m, min T ${f(minT, 1)}`);
}

// B5. Smart slow drift at 1.5 m/s from t = 20 s: T keeps growing and b̂ follows the ramp.
//     Without bearings nothing shows (a drift is unobservable from the broadcast alone).
{
  const bias = t => (t >= 20 ? [1.5 * (t - 20), 0] : [0, 0]);
  const o = flight({ seed: 71, N: 200, bias });
  const seg = [[30, 40], [40, 50], [50, 60], [60, 70], [70, 80], [80, 100]].map(([a, b]) => mean(window(o, a, b).map(x => x.r.T)));
  const rising = seg.every((x, i) => i === 0 || x > seg[i - 1]);
  const cross = o.find(x => x.t >= 20 && x.r.T > CHI2_2_999);
  const end = o[o.length - 1], lag = end.b[0] - end.r.b[0];
  check('B5a drift: mean T rises in every 10 s segment from 30 s to 100 s', rising, `segment means ${seg.map(x => f(x, 1)).join(' → ')}`);
  check('B5b drift: T crosses the χ²(2) 99.9 % point within 30 s of onset', !!cross && cross.t - 20 < 30,
    cross ? `first at ${f(cross.t - 20, 1)} s after onset (offset then ${f(cross.b[0], 1)} m)` : 'never');
  check('B5c drift: b̂ follows the ramp, lag < 10 % of the offset at 100 s', Math.abs(lag) < 0.1 * end.b[0],
    `offset ${f(end.b[0], 1)} m, b̂ ${f(end.r.b[0], 1)} m`);
  const n = flight({ seed: 71, N: 200, bias, noBrg: true });
  check('B5d without bearings the drift is invisible: T < 1 throughout', Math.max(...n.map(x => x.r.T)) < 1,
    `max T ${f(Math.max(...n.map(x => x.r.T)), 3)}`);
}

// B6. Bearing wrap: a receiver due east of the drone measures θ ≈ ±π, so noise flips the sign of θ.
//     Without wrapping, every flip is a 2π innovation and the filter blows up.
{
  const rxWrap = [{ id: 'E', x: 750, y: 250 }, { id: 'S', x: 400, y: -150 }];
  const o = flight({ seed: 81, N: 600, amp: 0.5, receivers: rxWrap, centre: [400, 250, 40] });
  const flips = o.filter(x => x.r && Math.abs(Math.atan2(x.p[1] - 250, x.p[0] - 750)) > Math.PI - 3 * sigTh).length;
  const maxT = Math.max(...o.slice(20).map(x => x.r.T)), maxB = Math.max(...o.slice(20).map(x => Math.hypot(...x.r.b)));
  check('B6 bearings near ±π are wrapped: honest T stays below 13.8 and |b̂| < 10 m', maxT < CHI2_2_999 && maxB < 10,
    `max T ${f(maxT, 1)}, max |b̂| ${f(maxB)} m, ${flips} packets within 3σ of the ±π seam`);
}

// B7. P stays symmetric positive definite through every run above (honest, offsets, drift, wrap).
check('B7 BiasEKF covariance stays symmetric positive definite in every run', allPD);

// B8. Truth firewall: the filter may read only frame.{t, seq, pos, vel, bearings} (and rid/theta/phi per
//     bearing). Any other property access throws, so a leak of truth through the frame would fail here.
{
  const allowed = new Set(['t', 'seq', 'pos', 'vel', 'bearings']), touched = new Set();
  const guard = (obj, ok) => new Proxy(obj, { get(o, k) {
    if (typeof k === 'string' && !ok.has(k) && !(k in Array.prototype) && !/^\d+$/.test(k)) throw new Error(`read ${k}`);
    touched.add(k); return o[k];
  } });
  const rng = makeRng(91), ekf = new BiasEKF(ekfOpts);
  let err = null;
  try {
    for (let k = 0; k < 10; k++) {
      const fr = frameOf(rng, k * DT, k, [400, 250, 40], [0, 0], bearingsOf(rng, [400, 250, 40]));
      fr.truth = { p: [400, 250, 40] };   // a leaked field must never be read
      fr.bearings = fr.bearings.map(b => guard(b, new Set(['rid', 'theta', 'phi'])));
      ekf.step(guard(fr, allowed));
    }
  } catch (e) { err = e.message; }
  let needsRx = false; try { new BiasEKF({}); } catch (e) { needsRx = true; }
  check('B8 firewall: step() reads only frame fields, and the receiver sites come from the caller', !err && needsRx,
    err || `fields read: ${[...touched].filter(k => allowed.has(k)).join(', ')}`);
}

// B10. Elevation is used and adds information about the TRUE position (hence about b = z − p): with phi the update
//      runs 2 scalar updates per receiver (nBrg 4 instead of 2), the posterior σ_b and σ_pz after 20 s are no larger
//      than azimuth-only, and a 10 m horizontal offset is still recovered. (At 300 m range a 1.5° elevation error is
//      ~8 m, so the gain over the GPS altitude itself is small; reported below, not asserted.)
{
  const run = el => {
    const sz = [], sb = [], bErr = []; let nb = 0;
    for (let trial = 1; trial <= 40; trial++) {
      const rng = makeRng(2000 + trial), ekf = new BiasEKF(ekfOpts);
      const p = [380 + 40 * rng.gauss(), 280 + 40 * rng.gauss(), 40];
      let r;
      for (let k = 0; k < 40; k++) r = ekf.step(frameOf(rng, k * DT, k, p, [10, 0], bearingsOf(rng, p, RX, el)));
      noteP(ekf);
      nb = r.nBrg; sz.push(Math.sqrt(ekf.P[2][2])); sb.push(Math.sqrt(Math.max(r.Pbb[0][0], r.Pbb[1][1]))); bErr.push(Math.hypot(r.b[0] - 10, r.b[1]));
    }
    return { sz: mean(sz), sb: mean(sb), bErr: mean(bErr), nb };
  };
  const a = run(false), b = run(true);
  check('B10 elevation used (4 bearing updates), σ_b and σ_pz no larger than azimuth-only, 10 m offset still recovered within 3.5 m',
    a.nb === 2 && b.nb === 4 && b.sb <= a.sb * 1.02 && b.sz <= a.sz * 1.02 && b.bErr < 3.5,
    `σ_b ${f(a.sb)} → ${f(b.sb)} m, σ_pz ${f(a.sz)} → ${f(b.sz)} m, mean |b̂ − b| ${f(a.bErr)} → ${f(b.bErr)} m`);
}

// B11. Near a receiver the angles change fast with position, so the linearised update is overconfident.
//      Inflating the bearing noise within nearR (150 m) by (nearR/ρ)² keeps the honest NEES of b̂ lower
//      (closer to χ²(2) = 2) than the same filter without inflation, on a flight that stays within 150 m of R1.
{
  const run = nearR => {
    let s = 0, n = 0, maxT = 0;
    for (let trial = 1; trial <= 60; trial++) {
      const rng = makeRng(3000 + trial), ekf = new BiasEKF({ ...ekfOpts, nearR });
      const p = [RX[0].x + 60 + 30 * rng.gauss(), RX[0].y + 60 + 30 * rng.gauss(), 30], v = [8 * rng.gauss(), 8 * rng.gauss(), 1];
      for (let k = 0; k < 40; k++) {
        if (k > 0) for (let i = 0; i < 3; i++) { const a = 6 * rng.gauss(); p[i] += v[i] * DT + 0.5 * a * DT * DT; v[i] += a * DT; }
        const r = ekf.step(frameOf(rng, k * DT, k, p, [0, 0], bearingsOf(rng, p)));
        noteP(ekf);
        if (k >= 10) { const [[A, C], [, D]] = r.Pbb, e = r.b; s += (D * e[0] ** 2 - 2 * C * e[0] * e[1] + A * e[1] ** 2) / (A * D - C * C); n++; maxT = Math.max(maxT, r.T); }
      }
    }
    return { nees: s / n, maxT };
  };
  const off = run(0), on = run(150);
  check('B11 within 150 m of a receiver, noise inflation lowers the honest NEES of b̂ (nearer 2) and the false-alarm tail',
    on.nees < off.nees && on.maxT < off.maxT, `NEES ${f(off.nees)} → ${f(on.nees)}; max T ${f(off.maxT)} → ${f(on.maxT)}`);
}

// B9. A frame that is not newer than the last one is ignored (returns null, state unchanged).
{
  const rng = makeRng(99), ekf = new BiasEKF(ekfOpts);
  ekf.step(frameOf(rng, 0, 0, [400, 250, 40], [0, 0], bearingsOf(rng, [400, 250, 40])));
  ekf.step(frameOf(rng, 0.5, 1, [400, 250, 40], [0, 0], bearingsOf(rng, [400, 250, 40])));
  const x = ekf.x.slice(), r = ekf.step(frameOf(rng, 0.5, 2, [450, 250, 40], [0, 0], bearingsOf(rng, [400, 250, 40])));
  check('B9 a repeated timestamp is ignored', r === null && ekf.x.every((v, i) => v === x[i]));
}

finish('unit-kf3d');
