// Unit checks for js/quad.js (3-D quadcopter physics and both flight controllers).
// Ported from dev/quad-test.mjs: each printed number there is now an assertion with a tolerance.
// Run: node tests/unit-quad.mjs   or   jsc -m tests/unit-quad.mjs
import { Quad, QUAD, actualRate } from '../js/quad.js';
import { CFG } from '../js/config.js';
import { check, info, finish, now } from './lib/harness.mjs';

const dt = 1 / 120, D = 180 / Math.PI;
const f = (x, n = 2) => (x === null || x === undefined ? String(x) : x.toFixed(n));
const run = (q, s, mode, T, cb) => {
  const N = Math.round(T / dt);
  for (let i = 0; i < N; i++) { q.step(s, mode, dt); if (cb) cb(i * dt + dt); }
};
const wrapPi = a => Math.atan2(Math.sin(a), Math.cos(a));
const hover = 1 / QUAD.tw;              // acro hover throttle
const lyHover = 2 * hover - 1;          // stick that gives it (T_cmd = (ly + 1) / 2)

// 1. Acro hover: throttle 1/(T/W) holds altitude.
{
  const q = new Quad(400, 250, 50); q.thr = hover;
  run(q, { lx: 0, ly: lyHover, rx: 0, ry: 0 }, 'acro', 10);
  const s = q.state();
  check('Q1 acro hover at throttle 1/(T/W) holds altitude for 10 s', Math.abs(s.p[2] - 50) < 0.5 && Math.abs(s.v[2]) < 0.05,
    `z ${f(s.p[2])} (start 50), vz ${f(s.v[2], 3)}`);
}

// 2. Acro rate curve and rate loop.
{
  const rc = QUAD.rates.roll;
  const half = 150 * 0.5 + 650 * 0.5 * (0.55 * 0.5 ** 5 + 0.45 * 0.5);   // formula worked by hand
  check('Q2a Actual rate curve: 0 → 0, ±1 → ±max, odd, half stick by formula',
    actualRate(0, rc) === 0 && Math.abs(actualRate(1, rc) - rc.max) < 1e-9 && Math.abs(actualRate(-1, rc) + rc.max) < 1e-9 &&
    Math.abs(actualRate(0.3, rc) + actualRate(-0.3, rc)) < 1e-12 && Math.abs(actualRate(0.5, rc) - half) < 1e-9,
    `rate(0.5) ${f(actualRate(0.5, rc), 1)} deg/s (expect ${f(half, 1)})`);
  const q = new Quad(400, 250, 50); let pk = 0;
  run(q, { lx: 0, ly: lyHover, rx: 1, ry: 0 }, 'acro', 0.3, () => { pk = Math.max(pk, q.w[0]); });
  check('Q2b full right stick reaches max roll rate (±2 %)', Math.abs(pk * D - rc.max) < 0.02 * rc.max, `peak p ${f(pk * D, 1)} deg/s`);
  const q2 = new Quad(400, 250, 50); run(q2, { lx: 0, ly: lyHover, rx: 1, ry: 0 }, 'acro', QUAD.tauRate);
  const frac = q2.w[0] * D / rc.max;
  check('Q2c rate loop is a first-order lag: ~63 % of target after one time constant', frac > 0.55 && frac < 0.70,
    `p(τ) = ${f(q2.w[0] * D, 1)} deg/s = ${f(frac * 100, 1)} %`);
  const q3 = new Quad(400, 250, 50); run(q3, { lx: 0, ly: lyHover, rx: 0.2, ry: 0 }, 'acro', 0.1);
  check('Q2d rx > 0 rolls right side down (roll > 0)', q3.state().roll > 0, `roll ${f(q3.state().roll * D, 1)} deg`);
}

// 3. Beginner mode: climb, hold, forward, brake, strafe, land.
{
  const q = new Quad(); const S = { lx: 0, ly: 1, rx: 0, ry: 0 };
  run(q, S, 'beginner', 4); let s = q.state();
  check('Q3a beginner ly=+1 for 4 s climbs at the max climb rate', Math.abs(s.v[2] - QUAD.climb) < 0.2 && s.p[2] > 15,
    `z ${f(s.p[2])}, vz ${f(s.v[2])} (max ${QUAD.climb})`);
  S.ly = 0; run(q, S, 'beginner', 3); s = q.state(); const z0 = s.p[2];
  check('Q3b centred stick: climb stops within 3 s', Math.abs(s.v[2]) < 0.3, `z ${f(s.p[2])}, vz ${f(s.v[2], 3)}`);
  run(q, S, 'beginner', 5); s = q.state();
  check('Q3c altitude hold: drift < 0.2 m over the next 5 s', Math.abs(s.p[2] - z0) < 0.2, `drift ${f(s.p[2] - z0, 3)} m`);
  const zFwd = s.p[2];
  S.ry = 1; let t12 = null, zmin = Infinity, zmax = -Infinity;
  run(q, S, 'beginner', 8, t => { const st = q.state(); if (t12 === null && st.speed > 11.5) t12 = t; zmin = Math.min(zmin, st.p[2]); zmax = Math.max(zmax, st.p[2]); });
  s = q.state();
  check('Q3d ry=+1: flies north (nose heading) at vMax, nose down, holds height',
    Math.abs(s.speed - QUAD.vMax) < 0.3 && s.v[1] > 11.5 && Math.abs(s.v[0]) < 0.3 && s.pitch < 0 && -s.pitch <= QUAD.tiltMax + 0.01 &&
    t12 !== null && t12 < 4 && Math.max(zmax - zFwd, zFwd - zmin) < 0.5,
    `vx ${f(s.v[0])}, vy ${f(s.v[1])}, speed ${f(s.speed)}, pitch ${f(s.pitch * D, 1)} deg, t(>11.5 m/s) ${f(t12)} s, z ${f(zmin)}..${f(zmax)}`);
  S.ry = 0; let tb = null;
  run(q, S, 'beginner', 5, t => { if (tb === null && Math.hypot(q.v[0], q.v[1]) < 0.3) tb = t; }); s = q.state();
  check('Q3e centred right stick auto-brakes below 0.3 m/s within 3.5 s', tb !== null && tb < 3.5 && Math.hypot(s.v[0], s.v[1]) < 0.05,
    `t ${f(tb)} s, final ${f(Math.hypot(s.v[0], s.v[1]), 3)} m/s`);
  S.rx = 1; run(q, S, 'beginner', 6); s = q.state();
  check('Q3f rx=+1 strafes right (east when facing north), rolls right', Math.abs(s.v[0] - QUAD.vMax) < 0.3 && Math.abs(s.v[1]) < 0.3 && s.roll > 0,
    `vx ${f(s.v[0])}, vy ${f(s.v[1])}, roll ${f(s.roll * D, 1)} deg`);
  S.rx = 0; S.ly = -1; let tl = null;
  run(q, S, 'beginner', 30, t => { if (tl === null && q.onGround) tl = t; }); s = q.state();
  check('Q3g ly=-1 lands softly (no crash) and idles the motors', tl !== null && !s.crashed && s.p[2] === 0 && s.throttle < 0.05,
    `landed at ${f(tl)} s, crashed ${s.crashed}, thr ${f(s.throttle, 3)}`);
}

// 4. Yaw right (lx > 0) decreases heading in both modes. Heading is unwrapped step by step.
for (const mode of ['beginner', 'acro']) {
  const q = new Quad(400, 250, 30); q.thr = hover;
  const ly = mode === 'acro' ? lyHover : 0;
  let yaw = q.state().yaw, turned = 0;
  run(q, { lx: 1, ly, rx: 0, ry: 0 }, mode, 0.5, () => { const y = q.state().yaw; turned += wrapPi(y - yaw); yaw = y; });
  const rate = turned * D / 0.5;
  const ok = mode === 'beginner' ? rate < -75 && rate > -QUAD.yawRate * D - 1 : rate < -300 && rate > -QUAD.rates.yaw.max - 1;
  check(`Q4 ${mode}: yaw right (lx=+1) turns clockwise at the expected rate`, ok, `${f(rate, 1)} deg/s over 0.5 s`);
}

// 5. Crashes and gentle landings.
{
  const q = new Quad(400, 250, 40); run(q, { lx: 0, ly: -1, rx: 0, ry: 0 }, 'acro', 0.4);
  let t = 0; while (!q.crashed && t < 10) { q.step({ lx: 0, ly: -1, rx: 0, ry: 0 }, 'acro', dt); t += dt; }
  check('Q5a zero-throttle fall from 40 m crashes', q.crashed && t < 5, `crashed ${q.crashed} at ${f(t)} s`);
  const q2 = new Quad(400, 250, 30); run(q2, { lx: 0, ly: lyHover, rx: 0, ry: 1 }, 'acro', 0.15);
  let t2 = 0; while (!q2.crashed && t2 < 10) { q2.step({ lx: 0, ly: 1, rx: 0, ry: 0 }, 'acro', dt); t2 += dt; }
  check('Q5b powered nose-dive into the ground crashes', q2.crashed && t2 < 5, `crashed ${q2.crashed} at ${f(t2)} s`);
  const q3 = new Quad(400, 250, 1); run(q3, { lx: 0, ly: -0.6, rx: 0, ry: 0 }, 'acro', 3);
  check('Q5c gentle acro sink from 1 m lands without crashing', !q3.crashed && q3.onGround, `crashed ${q3.crashed}, onGround ${q3.onGround}`);
  q.reset();
  check('Q5d reset() clears the crash latch', !q.crashed && q.onGround && q.p[2] === 0);
}

// 6. Random sticks for 60 s: rotation stays orthonormal, no NaN.
for (const mode of ['acro', 'beginner']) {
  const q = new Quad(400, 250, 60); let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
  const S = { lx: 0, ly: 0, rx: 0, ry: 0 }; let err = 0, nan = false;
  for (let i = 0; i < 7200; i++) {
    if (i % 30 === 0) { S.lx = rnd(); S.ly = mode === 'acro' ? 0.1 + 0.5 * rnd() : rnd(); S.rx = rnd(); S.ry = rnd(); }
    if (q.crashed) q.reset(400, 250, 60);
    q.step(S, mode, dt);
    const st = q.state();
    for (const k of ['p', 'v', 'R', 'w']) for (const x of st[k]) if (!Number.isFinite(x)) nan = true;
    const R = q.R;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      let d = 0; for (let k = 0; k < 3; k++) d += R[3 * k + a] * R[3 * k + b];
      err = Math.max(err, Math.abs(d - (a === b ? 1 : 0)));
    }
  }
  const R = q.R;
  const det = R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
  check(`Q6 ${mode}: 60 s of random sticks keeps R orthonormal, det 1, no NaN`, err < 1e-9 && Math.abs(det - 1) < 1e-9 && !nan,
    `max |RᵀR−I| ${err.toExponential(2)}, det ${f(det, 12)}, NaN ${nan}`);
}

// 7. Acro takeoff at 50 % throttle.
{
  const q = new Quad(); run(q, { lx: 0, ly: 0, rx: 0, ry: 0 }, 'acro', 2);
  check('Q7 acro 50 % throttle takes off (z > 5 m after 2 s)', q.p[2] > 5, `z ${f(q.p[2])}`);
}

// 8. Walls and ceiling keep the craft inside the world.
{
  const q = new Quad(400, 250, 10); let out = false;
  const m = QUAD.wallMargin, W = CFG.world.w, H = CFG.world.h;
  const S = { lx: 0, ly: 1, rx: 0.7, ry: 1 };
  run(q, S, 'beginner', 60, () => {
    const p = q.p;
    if (p[0] < m - 1e-9 || p[0] > W - m + 1e-9 || p[1] < m - 1e-9 || p[1] > H - m + 1e-9 || p[2] > QUAD.ceiling + 1e-9) out = true;
  });
  check('Q8 walls and ceiling: 60 s full stick toward the north-east corner stays inside', !out && !q.crashed,
    `end p ${f(q.p[0], 1)}, ${f(q.p[1], 1)}, ${f(q.p[2], 1)}`);
}

// Speed (informational only; not a pass/fail criterion).
{
  const q = new Quad(400, 250, 60), N = 200000, t0 = now();
  for (let i = 0; i < N; i++) q.step({ lx: 0, ly: 0, rx: 0.1, ry: 0 }, 'beginner', dt);
  info(`perf: ${f((now() - t0) / N * 1e3, 3)} us per physics step`);
}

finish('unit-quad');
