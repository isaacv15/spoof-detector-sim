// Unit checks for js/sticks.js mode switching and respawn (no browser: a stub window carries the key events).
//   TF-36  M pressed mid-air (beginner -> acro) must not cut the throttle to zero.
//   TF-41  keys still held through a respawn (sticks.reset()) must keep acting.
// Run: node tests/unit-sticks-mode.mjs   or   jsc -m tests/unit-sticks-mode.mjs
import { check, info, finish } from './lib/harness.mjs';

const L = {};
globalThis.window = { addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); } };
const ev = (type, code, repeat = false) =>
  (L[type] || []).forEach(f => f({ type, code, repeat, target: { tagName: 'BODY' }, preventDefault() {} }));
const { Sticks } = await import('../js/sticks.js');
const { Quad, QUAD } = await import('../js/quad.js');

const f = (x, n = 2) => x.toFixed(n);
const lyHover = 2 / QUAD.tw - 1;     // acro stick for hover thrust: (ly + 1) / 2 = 1/(T/W)
const fps = 60, dt = 1 / 120;
const releaseAll = () => { ev('blur'); };

// M1 TF-36: airborne beginner -> acro puts the throttle at hover, not at zero.
{
  const s = new Sticks({});
  s.setMode('acro', { airborne: true });
  check('M1 airborne switch to acro sets hover throttle (ly = 2/(T/W) - 1)', Math.abs(s.s.ly - lyHover) < 1e-9,
    `ly ${f(s.s.ly, 3)}, hover ${f(lyHover, 3)}`);
}

// M2 TF-36 with the real quad: hover at ~6 m in beginner, press M, touch nothing for 3 s.
{
  const s = new Sticks({}), q = new Quad(400, 250, 0);
  let mode = 'beginner';
  const frame = () => { const c = s.read(1 / fps); q.step(c, mode, dt); q.step(c, mode, dt); return c; };
  ev('keydown', 'KeyW'); while (q.p[2] < 4.5) frame(); ev('keyup', 'KeyW');
  for (let i = 0; i < 4 * fps; i++) frame();
  const z0 = q.p[2];
  mode = 'acro'; s.setMode('acro', { airborne: !q.onGround });
  let zmin = z0;
  for (let i = 0; i < 3 * fps && !q.crashed; i++) { frame(); zmin = Math.min(zmin, q.p[2]); }
  check('M2 hands-off for 3 s after a mid-air M: no crash, altitude within 1 m', !q.crashed && z0 - zmin < 1,
    `start ${f(z0)} m, min ${f(zmin)} m, crashed=${q.crashed}`);
}

// M3 landed: switching to acro on the ground still means zero throttle (arming rule), both call forms.
{
  const s = new Sticks({});
  s.setMode('acro'); const a = s.s.ly;
  s.setMode('beginner'); s.setMode('acro', { airborne: false }); const b = s.s.ly;
  check('M3 landed switch to acro keeps zero throttle (ly = -1)', a === -1 && b === -1, `ly ${a}, ${b}`);
  const q = new Quad(400, 250, 0);
  for (let i = 0; i < 2 * fps; i++) { const c = s.read(1 / fps); q.step(c, 'acro', dt); q.step(c, 'acro', dt); }
  check('M3b ...and the quad stays on the ground', q.onGround && q.p[2] < 0.01 && !q.crashed, `z ${f(q.p[2], 3)}`);
}

// M4 acro -> beginner (either state) centres the throttle = hold altitude.
{
  const s = new Sticks({});
  s.setMode('acro', { airborne: true }); s.setMode('beginner', { airborne: true });
  const a = s.s.ly; s.setMode('acro'); s.setMode('beginner'); const b = s.s.ly;
  check('M4 switch to beginner centres the throttle stick', a === 0 && b === 0, `ly ${a}, ${b}`);
}

// M5 TF-41: hold W + ArrowUp, respawn; only ArrowUp keeps auto-repeating (browsers repeat the last key).
{
  const s = new Sticks({});
  ev('keydown', 'KeyW'); ev('keydown', 'ArrowUp');
  for (let i = 0; i < 30; i++) s.read(1 / 60);
  s.reset();
  const rest = { ...s.s };
  for (let i = 0; i < 30; i++) { if (i % 2 === 0) ev('keydown', 'ArrowUp', true); s.read(1 / 60); }
  const v = s.read(1 / 60);
  check('M5 keys held through a respawn keep acting (W and ArrowUp both full after 0.5 s)', v.ly === 1 && v.ry === 1,
    `ly ${f(v.ly)}, ry ${f(v.ry)}`);
  check('M6 reset still puts the sticks at rest at once', rest.lx === 0 && rest.ly === 0 && rest.rx === 0 && rest.ry === 0,
    JSON.stringify(rest));
  ev('keyup', 'KeyW'); ev('keyup', 'ArrowUp');
}

// M7 acro respawn with W held: throttle restarts from zero and ramps at thrRate (no jump to the old value).
{
  const s = new Sticks({});
  s.setMode('acro');
  ev('keydown', 'KeyW'); for (let i = 0; i < 60; i++) s.read(1 / 60);
  s.reset(); const r = s.s.ly;
  for (let i = 0; i < 30; i++) s.read(1 / 60);
  const ly = s.s.ly;
  check('M7 acro respawn: throttle cut to -1, then held W ramps it again', r === -1 && Math.abs(ly - (-1 + 0.8 * 0.5)) < 0.02,
    `after reset ${r}, 0.5 s later ${f(ly, 3)}`);
  releaseAll();
}

// M8 losing window focus still drops every key (no stuck keys).
{
  const s = new Sticks({});
  ev('keydown', 'KeyW'); ev('blur');
  for (let i = 0; i < 30; i++) s.read(1 / 60);
  check('M8 blur clears held keys', s.s.ly === 0, `ly ${f(s.s.ly)}`);
}

// M9 TF-49 / TF-50: pad drops focus after pointer use; acro throttle pad starts from the current value.
{
  const mk = () => { const h = {}, el = { dataset: {}, blurred: 0, classList: { add() {}, remove() {} }, style: { setProperty() {} },
    querySelector: () => ({}), insertAdjacentHTML() {}, addEventListener: (t, f) => { h[t] = f; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }), setPointerCapture() {},
    blur() { el.blurred++; } }; return { el, h }; };
  const { el, h } = mk();
  const s = new Sticks({ leftPad: el });
  s.setMode('acro', { airborne: true });
  const ly0 = s.s.ly;
  h.pointerdown({ pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 10, preventDefault() {} });   // touch near top
  const c = s.read(1 / 60);
  check('M9a acro throttle pad: touching does not make the throttle jump', Math.abs(c.ly - ly0) < 1e-9, `ly ${f(c.ly, 3)} vs ${f(ly0, 3)}`);
  h.pointermove({ pointerId: 1, clientX: 50, clientY: 0 });
  check('M9b dragging up raises throttle relative to start', s.read(1 / 60).ly > ly0 + 0.15, `ly ${f(s.s.ly, 3)}`);
  h.pointerup({ pointerId: 1 });
  check('M9c pad is blurred after pointer use (no key focus)', el.blurred >= 1, `blur calls ${el.blurred}`);
}

info('main.js must pass the flag: sticks.setMode(m, { airborne: !S.drone.onGround })');
finish('unit-sticks-mode');
