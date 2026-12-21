// Honest 3-D autopilots (js/autopilot3d.js): determinism, speed envelopes, safety and acceleration statistics.
// Run from the project root: node tests/unit-autopilot3d.mjs   or   jsc -m tests/unit-autopilot3d.mjs
// Reference numbers (detection design review, seed 7, 10 min): beginner vmax 11.8 m/s, accel p99 8.2 m/s²;
// FPV vmax 39.6 m/s, accel p99 40 m/s² (max 59), 8 flips; no wall hits or crashes.
import { check, info, finish, now } from './lib/harness.mjs';
import { genQuadTraj, genHonestSet, sampleTraj3, trajStats } from '../js/autopilot3d.js';
import { sampleTraj } from '../js/traj.js';
import { CFG } from '../js/config.js';
import { QUAD } from '../js/quad.js';

const t0 = now();
const f1 = n => n.toFixed(1);

// 1. Determinism: same seed → identical track; different seed → different track.
for (const mode of ['beginner', 'fpv']) {
  const a = genQuadTraj(5, 2, mode), b = genQuadTraj(5, 2, mode), c = genQuadTraj(6, 2, mode);
  const same = a.p.length === b.p.length &&
    a.p.every((x, i) => x.every((y, k) => y === b.p[i][k] && a.v[i][k] === b.v[i][k]));
  const differs = a.p.some((x, i) => x[0] !== c.p[i][0]);
  check(`${mode}: same seed gives the same track`, same, `${a.p.length} samples`);
  check(`${mode}: a different seed gives a different track`, differs);
}

// 2. Format: compatible with traj.js sampleTraj (what calibrate.js and benchmark.js read) and 3-D.
{
  const tr = genQuadTraj(3, 1, 'fpv');
  check('track format {dt, p, v, T} at 20 Hz', tr.dt === 0.05 && Math.abs(tr.T - (tr.p.length - 1) * 0.05) < 1e-9
    && tr.p[0].length === 3 && tr.v[0].length === 3, `T=${f1(tr.T)} s`);
  let ok = true;
  for (let t = 0; t < tr.T; t += 0.37) {
    const s2 = sampleTraj(tr, t), s3 = sampleTraj3(tr, t);
    if (!(Math.abs(s2.p[0] - s3.p[0]) < 1e-9 && Math.abs(s2.p[1] - s3.p[1]) < 1e-9 && Number.isFinite(s3.p[2])
      && Math.abs(s2.v[0] - s3.v[0]) < 1e-9)) { ok = false; break; }
  }
  check('sampleTraj (x, y) and sampleTraj3 (x, y, z) agree on the same track', ok);
  check('unknown mode throws', (() => { try { genQuadTraj(1, 0.1, 'sport'); return false; } catch (e) { return true; } })());
}

// 3. Envelopes, safety and accel statistics over several seeds, 10 min per mode each.
const W = CFG.world, seeds = [7, 21, 33];
const agg = { beginner: [], fpv: [] };
for (const mode of ['beginner', 'fpv']) {
  for (const s of seeds) {
    const tr = genQuadTraj(s, 10, mode), i = tr.info;
    agg[mode].push(i);
    info(`${mode.padEnd(8)} seed ${String(s).padStart(2)}: vmax ${f1(i.vmaxPhys)} v50 ${f1(i.v50)} v99 ${f1(i.v99)} | ` +
      `a50 ${f1(i.a50)} a90 ${f1(i.a90)} a99 ${f1(i.a99)} amax ${f1(i.amax)} | flips ${i.flips} | ` +
      `z ${f1(i.zmin)}–${f1(i.zmax)} m | wall gap ${f1(i.minWall)} m | walls ${i.walls} crashed ${i.crashed}`);
    check(`${mode} seed ${s}: no crash`, i.crashed === 0);
    check(`${mode} seed ${s}: never touches a wall, stays inside the world`,
      i.walls === 0 && i.minWall > QUAD.wallMargin, `closest ${f1(i.minWall)} m to an edge`);
    check(`${mode} seed ${s}: stays airborne and below 150 m`, i.zmin > 0.5 && i.zmax < 150, `${f1(i.zmin)}–${f1(i.zmax)} m`);
  }
}
const max = (a, k) => Math.max(...a.map(x => x[k]));
const min = (a, k) => Math.min(...a.map(x => x[k]));
const B = agg.beginner, F = agg.fpv;
check('beginner max speed ≤ 12.5 m/s', max(B, 'vmaxPhys') <= 12.5, `${f1(max(B, 'vmaxPhys'))} m/s`);
check('beginner reaches > 10 m/s (not a crawl)', min(B, 'vmaxPhys') > 10, `${f1(min(B, 'vmaxPhys'))} m/s`);
check('FPV reaches > 30 m/s on every seed', min(F, 'vmaxPhys') > 30, `${f1(min(F, 'vmaxPhys'))} m/s`);
check('FPV max speed ≤ 45 m/s', max(F, 'vmaxPhys') <= 45, `${f1(max(F, 'vmaxPhys'))} m/s`);
check('beginner accel p99 in [5, 12] m/s² (design doc 8.2)', min(B, 'a99') >= 5 && max(B, 'a99') <= 12,
  `${f1(min(B, 'a99'))}–${f1(max(B, 'a99'))}`);
check('beginner accel max ≤ 20 m/s²', max(B, 'amax') <= 20, `${f1(max(B, 'amax'))}`);
check('FPV accel p99 in [28, 55] m/s² (design doc 40)', min(F, 'a99') >= 28 && max(F, 'a99') <= 55,
  `${f1(min(F, 'a99'))}–${f1(max(F, 'a99'))}`);
check('FPV accel max in [40, 80] m/s² (design doc 59)', min(F, 'amax') >= 40 && max(F, 'amax') <= 80,
  `${f1(min(F, 'amax'))}–${f1(max(F, 'amax'))}`);
check('FPV is much harder than beginner (p99 accel ratio > 3)', min(F, 'a99') > 3 * max(B, 'a99'));
check('FPV flips happen (≥ 3 per 10 min)', min(F, 'flips') >= 3, `${min(F, 'flips')}–${max(F, 'flips')}`);
check('beginner never flips', max(B, 'flips') === 0);

// 4. Helpers
{
  const set = genHonestSet(11, 1);
  check('genHonestSet gives one track per mode', set.length === 2 && set[0].mode === 'beginner' && set[1].mode === 'fpv');
  const st = trajStats({ dt: 0.5, v: [[0, 0, 0], [1, 0, 0], [1, 2, 0]] });
  check('trajStats on a hand example (Δv 1 and 2 over 0.5 s → 2 and 4 m/s²)', st.amax === 4 && st.vmax === Math.hypot(1, 2));
}

info(`runtime ${f1((now() - t0) / 1000)} s`);
finish('unit-autopilot3d');
