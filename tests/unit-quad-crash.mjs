// Unit checks for js/quad.js contact physics: wall and ground impacts, inverted recovery and touchdown.
// Covers TF-37 (walls / ground skids stop the quad instantly; fast impacts not crashes),
// TF-38 (acro → beginner switch while exactly inverted never recovers) and
// TF-39 (slow upside-down touchdown is not a crash).
// Run: node tests/unit-quad-crash.mjs   or   jsc -m tests/unit-quad-crash.mjs
import { Quad, QUAD } from '../js/quad.js';
import { CFG } from '../js/config.js';
import { check, finish } from './lib/harness.mjs';

const dt = 1 / 120, D = 180 / Math.PI;
const f = (x, n = 2) => (x === null || x === undefined ? String(x) : x.toFixed(n));
const hover = 1 / QUAD.tw, lyHover = 2 * hover - 1;
const xWall = CFG.world.w - QUAD.wallMargin;          // east keep-in wall (m)
const tiltOf = q => Math.acos(Math.max(-1, Math.min(1, q.R[8])));

// Attitude "level, nose north" rolled by phi (deg) about the nose (+y world): up = (sin φ, 0, cos φ).
function rolled(q, phiDeg) {
  const c = Math.cos(phiDeg / D), s = Math.sin(phiDeg / D);
  q.R.set([0, -c, s,
           1,  0, 0,
           0,  s, c]);
}
// Attitude "level, nose east" pitched nose-down by th (deg): nose = (cos θ, 0, −sin θ), up = (sin θ, 0, cos θ).
function pitchedEast(q, thDeg) {
  const c = Math.cos(thDeg / D), s = Math.sin(thDeg / D);
  q.R.set([ c, 0, s,
            0, 1, 0,
           -s, 0, c]);
}

// C1 (TF-37): acro at 35 m/s straight into the east wall is a crash, not an instant stop.
{
  const q = new Quad(xWall - 3, 250, 30); q.thr = hover; q.v[0] = 35;
  let t = 0;
  while (t < 1 && !q.crashed) { q.step({ lx: 0, ly: lyHover, rx: 0, ry: 0 }, 'acro', dt); t += dt; }
  check('C1 TF-37 acro 35 m/s wall impact is a crash', q.crashed, `crashed ${q.crashed} after ${f(t)} s, x ${f(q.p[0], 1)}`);
}

// C2 (TF-37): a slow wall bump (3 m/s into the wall, 5 m/s along it) bounces back and keeps sliding
// (> 40 % of the slide survives the impulse friction): no crash, no instant zeroing of the velocity.
{
  const q = new Quad(xWall - 0.5, 250, 30); q.thr = hover; q.v[0] = 3; q.v[1] = 5;
  let contact = null, vxAfter = null, vyAfter = null;
  for (let i = 0; i < 60; i++) {
    q.step({ lx: 0, ly: lyHover, rx: 0, ry: 0 }, 'acro', dt);
    if (contact === null && q.p[0] >= xWall - 1e-9) contact = i;
    if (contact !== null && i === contact + 2) { vxAfter = q.v[0]; vyAfter = q.v[1]; }
  }
  check('C2 TF-37 slow wall bump bounces (v_x < 0 just after contact), keeps sliding, no crash',
    contact !== null && !q.crashed && vxAfter < -0.3 && vyAfter > 2,
    `contact step ${contact}, v after (${f(vxAfter)}, ${f(vyAfter)}), crashed ${q.crashed}`);
}

// C3 (TF-37): ground impact at 40 m/s horizontal, −5.5 m/s vertical, 60° nose-down tilt is a crash.
{
  const q = new Quad(400, 250, 0.05); pitchedEast(q, 60); q.thr = 0;
  q.v[0] = 40; q.v[2] = -5.5;
  for (let i = 0; i < 5 && !q.onGround && !q.crashed; i++) q.step({ lx: 0, ly: -1, rx: 0, ry: 0 }, 'acro', dt);
  check('C3 TF-37 40 m/s, 60° tilt ground impact is a crash', q.crashed,
    `crashed ${q.crashed}, onGround ${q.onGround}, tilt ${f(tiltOf(q) * D, 0)} deg`);
}

// C4 (TF-37): beginner full stick east from 60 m out: never crashes, never touches the wall, and the
// deceleration stays physical (≤ 2 g) — no instant stop at the wall.
{
  const q = new Quad(xWall - 60, 250, 20); q.thr = hover;
  const S = { lx: 0, ly: 0, rx: 1, ry: 0 };
  let aMax = 0, vxPeak = 0, touched = false, vxPrev = 0;
  for (let i = 0; i < 25 * 120; i++) {
    q.step(S, 'beginner', dt);
    if (i > 0) aMax = Math.max(aMax, Math.abs(q.v[0] - vxPrev) / dt);
    vxPrev = q.v[0]; vxPeak = Math.max(vxPeak, q.v[0]);
    if (q.p[0] >= xWall - 1e-9) touched = true;
  }
  check('C4 TF-37 beginner flying into the wall slows smoothly (≤ 2 g), no crash',
    !q.crashed && aMax < 2 * QUAD.g && vxPeak > 10 && Math.abs(q.v[0]) < 0.3,
    `peak vx ${f(vxPeak)}, max |dvx/dt| ${f(aMax, 1)} m/s², touched wall ${touched}, final x ${f(q.p[0], 1)} (wall ${xWall}), crashed ${q.crashed}`);
}

// C5 (TF-38): switch acro → beginner while exactly inverted at rest, sticks centred: rights itself.
for (const phi of [180, 179]) {
  const q = new Quad(400, 250, 40); rolled(q, phi); q.thr = hover;
  let t = 0, tUp = null;
  while (t < 5 && !q.crashed) {
    q.step({ lx: 0, ly: 0, rx: 0, ry: 0 }, 'beginner', dt); t += dt;
    if (tUp === null && q.R[8] > 0.95) tUp = t;
  }
  check(`C5 TF-38 beginner recovers from ${phi}° roll within 2 s, no crash`, tUp !== null && tUp < 2 && !q.crashed,
    `upright at ${tUp === null ? 'never' : f(tUp) + ' s'}, alt ${f(q.p[2], 1)} m, crashed ${q.crashed}`);
}

// C6 (TF-39): slow upside-down touchdown (dropped from 0.25 m, zero throttle) is a crash, at 180° and 170°.
for (const phi of [180, 170]) {
  const q = new Quad(400, 250, 0.25); rolled(q, phi);
  let t = 0;
  while (!q.onGround && !q.crashed && t < 3) { q.step({ lx: 0, ly: -1, rx: 0, ry: 0 }, 'acro', dt); t += dt; }
  check(`C6 TF-39 slow inverted touchdown at ${phi}° is a crash`, q.crashed,
    `crashed ${q.crashed}, onGround ${q.onGround}, tilt ${f(tiltOf(q) * D, 0)} deg`);
}

// C7: guard against over-reach — a level landing while drifting slowly (2 m/s) is still a landing,
// and ground friction stops it within a few metres without a crash.
{
  const q = new Quad(400, 250, 0.3); q.v[0] = 2;
  const x0 = q.p[0];
  for (let i = 0; i < 3 * 120; i++) q.step({ lx: 0, ly: -1, rx: 0, ry: 0 }, 'acro', dt);
  check('C7 slow level touchdown while drifting is a landing that stops (no crash)',
    !q.crashed && q.onGround && Math.abs(q.v[0]) < 0.01 && q.p[0] - x0 < 3,
    `crashed ${q.crashed}, vx ${f(q.v[0], 3)}, slid ${f(q.p[0] - x0)} m`);
}

finish('unit-quad-crash');
