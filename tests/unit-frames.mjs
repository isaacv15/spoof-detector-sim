// Unit checks for js/broadcast.js (3-D frames) and js/traj.js (3-D sampling, Recorder segment breaks, TF-35).
// Run: node tests/unit-frames.mjs   or   jsc -m tests/unit-frames.mjs
import { makeFrame, bearingFrom, elevationFrom } from '../js/broadcast.js';
import { sampleTraj, Recorder } from '../js/traj.js';
import { DetectorBank } from '../js/detectors.js';
import { collectHonest, thresholdsFrom } from '../js/calibrate.js';
import { CFG, DEFAULTS } from '../js/config.js';
import { makeRng } from '../js/rng.js';
import { check, info, finish } from './lib/harness.mjs';

const opts = { ...DEFAULTS };
const f = (x, n = 2) => (x === undefined ? 'undefined' : Number.isFinite(x) ? x.toFixed(n) : String(x));
const try_ = (fn, dflt) => { try { return fn(); } catch (e) { info(`threw: ${e.message}`); return dflt; } };
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const std = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };

// ---------- 3-D frames ----------
const T3 = { p: [300, 200, 40], v: [5, -3, 1.5] };      // a 3-D true state (quad: x, y, altitude)
const T2 = { p: [300, 200], v: [5, -3] };               // the same state from the old 2-D autopilot

// F1. A 3-D truth gives a 3-D frame; the altitude is reported with zero-mean noise.
{
  const rng = makeRng(1), z = [], vz = [];
  let dims = '';
  for (let k = 0; k < 4000; k++) {
    const fr = makeFrame(rng, k * 0.5, k, T3, null, opts);
    if (!k) dims = `pos ${fr.pos.length}-D, vel ${fr.vel.length}-D`;
    z.push(fr.pos[2]); vz.push(fr.vel[2]);
  }
  const ok = dims === 'pos 3-D, vel 3-D' && Math.abs(mean(z) - 40) < 0.2 && std(z) > 1.5 && std(z) < 4
    && Math.abs(mean(vz) - 1.5) < 0.05;
  check('F1 3-D truth → frame pos/vel are 3-vectors, altitude unbiased with noise', ok,
    `${dims}; mean z ${f(mean(z))} (true 40), σz ${f(std(z))}, mean vz ${f(mean(vz))} (true 1.5)`);
}

// F2. A spoof offset moves the reported position horizontally only (b_z = 0).
{
  const rng = makeRng(2), att = { b: [30, -40], bdot: [1, 2], spoofVel: true };
  const dx = [], dy = [], dz = [], dvz = [];
  for (let k = 0; k < 4000; k++) {
    const fr = makeFrame(rng, k * 0.5, k, T3, att, opts);
    dx.push(fr.pos[0] - 300); dy.push(fr.pos[1] - 200); dz.push(fr.pos[2] - 40); dvz.push(fr.vel[2] - 1.5);
  }
  const ok = Math.abs(mean(dx) - 30) < 0.2 && Math.abs(mean(dy) + 40) < 0.2
    && Number.isFinite(mean(dz)) && Math.abs(mean(dz)) < 0.2 && Math.abs(mean(dvz)) < 0.05;
  check('F2 spoof offset is horizontal: x/y shifted by b, altitude and vz unshifted', ok,
    `mean offset (${f(mean(dx))}, ${f(mean(dy))}, ${f(mean(dz))}) vs b (30, -40, 0); vz offset ${f(mean(dvz), 3)}`);
}

// F3. RNG order: x/y/bearing noise is identical for 2-D and 3-D truth, z draws come last.
//     A 2-D truth reports z = vz = 0 and draws exactly what the old code drew (so the benchmark is unchanged).
{
  const { sigP, sigV } = CFG.gps, sig = opts.bearingSigDeg * Math.PI / 180;
  const ref = makeRng(3);                                   // hand-written reference of the old draw sequence
  const exp = {
    pos: [300 + sigP * ref.gauss(), 200 + sigP * ref.gauss()],
    vel: [5 + sigV * ref.gauss(), -3 + sigV * ref.gauss()],
    th: CFG.receivers.map(r => bearingFrom(r, T2.p) + sig * ref.gauss())
  };
  const nextOld = ref();
  const r2 = makeRng(3), a = makeFrame(r2, 0, 1, T2, null, opts), next2 = r2();
  const r3 = makeRng(3), b = makeFrame(r3, 0, 1, T3, null, opts);
  const same = (u, w) => u.every((x, i) => x === w[i]);
  const ok2 = a.pos.length === 3 && a.vel.length === 3 && a.pos[2] === 0 && a.vel[2] === 0
    && same(exp.pos, a.pos) && same(exp.vel, a.vel) && same(exp.th, a.bearings.map(q => q.theta)) && next2 === nextOld;
  const ok3 = same(a.pos.slice(0, 2), b.pos) && same(a.vel.slice(0, 2), b.vel)
    && same(a.bearings.map(q => q.theta), b.bearings.map(q => q.theta));
  check('F3 draw order: 2-D truth = old sequence with z = vz = 0; 3-D truth draws x/y/bearings identically, z last',
    ok2 && ok3, `2-D frame ${a.pos.length}-D matches old ${ok2}; 3-D x/y/bearings match 2-D ${ok3}`);
}

// F3b. Elevation: a 3-D truth adds phi per receiver (atan2(Δz, ρ) from the REAL position + the same angular noise),
//      drawn after everything else; a 2-D truth has no phi and draws nothing extra.
{
  const sig = opts.bearingSigDeg * Math.PI / 180, N = 4000;
  const ref = makeRng(33), r3 = makeRng(33);
  const a = makeFrame(r3, 0, 1, T3, null, opts);
  for (let i = 0; i < 4 + CFG.receivers.length + 2; i++) ref.gauss();   // x, y, vx, vy, azimuths, z, vz
  const exp = CFG.receivers.map(r => elevationFrom(r, T3.p) + sig * ref.gauss());
  const sameEl = a.bearings.every((q, i) => q.phi === exp[i]) && r3() === ref();
  const r2 = makeRng(34), has2 = makeFrame(r2, 0, 1, T2, null, opts).bearings.some(q => 'phi' in q);
  // unbiased, with the configured angular noise; the spoofed position must not move it (scenario a)
  const rr = makeRng(35), att = { b: [60, -80], bdot: [0, 0], spoofVel: false }, e0 = [], e1 = [];
  for (let k = 0; k < N; k++) {
    const fr = makeFrame(rr, k * 0.5, k, T3, att, opts);
    e0.push(fr.bearings[0].phi - elevationFrom(CFG.receivers[0], T3.p));
  }
  const ok = sameEl && !has2 && Math.abs(mean(e0)) < 3 * sig / Math.sqrt(N) && Math.abs(std(e0) / sig - 1) < 0.05;
  check('F3b phi = elevation of the TRUE position + bearing noise, drawn after z; 2-D truth has none; spoof offset does not move it',
    ok, `draw order ${sameEl}, 2-D has phi ${has2}, mean err ${f(mean(e0) * 1000, 2)} mrad, σ ${f(std(e0) / sig, 3)}× configured`);
}

// F4. The detectors use the altitude now (D2/D3 are 3-D, χ²(3)). D6 uses azimuth + elevation on 3-D frames,
//     but on 2-D-cut frames (no height, so no elevation) it is the azimuth-only statistic: 3-D frames with phi
//     removed and the same frames cut to 2-D give bit-identical D6, and the 3-D frames give 3-D statistics.
//     (Before the detection redesign this checked that ALL of D1–D7 ignored the altitude.)
{
  const rng = makeRng(4), A = new DetectorBank({}, opts), B = new DetectorBank({}, opts);
  let n3 = 0, diff = 0, rows = 0, dims3 = 0;
  for (let k = 0; k < 600; k++) {
    const t = k * 0.5, tr = { p: [300 + 8 * t, 200 + 40 * Math.sin(t / 7), 40 + 30 * Math.sin(t / 3)], v: [8, 40 / 7 * Math.cos(t / 7), 10 * Math.cos(t / 3)] };
    const fr = makeFrame(rng, t, k, tr, null, opts);
    if (fr.pos.length === 3 && fr.vel.length === 3) n3++;
    const fr2 = { ...fr, pos: fr.pos.slice(0, 2), vel: fr.vel.slice(0, 2) };
    const s = A.process({ ...fr, bearings: fr.bearings.map(({ rid, theta }) => ({ rid, theta })) }), s2 = B.process(fr2);
    if (!s || !s2) { if (!!s !== !!s2) diff++; continue; }
    rows++;
    if (s.D6 !== s2.D6) diff++;
  }
  dims3 = A.kf.dims;
  check('F4 D6 azimuth-only is bit-identical on 3-D (phi removed) vs 2-D-cut frames; the filter runs 3-D on 3-D frames', n3 === 600 && diff === 0 && rows > 500 && dims3 === 3 && B.kf.dims === 2,
    `${n3}/600 frames 3-D, ${rows} stat rows, ${diff} differing D6 values, filter dims ${dims3} / ${B.kf.dims}`);
}

// F5. sampleTraj interpolates altitude, and the Recorder keeps it end to end.
{
  const rec = new Recorder();
  for (let k = 0; k <= 600; k++) { const t = k / 60; rec.push({ p: [100 + 10 * t, 100, 20 + 2 * t], v: [10, 0, 2] }, 1 / 60); }
  const tr = rec.traj(), s = sampleTraj(tr, 5.025);
  const zExp = tr.p[0][2] + 2 * 5.025;
  check('F5 recorded 3-D flight sampled mid-interval returns interpolated altitude and vz', s.p.length === 3 && Math.abs(s.p[2] - zExp) < 1e-9 && s.v[2] === 2,
    `sample ${s.p.length}-D, z ${f(s.p[2], 4)} (expect ${f(zExp, 4)}), vz ${f(s.v[2])}`);
}

// ---------- Recorder segment breaks (TF-35) ----------
// Synthetic flight: a 10 m/s circle (radius 60 m) with gentle altitude change, sampled at 60 Hz.
const circle = (cx, cy, t) => ({
  p: [cx + 60 * Math.cos(t / 6), cy + 60 * Math.sin(t / 6), 30 + 5 * Math.sin(t / 10)],
  v: [-10 * Math.sin(t / 6), 10 * Math.cos(t / 6), 0.5 * Math.cos(t / 10)]
});
const fly = (rec, cx, cy, T, t0 = 0) => { for (let k = 1; k <= T * 60; k++) rec.push(circle(cx, cy, t0 + k / 60), 1 / 60); };
const maxSpeed = tr => {
  let m = 0;
  for (let i = 1; i < tr.p.length; i++) m = Math.max(m, Math.hypot(tr.p[i][0] - tr.p[i - 1][0], tr.p[i][1] - tr.p[i - 1][1]) / tr.dt);
  return m;
};
const segsOf = rec => (typeof rec.trajs === 'function' ? rec.trajs() : [rec.traj()]);   // old code: one spliced trajectory

// S1. Explicit cut(): a small teleport (3 m, below the auto-cut tolerance) still starts a new segment.
{
  const rec = new Recorder();
  fly(rec, 400, 250, 60);
  try_(() => rec.cut());
  fly(rec, 403, 250, 60);
  const segs = segsOf(rec);
  const ms = Math.max(...segs.map(maxSpeed));
  check('S1 cut() splits the recording: 2 segments, no splice step', segs.length === 2 && ms < 11,
    `${segs.length} segment(s), lengths ${segs.map(s => f(s.T, 1)).join(' + ')} s, max implied speed ${f(ms, 1)} m/s (flight 10)`);
}

// S2. Auto-cut: a 300 m respawn teleport without cut() is not spliced; traj() is the longest clean segment.
{
  const rec = new Recorder();
  fly(rec, 400, 250, 80);
  fly(rec, 100, 120, 50);                                  // "respawned" elsewhere, caller forgot cut()
  const tr = rec.traj(), segs = segsOf(rec);
  check('S2 respawn teleport auto-cuts: traj() is the longest segment with no giant step', segs.length === 2 && maxSpeed(tr) < 11 && Math.abs(tr.T - 80) < 0.2,
    `${segs.length} segment(s), traj() T ${f(tr.T, 1)} s, max implied speed ${f(maxSpeed(tr), 1)} m/s`);
}

// Recording with one respawn, used by S3/S4: 2 min, teleport, 2 min.
const recWith = () => { const r = new Recorder(); fly(r, 400, 250, 120); try_(() => r.cut()); fly(r, 150, 150, 120); return r; };
const recWithout = () => { const r = new Recorder(); fly(r, 400, 250, 240); return r; };

// S3. A teleport across a break never reaches the detectors: replay each segment as its own track
//     (fresh bank), and the largest packet-consistency (D2) and NIS (D3) values stay near a no-respawn flight.
//     (D1, the implied-speed check this used before, was retired in the detection redesign.)
{
  const maxOf = segs => {
    const rng = makeRng(5); const m = { D2: 0, D3: 0 };
    for (const tr of segs) {
      const bank = new DetectorBank({}, opts); let seq = 0;
      for (let t = 0; t < tr.T; t += 1 / opts.rate) {
        const s = bank.process(makeFrame(rng, t, ++seq, sampleTraj(tr, t), null, opts));
        if (s) { m.D2 = Math.max(m.D2, s.D2); m.D3 = Math.max(m.D3, s.D3); }
      }
    }
    return m;
  };
  const m = maxOf(segsOf(recWith())), m0 = maxOf(segsOf(recWithout()));
  check('S3 teleport across a break gives no giant statistic (max D2, D3 within 2× of a no-respawn flight)', m.D2 < 2 * m0.D2 && m.D3 < 2 * m0.D3,
    `max D2 ${f(m.D2, 1)} / D3 ${f(m.D3, 1)} with respawn vs ${f(m0.D2, 1)} / ${f(m0.D3, 1)} without`);
}

// S4. Calibration on per-segment replays (pooled stats) is not inflated by the respawn.
{
  // collectHonest takes the segments as an array and replays each as its own track (D1 replaced by D2).
  const cal = segs => thresholdsFrom(collectHonest(segs, opts, 11, 6), opts);
  const h = cal(segsOf(recWith())), h0 = cal(segsOf(recWithout()));
  const worst = Math.max(...['D2', 'D3', 'D5'].map(k => h[k] / h0[k]));
  check('S4 per-segment calibration: D2/D3/D5 thresholds within 1.5× of a no-respawn flight', worst < 1.5,
    `with respawn D2 ${f(h.D2, 1)} D3 ${f(h.D3, 1)} D5 ${f(h.D5, 1)}; without D2 ${f(h0.D2, 1)} D3 ${f(h0.D3, 1)} D5 ${f(h0.D5, 1)}; worst ratio ${f(worst)}`);
}

// S5. 30-min cap counts samples over all segments: the oldest go first, an emptied segment disappears.
{
  const rec = new Recorder(20, { maxSamples: 200 });
  fly(rec, 400, 250, 6);                                   // 120 samples
  try_(() => rec.cut());
  fly(rec, 100, 100, 6);                                   // 120 more → 40 oldest dropped from segment 1
  const a = segsOf(rec).map(s => s.p.length);
  fly(rec, 100, 100, 5, 6);                                // continues segment 2 → segment 1 drained
  const b = segsOf(rec).map(s => s.p.length);
  check('S5 sample cap spans segments: oldest dropped first, drained segment removed', a.join(',') === '80,120' && b.join(',') === '200' && rec.seconds === 10,
    `after 2nd leg [${a}] (expect 80,120), after 3rd [${b}] (expect 200), seconds ${f(rec.seconds, 2)}`);
}

// S6. cut() on an empty segment is a no-op; trajs(minSec) filters short segments; longestSeconds/segments report.
{
  const rec = new Recorder();
  try_(() => { rec.cut(); rec.cut(); });
  fly(rec, 400, 250, 10);
  try_(() => { rec.cut(); rec.cut(); });
  fly(rec, 100, 100, 40);
  const n = rec.segments, long = try_(() => rec.trajs(30).length, -1);
  check('S6 repeated cut() makes no empty segments; trajs(30) keeps only the 40 s leg', n === 2 && long === 1 && Math.abs(rec.longestSeconds - 40) < 0.1,
    `segments ${n} (expect 2), trajs(30) ${long} (expect 1), longestSeconds ${f(rec.longestSeconds, 2)}`);
}

finish('unit-frames');
