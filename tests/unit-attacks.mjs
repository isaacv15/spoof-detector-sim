// Unit checks for js/attacks.js.
//   TF-40  Jump B started from a hover must not always march east (atan2(0, 0) = 0).
// Run: node tests/unit-attacks.mjs   or   jsc -m tests/unit-attacks.mjs
import { makeAttack } from '../js/attacks.js';
import { makeRng } from '../js/rng.js';
import { DEFAULTS } from '../js/config.js';
import { Quad } from '../js/quad.js';
import { check, info, finish } from './lib/harness.mjs';

const D = 180 / Math.PI;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const f = (x, n = 0) => x.toFixed(n);
const march = (a, tr, n = 10) => { for (let k = 0; k < n; k++) a.update(0.5, tr); return Math.atan2(a.b[1], a.b[0]); };

// A1 live 3-D hover: real quad takes off vertically, yaws, hovers (v = 0 exactly). Fake track follows the nose.
{
  const q = new Quad();
  for (let i = 0; i < 360; i++) q.step({ lx: 0, ly: 1, rx: 0, ry: 0 }, 'beginner', 1 / 120);
  for (let i = 0; i < 240; i++) q.step({ lx: 1, ly: 0, rx: 0, ry: 0 }, 'beginner', 1 / 120);
  for (let i = 0; i < 240; i++) q.step({ lx: 0, ly: 0, rx: 0, ry: 0 }, 'beginner', 1 / 120);
  const st = q.state();
  const a = makeAttack('jumpB', DEFAULTS, makeRng(1), st);
  const dir = march(a, st);
  info(`hover v = (${st.v[0]}, ${st.v[1]}), nose ${f(st.yaw * D)} deg, psi ${f(a.psi * D)} deg, march ${f(dir * D)} deg`);
  check('A1 Jump B from a hover marches along the nose heading (±20°), not east',
    Math.abs(wrap(a.psi - st.yaw)) < 1e-9 && Math.abs(wrap(dir - st.yaw)) < 20 / D);
}

// A2 hover with no heading given (2-D truth, as sampleTraj gives): heading is random per seed, repeatable per seed.
{
  const tr = { p: [100, 100], v: [0, 0] };
  const ps = [1, 2, 3, 4, 5, 6, 7, 8].map(s => makeAttack('jumpB', DEFAULTS, makeRng(s), tr).psi);
  const east = ps.filter(p => Math.abs(wrap(p)) < 15 / D).length;
  const again = makeAttack('jumpB', DEFAULTS, makeRng(3), tr).psi;
  check('A2 no-heading hover: 8 seeds give spread headings (≤ 2 near east), same seed → same heading',
    east <= 2 && again === ps[2], `headings ${ps.map(p => f(p * D)).join(', ')} deg`);
}

// A3 moving drone: heading is the velocity direction (unchanged behaviour), nose ignored.
{
  const tr = { p: [0, 0], v: [-3, 4], yaw: 0.3 };
  const a = makeAttack('jumpB', DEFAULTS, makeRng(9), tr);
  check('A3 moving (5 m/s): heading = velocity direction', Math.abs(a.psi - Math.atan2(4, -3)) < 1e-12, `psi ${f(a.psi * D, 1)} deg`);
}

// A4 slow drift without a nose heading (benchmark path below 1 m/s): still the velocity direction, no random draw.
{
  const tr = { p: [0, 0], v: [0, -0.4] };
  const r1 = makeRng(5), r2 = makeRng(5);
  const a = makeAttack('jumpB', DEFAULTS, r1, tr);
  check('A4 slow (0.4 m/s), no nose: heading = velocity direction and the RNG stream is untouched',
    Math.abs(a.psi + Math.PI / 2) < 1e-12 && r1() === r2(), `psi ${f(a.psi * D, 1)} deg`);
}

// A5 the fake position is 2-D from the start (it was a copy of the 3-D truth).
{
  const a = makeAttack('jumpB', DEFAULTS, makeRng(1), { p: [1, 2, 30], v: [5, 0, 0] });
  check('A5 Jump B fake position starts 2-D', a.s.length === 2 && a.s[0] === 1 && a.s[1] === 2, `length ${a.s.length}`);
}

finish('unit-attacks');
