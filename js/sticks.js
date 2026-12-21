// Pilot input as two Mode 2 sticks: { lx: yaw, ly: throttle, rx: roll, ry: pitch }, each in [-1, 1].
// Three sources feed the same four axes:
//   Keyboard  W/S = ly, A/D = lx, ArrowUp/Down = ry, ArrowLeft/Right = rx. Keys ramp the stick instead of
//             snapping it, so a tap is a small input and a hold is full deflection.
//   Touch     the two pads are draggable virtual sticks (pointer events, so a mouse drag works too).
//   Gamepad   an RC radio in USB joystick mode shows up as a gamepad.
// Spring behaviour depends on the flight mode:
//   'beginner'  every axis springs back to 0 (ly = 0 means hold altitude).
//   'acro'      ly is raw throttle and holds where it is left, like a non-centring throttle gimbal.
//               ly = -1 is zero throttle.
// This module only reads input devices; it never sees the drone state (the caller says whether it is airborne).

import { QUAD } from './quad.js';

// Acro stick that gives hover thrust: T_cmd = (ly + 1) / 2 = 1/(T/W)  ->  ly = 2/(T/W) - 1
export const HOVER_LY = 2 / QUAD.tw - 1;

export const STICK = {
  rise: 6,        // /s, key held: stick moves toward ±1 (full deflection in ~0.17 s)
  fall: 10,       // /s, key released: stick returns to centre, faster than it leaves
  thrRate: 0.8,   // /s, acro throttle travel while W/S is held (full range 2 in ~2.5 s; finer hover)
  keyAcroScale: 0.7, // acro only: keyboard roll/pitch reach 70% stick, so a held arrow isn't a full-rate flip
  dead: 0.10,     // radial dead zone (gamepad and touch), rescaled so output is continuous past its edge
  padWake: 0.05,  // gamepad axis change that makes the gamepad the active source
};

const AXES = ['lx', 'ly', 'rx', 'ry'];
// key code -> [axis, direction]
const KEYMAP = {
  KeyW: ['ly', 1], KeyS: ['ly', -1], KeyD: ['lx', 1], KeyA: ['lx', -1],
  ArrowUp: ['ry', 1], ArrowDown: ['ry', -1], ArrowRight: ['rx', 1], ArrowLeft: ['rx', -1],
};

const clamp = v => (v > 1 ? 1 : v < -1 ? -1 : v);
// Scaled radial dead zone: inside radius dz -> 0; outside, magnitude maps (dz..1) -> (0..1)
// along the same direction, so there is no jump at the edge. Square corners exceed 1 and clamp.
function radial(x, y, dz = STICK.dead) {
  const m = Math.hypot(x, y);
  if (m <= dz) return [0, 0];
  const k = (m - dz) / (1 - dz) / m;
  return [clamp(x * k), clamp(y * k)];
}
// Axial version for a single axis (the acro throttle must stay linear across its full travel)
const axial = (v, dz = STICK.dead) => (Math.abs(v) <= dz ? 0 : Math.sign(v) * (Math.abs(v) - dz) / (1 - dz));
// Focus in a form control: the control keeps its keys (Space toggles a checkbox, arrows move a slider).
const typing = e => {
  const t = e.target;
  return !!t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable);
};
const AXES_KEY = 'sdb.gamepadAxes.v1';
const loadAxes = () => {
  try {
    const a = JSON.parse(localStorage.getItem(AXES_KEY));
    if (Array.isArray(a) && a.length === 4 && a.every(n => Number.isInteger(n) && n >= 0 && n < 32)) return a;
  } catch { /* private mode or bad JSON */ }
  return null;
};

export class Sticks {
  constructor({ leftPad, rightPad, onKey } = {}) {
    this.mode = 'beginner';
    this.s = { lx: 0, ly: 0, rx: 0, ry: 0 };   // current output
    this.keys = new Set();
    this.src = 'Keyboard';
    this._axes = loadAxes() || [0, 1, 2, 3];   // gamepad axis index for lx, ly, rx, ry (ly, ry inverted); saved in localStorage
    this.padOK = true;
    this.lastGp = null;                        // previous raw gamepad axes, for wake-on-move
    this.pads = [];
    if (leftPad) this.pads.push(this.makePad(leftPad, 'lx', 'ly'));
    if (rightPad) this.pads.push(this.makePad(rightPad, 'rx', 'ry'));

    window.addEventListener('keydown', e => {
      // macOS sends no keyup for other keys while Meta is down, so drop everything held when it is pressed
      if (e.key === 'Meta' || e.code === 'MetaLeft' || e.code === 'MetaRight') this.keys.clear();
      if (e.ctrlKey || e.metaKey || e.altKey) return;     // browser / OS shortcuts are not sim input
      if (typing(e)) return;
      // Holding Space auto-repeats; the first press is handled below but repeats must not scroll the page either
      if (e.repeat && e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); return; }
      if (KEYMAP[e.code]) {
        e.preventDefault();                    // arrows/space would otherwise scroll the page
        this.keys.add(e.code);
        this.src = 'Keyboard';
        return;
      }
      if (!e.repeat && onKey && onKey(e)) e.preventDefault();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    this.setMode(this.mode);
  }

  get gamepadAxes() { return this._axes; }
  set gamepadAxes(a) {
    this._axes = a;
    try { localStorage.setItem(AXES_KEY, JSON.stringify(a)); } catch { /* private mode */ }
  }

  // Changing mode also moves the throttle stick to a safe spot: centre = hold altitude in beginner;
  // in acro, zero throttle on the ground (as a real radio needs before arming) but hover throttle
  // in the air, so switching mid-flight doesn't cut the motors and drop the drone.
  setMode(mode, { airborne = false } = {}) {
    this.mode = mode === 'acro' ? 'acro' : 'beginner';
    this.s.ly = this.mode === 'acro' ? (airborne ? HOVER_LY : -1) : 0;
    for (const p of this.pads) p.el.dataset.mode = this.mode;
  }

  // Sticks to rest (centred, throttle cut in acro). Useful on respawn. Keys that are still physically
  // held stay in the set: browsers only auto-repeat the last key pressed, so clearing them would ignore
  // every other held key until it was released and pressed again. read() ramps them in from rest.
  reset() {
    this.s.lx = this.s.rx = this.s.ry = 0;
    this.s.ly = this.mode === 'acro' ? -1 : 0;
  }

  read(dt) {
    dt = Math.min(Math.max(dt || 0, 0), 0.1);   // a backgrounded tab must not fling the sticks
    const s = this.s;
    this.pollGamepad(s);

    // Keyboard / spring path for any axis not owned by a held pad or the gamepad
    if (this.src !== 'Gamepad') {
      const held = new Set();
      for (const p of this.pads) if (p.id !== null) held.add(p.ax).add(p.ay);
      for (const a of AXES) {
        if (held.has(a)) continue;
        const target = this.keyTarget(a);
        if (a === 'ly' && this.mode === 'acro') {
          s.ly = clamp(s.ly + target * STICK.thrRate * dt);   // throttle holds where left
          continue;
        }
        // leave centre at `rise`; head back toward (or through) centre at `fall`
        const k = this.mode === 'acro' && (a === 'rx' || a === 'ry') ? STICK.keyAcroScale : 1;
        const tgt = target * k;
        const rate = tgt === 0 || s[a] * tgt < 0 ? STICK.fall : STICK.rise;
        const d = tgt - s[a], step = rate * dt;
        s[a] = Math.abs(d) <= step ? tgt : s[a] + Math.sign(d) * step;
      }
    }

    // Held pads override everything else on their two axes
    let touch = false;
    for (const p of this.pads) {
      if (p.id === null) continue;
      [s[p.ax], s[p.ay]] = this.padOut(p);
      touch = true;
    }

    return { lx: s.lx, ly: s.ly, rx: s.rx, ry: s.ry, src: touch ? 'Touch' : this.src };
  }

  // Moves each pad's dot. Only writes when the value changed, so calling it every frame is cheap.
  show() {
    for (const p of this.pads) {
      const x = this.s[p.ax], y = this.s[p.ay];
      if (x === p.shownX && y === p.shownY) continue;
      p.shownX = x; p.shownY = y;
      p.el.style.setProperty('--sx', x.toFixed(3));
      p.el.style.setProperty('--sy', y.toFixed(3));
    }
  }

  // Left stick dead zone: radial in beginner; in acro only yaw gets one, throttle stays raw.
  shape(x, y) {
    return this.mode === 'acro' ? [clamp(axial(x)), clamp(y)] : radial(x, y);
  }

  // Output of a held pad. Acro throttle is relative to its value at touch, so touching doesn't make it jump.
  padOut(p) {
    if (p.ax === 'lx') {
      if (this.mode === 'acro') return [clamp(axial(p.x)), clamp((p.base ?? 0) + p.y - (p.y0 ?? 0))];
      return radial(p.x, p.y);
    }
    return radial(p.x, p.y);
  }

  keyTarget(a) {
    let t = 0;
    for (const code of this.keys) { const m = KEYMAP[code]; if (m && m[0] === a) t += m[1]; }
    return t;   // both directions held -> 0
  }

  pollGamepad(s) {
    if (!this.padOK) return;
    try {
      const gp = [...(navigator.getGamepads ? navigator.getGamepads() : [])].find(g => g && g.connected);
      if (!gp) {
        this.lastGp = null;
        if (this.src === 'Gamepad') this.src = 'Keyboard';
        return;
      }
      const raw = this.gamepadAxes.map(i => gp.axes[i] || 0);
      if (this.lastGp && raw.some((v, i) => Math.abs(v - this.lastGp[i]) > STICK.padWake)) this.src = 'Gamepad';
      this.lastGp = raw;
      if (this.src !== 'Gamepad') return;
      [s.lx, s.ly] = this.shape(raw[0], -raw[1]);
      [s.rx, s.ry] = radial(raw[2], -raw[3]);
    } catch (e) {
      this.padOK = false;     // some browsers throw on getGamepads in insecure or sandboxed contexts
    }
  }

  // One virtual stick. The dot sits under the finger (absolute position in the square), and
  // pointer capture keeps the touch on this pad even if the finger drifts outside it.
  // Keyboard and gamepad drive the same state, so the pad doubles as an input display.
  makePad(el, ax, ay) {
    if (!el.querySelector('.dot')) el.insertAdjacentHTML('beforeend', '<i class="dot"></i>');
    const p = { el, ax, ay, id: null, x: 0, y: 0, rect: null, shownX: NaN, shownY: NaN };
    const move = e => {
      const r = p.rect;
      p.x = clamp(((e.clientX - r.left) / r.width) * 2 - 1);
      p.y = clamp(1 - ((e.clientY - r.top) / r.height) * 2);   // screen y grows downward
    };
    const release = e => {
      if (e.pointerId !== p.id) return;
      p.id = null;
      el.classList.remove('held');
      // The output keeps the release value; read() then springs it home
      // (or leaves the acro throttle where it is).
      [this.s[ax], this.s[ay]] = this.padOut(p);
      if (el.blur) el.blur();      // TF-49: a pad must not keep focus, or keys act on it
    };
    el.addEventListener('pointerdown', e => {
      if (p.id !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      p.id = e.pointerId;
      p.rect = el.getBoundingClientRect();
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* synthetic or already-ended pointer */ }
      el.classList.add('held');
      if (this.src === 'Gamepad') this.src = 'Keyboard';   // touching takes over from an idle gamepad
      move(e);
      p.y0 = p.y; p.base = this.s[ay];   // TF-50: acro throttle moves relative to where it was
      if (el.blur) el.blur();
    });
    el.addEventListener('pointermove', e => { if (e.pointerId === p.id) move(e); });
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
    el.addEventListener('contextmenu', e => e.preventDefault());   // long-press menu on touch
    return p;
  }
}
