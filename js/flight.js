// Flight side of the sim: the drone's true motion, pilot input, and an autopilot
// that flies aggressive honest flights for calibration and benchmarking.
import { CFG } from './config.js';

export function clipStick(x, y) {
  const m = Math.hypot(x, y);
  return m > 1 ? [x / m, y / m] : [x, y];
}

// Point-mass multirotor in the horizontal plane.
//   a  -> a_cmd  with time constant tau   (attitude can't change instantly)
//   v' = a - drag * v                      (top speed = aMax / drag)
//   p' = v
export class Drone {
  constructor(x = CFG.world.w / 2, y = CFG.world.h / 2) {
    this.p = [x, y];
    this.v = [0, 0];
    this.a = [0, 0];
    this.yaw = Math.PI / 2;
  }

  step(cmd, dt) {
    const { aMax, drag, tau } = CFG.drone;
    const lim = [CFG.world.w, CFG.world.h];
    for (let i = 0; i < 2; i++) {
      this.a[i] += (cmd[i] * aMax - this.a[i]) * Math.min(1, dt / tau);
      this.v[i] += (this.a[i] - drag * this.v[i]) * dt;
      this.p[i] += this.v[i] * dt;
      // Airspace walls: stop at the edge instead of leaving the map
      if (this.p[i] < 5) { this.p[i] = 5; if (this.v[i] < 0) this.v[i] = 0; }
      if (this.p[i] > lim[i] - 5) { this.p[i] = lim[i] - 5; if (this.v[i] > 0) this.v[i] = 0; }
    }
    if (Math.hypot(this.v[0], this.v[1]) > 0.5) this.yaw = Math.atan2(this.v[1], this.v[0]);
  }

  state() { return { p: [...this.p], v: [...this.v] }; }
}

// Keyboard + gamepad (an RC radio in USB joystick mode shows up as a gamepad).
export class Input {
  constructor(onKey) {
    this.keys = new Set();
    this.axes = '2,3';   // which gamepad axes steer; RC radios usually put roll/pitch on 2,3 or 0,1
    this.dead = 0.08;
    this.padOK = true;
    const moveKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
    const typing = e => /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'checkbox';
    window.addEventListener('keydown', e => {
      if (typing(e)) return;
      if (moveKeys.includes(e.code)) { this.keys.add(e.code); e.preventDefault(); return; }
      if (!e.repeat && onKey && onKey(e)) e.preventDefault();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  read() {
    const k = this.keys;
    let x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let y = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let src = 'Keyboard';
    if (this.padOK) {
      try {
        const pads = navigator.getGamepads ? navigator.getGamepads() : [];
        for (const gp of pads) {
          if (!gp) continue;
          const [ia, ib] = this.axes.split(',').map(Number);
          let gx = gp.axes[ia] || 0, gy = -(gp.axes[ib] || 0);
          if (Math.abs(gx) < this.dead) gx = 0;
          if (Math.abs(gy) < this.dead) gy = 0;
          src = 'Gamepad';
          if (gx || gy) { x = gx; y = gy; }
          break;
        }
      } catch (e) { this.padOK = false; }
    }
    return { cmd: clipStick(x, y), src };
  }
}

// Honest "pilot" for calibration: random waypoints, random aggressiveness, sudden hard stops.
// It deliberately flies hard so thresholds aren't tuned on gentle cruising.
export class AutoPilot {
  constructor(rng) { this.r = rng; this.wp = null; this.mode = 'go'; this.modeT = 0; }

  pick() {
    const W = CFG.world, r = this.r;
    this.wp = [r.uni(40, W.w - 40), r.uni(40, W.h - 40)];
    this.kp = r.uni(0.15, 1.2);
    this.kd = r.uni(0.8, 2.0);
    this.lim = r.uni(0.35, 1);
    this.t = 0;
  }

  cmd(d, dt) {
    if (!this.wp) this.pick();
    this.t += dt;
    if (this.mode === 'stop') {                     // brake hard
      this.modeT -= dt;
      if (this.modeT <= 0) this.mode = 'go';
      return clipStick(-d.v[0] * 0.5, -d.v[1] * 0.5);
    }
    const ex = this.wp[0] - d.p[0], ey = this.wp[1] - d.p[1];
    if (Math.hypot(ex, ey) < 15 || this.t > 25) {
      this.pick();
      if (this.r() < 0.25) { this.mode = 'stop'; this.modeT = this.r.uni(0.8, 2.5); }
    }
    const aM = CFG.drone.aMax;                      // PD toward waypoint, saturated stick
    const c = clipStick((this.kp * ex - this.kd * d.v[0]) / aM, (this.kp * ey - this.kd * d.v[1]) / aM);
    return [c[0] * this.lim, c[1] * this.lim];
  }
}
