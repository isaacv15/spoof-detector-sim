// Spoof models (scenario a: the drone falsifies its OWN broadcast).
// Each attack produces an offset b_k added to the true position in the packet:
//     reported position  y_k = p_true + b_k + GPS noise
// A "smart" attacker also adds db/dt to the reported velocity so the packet stays self-consistent.

export const ATTACKS = {
  jumpA:  { name: 'Jump A', spoof: true,  desc: 'Bounded scatter: every packet lands at a random point up to R metres from the true position.' },
  jumpB:  { name: 'Jump B', spoof: true,  desc: 'Random walk: a fake position marches away from its last spot, steered within ±15° of the drone heading.' },
  drift:  { name: 'Drift',  spoof: true,  desc: 'Constant-velocity drift: the tag slides away in a fixed direction at a steady speed. Looks like real flight.' },
  glitch: { name: 'GPS glitch', spoof: false, desc: 'Not a spoof. An honest 20 m GPS error that ramps up and back over about 5 s, to test false alarms.' }
};

export function makeAttack(type, prm, rng, truth) {
  const a = { type, spoofVel: false, b: [0, 0], bdot: [0, 0], t: 0, done: false };

  if (type === 'drift') {
    const ang = rng.uni(0, 2 * Math.PI);
    a.vd = [prm.driftSpeed * Math.cos(ang), prm.driftSpeed * Math.sin(ang)];
    a.spoofVel = prm.smart;
  }
  if (type === 'jumpB') {
    a.s = [truth.p[0], truth.p[1]];                       // fake position starts on the drone
    // Heading to march along: the velocity direction when really moving (same > 1 m/s rule as update()).
    // From a hover the velocity has no direction (atan2(0, 0) = 0 would always mean east), so use the nose
    // heading when the caller gives one (live 3-D flight), else a slow drift's direction, else a random one.
    // The autopilot never flies slower than 1 mm/s, so the random draw never runs in the benchmark.
    const sp = Math.hypot(truth.v[0], truth.v[1]);
    a.psi = sp > 1 ? Math.atan2(truth.v[1], truth.v[0])
      : Number.isFinite(truth.yaw) ? truth.yaw
      : sp > 1e-3 ? Math.atan2(truth.v[1], truth.v[0])
      : rng.uni(0, 2 * Math.PI);
    a.spoofVel = prm.smart;
  }
  if (type === 'glitch') { a.A = 20; a.dir = rng.uni(0, 2 * Math.PI); }

  // Called once per transmitted packet (dt = packet interval), whether or not it is received.
  a.update = (dt, tr) => {
    const prev = [...a.b];
    a.t += dt;
    if (type === 'jumpA') {
      const r = rng.uni(prm.jumpR * 0.3, prm.jumpR), th = rng.uni(0, 2 * Math.PI);
      a.b = [r * Math.cos(th), r * Math.sin(th)];
    } else if (type === 'drift') {
      a.b = [a.b[0] + a.vd[0] * dt, a.b[1] + a.vd[1] * dt];
    } else if (type === 'jumpB') {
      if (Math.hypot(tr.v[0], tr.v[1]) > 1) a.psi = Math.atan2(tr.v[1], tr.v[0]);
      const phi = a.psi + rng.uni(-1, 1) * Math.PI / 12;  // ±15°
      const st = prm.jumpStep * rng.uni(0.5, 1.5);
      a.s = [a.s[0] + st * Math.cos(phi), a.s[1] + st * Math.sin(phi)];
      a.b = [a.s[0] - tr.p[0], a.s[1] - tr.p[1]];
    } else if (type === 'glitch') {
      const t = a.t;
      const m = t < 1.5 ? t / 1.5 : t < 2.5 ? 1 : t < 5 ? 1 - (t - 2.5) / 2.5 : 0;
      if (t >= 5) a.done = true;
      a.b = [a.A * m * Math.cos(a.dir), a.A * m * Math.sin(a.dir)];
    }
    a.bdot = [(a.b[0] - prev[0]) / dt, (a.b[1] - prev[1]) / dt];
    return a;
  };
  return a;
}
