// Unit checks for js/detectors.js: DetectorBank (D2–D6, D8), cusumStep, fuse / addFused.
// Run: node tests/unit-detectors.mjs   or   jsc -m tests/unit-detectors.mjs
//
// What each group shows, and why it can fail:
//  - The bank must obey the truth firewall at runtime (reads only t, pos, vel, bearings of a frame).
//  - Each statistic has a known honest distribution (D2, D3 ≈ χ²(3)); a wrong normalisation moves the mean
//    or makes the D2 threshold depend on the altitude noise.
//  - D4 / D5 are exact functions of the D3 stream (window sum, CUSUM recursion); checked bit for bit.
//  - D5 must be capped and reset (TF-24), so it clears after a jump instead of staying latched.
//  - D6 (ramp GLR) and D8 (bias EKF) must catch what the packet-only detectors can't: a slow drift / offset.
//  - The bank keeps only receiver-side options (TF-32) and still runs on 2-D frames.
// Every frame is built by broadcast.js makeFrame (or by hand) on the test side, where truth is allowed.
import { DetectorBank, cusumStep, fuse, addFused, BANK_IDS, FUSED } from '../js/detectors.js';
import { makeFrame, bearingFrom } from '../js/broadcast.js';
import { makeAttack } from '../js/attacks.js';
import { CFG, DEFAULTS } from '../js/config.js';
import { makeRng } from '../js/rng.js';
import { check, info, finish, now } from './lib/harness.mjs';

const T0 = now();
const opts = { ...DEFAULTS };
const DT = 1 / opts.rate;
const f = (x, n = 2) => (x === undefined ? 'undefined' : Number.isFinite(x) ? x.toFixed(n) : String(x));
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const quant = (a, q) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const try_ = (fn, dflt) => { try { return fn(); } catch (e) { info(`threw: ${e.message}`); return dflt; } };

// Straight constant-velocity 3-D truth.
const line = (p0, v) => t => ({ p: p0.map((x, i) => x + v[i] * t), v: v.slice() });

// Flies `n` packets of truth(t) through makeFrame into `bank`; att(t, k) gives an attack object or null.
// Returns [{ t, s }] for every non-null output (no packet drops: the streams stay easy to reason about).
function fly(bank, truth, n, rng, att = () => null, map = fr => fr) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const t = k * DT;
    const s = bank.process(map(makeFrame(rng, t, k + 1, truth(t), att(t, k), opts)));
    if (s) out.push({ t, s });
  }
  return out;
}
const col = (rows, id) => rows.map(r => r.s[id]);

// ---------- 1. Truth firewall at runtime ----------
// Why: detectors.js / kalman.js may only see what a real platform receives; a stray truth read would void the sim.
{
  const read = new Set();
  const bank = new DetectorBank({}, opts), rng = makeRng(1), tr = line([300, 200, 40], [5, -3, 1]);
  try_(() => {
    for (let k = 0; k < 40; k++) {
      const t = k * DT, fr = makeFrame(rng, t, k + 1, tr(t), null, opts);
      fr.truth = tr(t);                                     // bait: must never be touched
      bank.process(new Proxy(fr, { get(o, key, rcv) { read.add(String(key)); return Reflect.get(o, key, rcv); } }));
    }
  });
  const allowed = new Set(['t', 'pos', 'vel', 'bearings']);
  const bad = [...read].filter(k => !allowed.has(k));
  check('1 truth firewall: process() reads only t/pos/vel/bearings, never truth', bad.length === 0 && !read.has('truth') && read.has('bearings'),
    `keys read: ${[...read].sort().join(', ')}${bad.length ? '; NOT allowed: ' + bad.join(', ') : ''}`);
}

// ---------- 2. Warm-up and output keys ----------
// Why: the first packet initialises the track and the next ones are unscored warm-up; the bank returns its own
// detectors plus fused members, never a fused detector (D7, built outside after calibration) nor the retired D1.
{
  const bank = new DetectorBank({}, opts), rng = makeRng(2), tr = line([300, 200, 40], [5, -3, 1]);
  const got = [];
  for (let k = 0; k < 12; k++) got.push(bank.process(makeFrame(rng, k * DT, k + 1, tr(k * DT), null, opts)));
  const firstObj = got.findIndex(s => s !== null);
  const W = CFG.det.warmup;
  const want = [...new Set([...BANK_IDS, ...FUSED.flatMap(d => d.fuse)])].sort();
  const keysOk = got.slice(firstObj).every(s => s && JSON.stringify(Object.keys(s).sort()) === JSON.stringify(want));
  const k0 = got[firstObj] ? Object.keys(got[firstObj]).sort().join(',') : 'none';
  check('2 warm-up: frames 1..warmup return null, then objects with exactly the bank ids (no D1, no D7)',
    firstObj === W && got.slice(0, W).every(s => s === null) && keysOk && want.join(',') === 'D2,D3,D4,D5,D6,D8'
      && got[firstObj] && !('D1' in got[firstObj]) && !('D7' in got[firstObj]),
    `warmup ${W}: first non-null at frame ${firstObj + 1}; keys ${k0}`);
}

// ---------- 3. D2 normalisation (χ²(3); threshold unaffected by σz) ----------
// Why: D2 divides each axis by its own noise, so it is χ²(3) when honest and its quantiles don't move when the
// altitude noise changes. Same seed → same unit-normal draws, so a correct normalisation gives the same D2.
{
  const tr = line([100, 200, 40], [10, 5, 2]), N = 4000;
  const runD2 = () => col(fly(new DetectorBank({}, opts), tr, N, makeRng(3)), 'D2');
  const keep = CFG.gps.sigPz;
  let a = [], b = [];
  try { CFG.gps.sigPz = 2.5; a = runD2(); CFG.gps.sigPz = 6; b = runD2(); } finally { CFG.gps.sigPz = keep; }
  const ma = mean(a), qa = quant(a, 0.999), qb = quant(b, 0.999), rel = Math.abs(qb - qa) / qa;
  check('3a D2 honest mean ≈ 3 (χ²(3)) on a straight 3-D flight', ma > 2.6 && ma < 3.4,
    `mean ${f(ma, 3)} over ${a.length} packets (σz 2.5)`);
  check('3b D2 99.9% quantile changes < 15% when σz goes 2.5 → 6', rel < 0.15 && CFG.gps.sigPz === keep,
    `q99.9 ${f(qa)} (σz 2.5) vs ${f(qb)} (σz 6), change ${f(100 * rel, 3)}%; mean at σz 6 ${f(mean(b), 3)}; σz restored to ${CFG.gps.sigPz}`);
}

// ---------- 4. D3 consistency and D4 = windowed sum of D3 ----------
// Why: truth that follows the filter's own model (acceleration ~ N(0, σa²) held over each packet interval) must
// give NIS ≈ χ²(3), mean 3; D4 is defined as the sum of the last W NIS values, so it must match exactly.
{
  const sa = CFG.kf.sigA, d3 = [];
  let worst = 0, nCmp = 0;
  for (let flight = 0; flight < 10; flight++) {
    const rng = makeRng(40 + flight), bank = new DetectorBank({}, opts);
    const p = [400, 250, 50], v = [0, 0, 0];
    const rows = [];
    for (let k = 0; k < 200; k++) {
      const s = bank.process(makeFrame(rng, k * DT, k + 1, { p: p.slice(), v: v.slice() }, null, opts));
      if (s) rows.push(s);
      for (let i = 0; i < 3; i++) { const acc = sa * rng.gauss(); p[i] += v[i] * DT + acc * DT * DT / 2; v[i] += acc * DT; }
    }
    for (let j = 0; j < rows.length; j++) {
      d3.push(rows[j].D3);
      let w = 0;
      for (let m = Math.max(0, j - CFG.det.W + 1); m <= j; m++) w += rows[m].D3;
      worst = Math.max(worst, Math.abs(rows[j].D4 - w) / Math.max(1, w)); nCmp++;
    }
  }
  const m3 = mean(d3);
  check('4a D3 mean NIS ≈ 3 on truth that follows the filter model (σa 20, dt 0.5)', m3 > 2.7 && m3 < 3.3,
    `mean ${f(m3, 3)} over ${d3.length} packets (10 flights)`);
  check('4b D4 equals the sum of the last W D3 values', worst < 1e-9, `W ${CFG.det.W}, ${nCmp} packets, worst rel. diff ${worst.toExponential(1)}`);
}

// ---------- shared jump flight for 5 and 6 ----------
// Straight honest line, then a permanent 150 m position offset from packet JK on (a fake attack object).
const JK = 60, JT = JK * DT, NJ = 240;
const jumpAtt = (t, k) => (k >= JK ? { b: [150, 0], bdot: [0, 0], spoofVel: false } : null);
const jumpLine = line([200, 150, 40], [6, 3, 0.5]);
const jumpRows = h => fly(new DetectorBank(h, opts), jumpLine, NJ, makeRng(5), jumpAtt);

// ---------- 5. D5 is the cusumStep recursion on the D3 stream ----------
// Why: calibration replays D5 from the stored D3 stream with cusumStep, which is only valid if the bank's D5
// is exactly that recursion (same state start after warm-up, same dof).
for (const [lbl, h] of [['h.D5 = 8', { D5: 8 }], ['h = {} (∞)', {}]]) {
  const rows = jumpRows(h), st = { g: 0, al: false };
  let diff = 0, firstBad = -1;
  rows.forEach((r, j) => {
    const g = cusumStep(st, r.s.D3, 3, h.D5 ?? Infinity);
    if (g !== r.s.D5) { diff++; if (firstBad < 0) firstBad = j; }
  });
  check(`5 D5 equals cusumStep replayed on D3, bit for bit (${lbl})`, diff === 0 && rows.length > 100,
    `${rows.length} packets incl. a 150 m jump, ${diff} mismatches${firstBad >= 0 ? ' (first at output ' + firstBad + ')' : ''}; max D5 ${f(Math.max(...col(rows, 'D5')), 1)}`);
}

// ---------- 6. D5 cap and reset (TF-24) ----------
// Why: an uncapped CUSUM keeps alarming long after a jump while the filter re-converges on the new track;
// capping at cap5·h and restarting at 0 when the episode ends makes it alarm fast and then clear.
{
  const h = 8, cap = CFG.det.cap5 * h;
  const rows = jumpRows({ D5: h });
  const g = col(rows, 'D5'), ts = rows.map(r => r.t);
  const iAl = rows.findIndex(r => r.t >= JT && r.s.D5 > h);
  const tAl = iAl >= 0 ? ts[iAl] - JT : Infinity;
  let iClr = -1;
  for (let j = Math.max(0, iAl); j < rows.length; j++) if (g[j] <= h) { iClr = j; break; }
  const tClr = iClr >= 0 ? ts[iClr] - JT : Infinity;
  const after = iClr >= 0 ? g.slice(iClr) : [];
  const maxG = Math.max(...g), maxAfter = after.length ? Math.max(...after) : NaN;
  const preMax = Math.max(...g.filter((_, j) => ts[j] < JT));
  check('6a D5 alarms within 1 s of a 150 m jump', tAl <= 1, `first alarm ${f(tAl, 1)} s after the jump (h ${h}); pre-jump max ${f(preMax)}`);
  check('6b D5 never exceeds cap5·h', maxG <= cap + 1e-12, `max ${f(maxG)} vs cap ${cap}`);
  check('6c D5 back to clear within 10 s and stays clear', tClr <= 10 && after.every(x => x <= h),
    `clear ${f(tClr, 1)} s after the jump; max over the remaining ${f(ts[ts.length - 1] - (ts[iClr] ?? 0), 0)} s: ${f(maxAfter)}`);
  let ends = 0, nonZero = 0;
  for (let j = 1; j < g.length; j++) if (g[j - 1] > h && g[j] <= h) { ends++; if (g[j] !== 0) nonZero++; }
  check('6d D5 is exactly 0 on the packet an alarm episode ends', ends > 0 && nonZero === 0, `${ends} episode end(s), ${nonZero} with g ≠ 0`);
  const gInf = col(jumpRows({}), 'D5');
  const lastBig = gInf.reduce((m, x, j) => (x > h ? j : m), -1);
  info(`uncapped (h = {}): D5 peaks at ${f(Math.max(...gInf), 1)} and stays above ${h} until ${f(rows[lastBig] ? rows[lastBig].t - JT : NaN, 1)} s after the jump`);
}

// ---------- 7. D6 ramp GLR ----------
{
  const sig = opts.bearingSigDeg * Math.PI / 180, sp2 = CFG.gps.sigP ** 2;
  const uOf = (pos, b) => {
    const r = CFG.receivers.find(x => x.id === b.rid), dx = pos[0] - r.x, dy = pos[1] - r.y;
    return wrap(b.theta - Math.atan2(dy, dx)) / Math.sqrt(sig * sig + sp2 / Math.max(400, dx * dx + dy * dy));
  };
  const chi = fr => fr.bearings.reduce((s, b) => s + uOf(fr.pos, b) ** 2, 0);

  // 7a. Why: the newest onset makes G equal that packet's χ², so D6 ≥ it always (a jump is caught at once);
  // with every earlier residual exactly 0, longer windows give A²/B ≤ that value, so D6 equals it.
  {
    const rng = makeRng(71), bank = new DetectorBank({}, opts), tr = line([300, 180, 40], [5, 2, 0]);
    let viol = 0, n = 0, minGap = Infinity;
    for (let k = 0; k < 120; k++) {
      const fr = makeFrame(rng, k * DT, k + 1, tr(k * DT), null, opts), s = bank.process(fr);
      if (!s) continue;
      const c = chi(fr); n++;
      if (s.D6 < c * (1 - 1e-12)) viol++;
      minGap = Math.min(minGap, s.D6 - c);
    }
    check('7a1 D6 ≥ the newest packet’s bearing χ² on noisy honest data', viol === 0 && n > 100, `${n} packets, ${viol} violations, min(D6 − χ²) ${f(minGap, 4)}`);

    const bank2 = new DetectorBank({}, opts);
    let s = null, fr = null;
    for (let k = 0; k < 30; k++) {
      const p = tr(k * DT).p;
      fr = { t: k * DT, seq: k + 1, pos: p.slice(), vel: [5, 2, 0], bearings: CFG.receivers.map(r => ({ rid: r.id, theta: Math.atan2(p[1] - r.y, p[0] - r.x) })) };
      if (k === 29) fr.bearings[0].theta += 5 * Math.PI / 180;   // only the newest bearing (R1) is off, by 5°
      s = bank2.process(fr);
    }
    const c = chi(fr), rel = Math.abs(s.D6 - c) / c;
    check('7a2 only the newest bearing off by 5° → D6 equals its single-frame χ²', rel < 1e-6, `D6 ${f(s.D6, 4)} vs Σu² ${f(c, 4)}, rel. diff ${rel.toExponential(1)}`);
  }

  // 7a3. Elevation channel: the frame carries phi, only the newest elevation at R2 is off by 4°, everything else exact.
  // D6 then equals that single elevation residual's χ²: u = e/√(σθ² + ((Δz σp)² + (ρ σpz)²)/d⁴), d² = ρ² + Δz².
  {
    const tr = line([300, 180, 40], [5, 2, 0]), bank = new DetectorBank({}, opts);
    let s = null, u2 = NaN;
    for (let k = 0; k < 30; k++) {
      const p = tr(k * DT).p;
      const fr = { t: k * DT, seq: k + 1, pos: p.slice(), vel: [5, 2, 0], bearings: CFG.receivers.map(r => ({
        rid: r.id, theta: Math.atan2(p[1] - r.y, p[0] - r.x), phi: Math.atan2(p[2] - r.z, Math.hypot(p[0] - r.x, p[1] - r.y)) })) };
      if (k === 29) {
        fr.bearings[1].phi += 4 * Math.PI / 180;
        const r = CFG.receivers[1], rho2 = Math.max(400, (p[0] - r.x) ** 2 + (p[1] - r.y) ** 2), dz = p[2] - r.z, d2 = rho2 + dz * dz;
        u2 = (4 * Math.PI / 180) ** 2 / (sig * sig + ((dz * CFG.gps.sigP) ** 2 + rho2 * (CFG.gps.sigPz ?? CFG.gps.sigP) ** 2) / (d2 * d2));
      }
      s = bank.process(fr);
    }
    const rel = Math.abs(s.D6 - u2) / u2;
    check('7a3 only the newest elevation (R2) off by 4° → D6 equals that elevation’s single-frame χ²', rel < 1e-6, `D6 ${f(s.D6, 4)} vs u² ${f(u2, 4)}, rel. diff ${rel.toExponential(1)}`);
    const bank0 = new DetectorBank({}, opts); let s0 = null;
    for (let k = 0; k < 30; k++) {
      const p = tr(k * DT).p;
      s0 = bank0.process({ t: k * DT, seq: k + 1, pos: p.slice(), vel: [5, 2, 0], bearings: CFG.receivers.map(r => ({
        rid: r.id, theta: Math.atan2(p[1] - r.y, p[0] - r.x), phi: Math.atan2(p[2] - r.z, Math.hypot(p[0] - r.x, p[1] - r.y)) })) });
    }
    check('7a4 exact azimuth + elevation → D6 = 0', Math.abs(s0.D6) < 1e-9, `D6 ${s0.D6.toExponential(1)}`);
  }

  // 7b/7c. Why: a smart drift keeps the packet self-consistent (D2–D5 blind) but the bearing residual grows like a
  // ramp, which the GLR integrates. Flight ~250–430 m from the receivers (the 580 m baseline keeps the
  // mid-field ≥ 290 m from both), drift starts after 20 s honest.
  {
    const tr = line([300, 200, 40], [4, 0.5, 0]), N = 120;
    const hon = col(fly(new DetectorBank({}, opts), tr, N, makeRng(72)), 'D6');
    check('7b D6 honest mean small', mean(hon) < 6, `mean ${f(mean(hon))}, max ${f(Math.max(...hon))} over ${hon.length} packets`);

    const times = [];
    for (let seed = 0; seed < 5; seed++) {
      const rng = makeRng(730 + seed), bank = new DetectorBank({}, opts);
      const t0 = 20, dOpts = { ...opts, smart: true, driftSpeed: 1.5 };
      const atk = makeAttack('drift', dOpts, makeRng(800 + seed), tr(t0));
      let a = null, tCross = Infinity;
      for (let k = 0; k < 2 * (t0 + 30); k++) {
        const t = k * DT;
        if (t >= t0) a = atk.update(DT, tr(t));
        const s = bank.process(makeFrame(rng, t, k + 1, tr(t), a, opts));
        if (s && t >= t0 && s.D6 > 17 && tCross === Infinity) tCross = t - t0;
      }
      times.push(tCross);
    }
    const worst = Math.max(...times);
    check('7c D6 catches a smart 1.5 m/s drift (D6 > 17) within 20 s', worst <= 20,
      `crossing times over 5 drift directions: ${times.map(x => f(x, 1)).join(', ')} s`);
  }

  // 7d. Why: the GLR is a max over every onset in a 30 s window; it must stay cheap enough for live use.
  {
    const bank = new DetectorBank({}, opts), rng = makeRng(74), tr = line([300, 200, 40], [3, 1, 0]);
    const frames = [];
    for (let k = 0; k < 2000; k++) frames.push(makeFrame(rng, k * DT, k + 1, tr(k * DT), null, opts));
    const t1 = now();
    for (const fr of frames) bank.process(fr);
    const ms = now() - t1;
    check('7d whole bank: 2000 packets in < 2 s', ms < 2000, `${f(ms, 0)} ms, ${f(1000 * ms / 2000, 1)} µs per packet`);
  }
}

// ---------- 8. D8 bias EKF ----------
// Why: D8 estimates the broadcast offset from position + bearings; honest it stays near χ²(2) or below, and a
// constant offset (invisible to the packet-only detectors once the filter re-converges) must drive it up.
{
  const tr = line([300, 200, 40], [4, 0.5, 0]);
  const hon = col(fly(new DetectorBank({}, opts), tr, 160, makeRng(81)), 'D8');
  check('8a D8 honest mean ≲ 3', mean(hon) <= 3, `mean ${f(mean(hon))}, max ${f(Math.max(...hon))} over ${hon.length} packets`);

  const t0 = 20, bank = new DetectorBank({}, opts);
  const rows = fly(bank, tr, 2 * (t0 + 30), makeRng(82), t => (t >= t0 ? { b: [30, 0], bdot: [0, 0], spoofVel: false } : null));
  const hit = rows.find(r => r.t >= t0 && r.s.D8 > 13.8);
  const tHit = hit ? hit.t - t0 : Infinity;
  check('8b D8 > 13.8 within 20 s of a 30 m constant offset', tHit <= 20, `crossed at ${f(tHit, 1)} s; final T ${f(rows[rows.length - 1].s.D8, 1)}`);
  const d8 = bank.d8;
  check('8c bank.d8 exposes b (2-vector) and p', !!d8 && Array.isArray(d8.b) && d8.b.length === 2 && d8.b.every(Number.isFinite)
    && Array.isArray(d8.p) && d8.p.length >= 2, d8 ? `b̂ (${f(d8.b[0], 1)}, ${f(d8.b[1], 1)}) vs true (30, 0); p length ${d8.p.length}` : 'd8 null');
}

// ---------- 9. fuse / addFused ----------
// Why: D7 is the worst member over its own threshold, added outside the bank once thresholds exist.
{
  const v = fuse({ D3: 4, D8: 9 }, { D3: 8, D8: 3 }, ['D3', 'D8']);
  check('9a fuse({D3:4, D8:9}, {D3:8, D8:3}) = max(0.5, 3) = 3', v === 3, `got ${v}`);
  const h = { D3: 10, D8: 4 }, s = { D2: 1, D3: 5, D4: 1, D5: 0, D6: 1, D8: 6 };
  const r = addFused(s, h);
  const exp = Object.fromEntries(FUSED.map(d => [d.id, Math.max(...d.fuse.map(m => s[m] / h[m]))]));
  check('9b addFused adds D7 = max(D3/h3, D8/h8) in place', r === s && FUSED.length > 0 && FUSED.every(d => s[d.id] === exp[d.id]) && s.D7 === 1.5,
    `fused ${FUSED.map(d => d.id + '=' + d.fuse.join('+')).join(', ')}; D7 ${s.D7}`);
  check('9c addFused(null) returns null', addFused(null, h) === null);
}

// ---------- 10. opts slimming (TF-32) ----------
// Why: the bank must keep only receiver-side settings; attacker settings must neither change its output nor be stored.
{
  const tr = line([300, 200, 40], [4, 1, 0.5]), rng = makeRng(10), frames = [];
  for (let k = 0; k < 200; k++) frames.push(makeFrame(rng, k * DT, k + 1, tr(k * DT), null, opts));
  const h = { D5: 9 };
  const bigOpts = { ...opts, attack: 'drift', driftSpeed: 9, smart: true };
  const A = new DetectorBank(h, bigOpts), B = new DetectorBank(h, { bearingSigDeg: 1.5, rate: 2 });
  const sa = JSON.stringify(frames.map(fr => A.process(fr))), sb = JSON.stringify(frames.map(fr => B.process(fr)));
  const leak = [];
  const scan = (o, path, depth) => {
    if (!o || typeof o !== 'object' || depth > 2 || o instanceof Map || ArrayBuffer.isView(o)) return;
    for (const k of Object.keys(o)) {
      if (['attack', 'driftSpeed', 'smart', 'jumpR', 'jumpStep', 'opts'].includes(k)) leak.push(path + k);
      else if (o[k] === bigOpts) leak.push(path + k);
      else scan(o[k], path + k + '.', depth + 1);
    }
  };
  scan(A, 'bank.', 0);
  check('10 attacker opts neither change the statistics nor get stored on the bank', sa === sb && leak.length === 0,
    `${frames.length} frames, outputs ${sa === sb ? 'identical' : 'DIFFER'}; leaked props: ${leak.join(', ') || 'none'}`);
}

// ---------- 11. 2-D frames ----------
// Why: replayed 2-D tracks (old autopilot) carry only x/y; every statistic must stay finite and D2 becomes χ²(2).
{
  const tr = line([300, 200], [5, -2]), bank = new DetectorBank({}, opts);
  const rows = fly(bank, tr, 600, makeRng(11), () => null, fr => ({ ...fr, pos: fr.pos.slice(0, 2), vel: fr.vel.slice(0, 2) }));
  const ids = Object.keys(rows[0] ? rows[0].s : {});
  const finite = rows.length > 0 && rows.every(r => ids.every(id => Number.isFinite(r.s[id])));
  const m2 = mean(col(rows, 'D2')), m3 = mean(col(rows, 'D3'));
  check('11 2-D frames: all statistics finite, D2 ≈ χ²(2), filter dof 2', finite && bank.kf.dims === 2 && m2 > 1.6 && m2 < 2.4,
    `${rows.length} packets; mean D2 ${f(m2, 3)}, mean D3 ${f(m3, 3)}, kf dims ${bank.kf.dims}`);
}

info(`runtime ${f((now() - T0) / 1000, 2)} s`);
finish('unit-detectors');
