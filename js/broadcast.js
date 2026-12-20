// SIM SIDE — this module is allowed to see the truth.
// It turns the true drone state (+ any attack offset) into what the RF platform receives:
// one decoded broadcast packet and one bearing measurement per receiver.
import { CFG } from './config.js';

export const bearingFrom = (r, p) => Math.atan2(p[1] - r.y, p[0] - r.x);

// Returns a frame containing ONLY data a real detection platform could have.
export function makeFrame(rng, t, seq, truth, att, opts) {
  const { sigP, sigV } = CFG.gps;
  const b = att ? att.b : [0, 0];
  const vSpoof = att && att.spoofVel ? att.bdot : [0, 0];
  const pos = [truth.p[0] + b[0] + sigP * rng.gauss(), truth.p[1] + b[1] + sigP * rng.gauss()];
  const vel = [truth.v[0] + vSpoof[0] + sigV * rng.gauss(), truth.v[1] + vSpoof[1] + sigV * rng.gauss()];
  // Scenario (a): the radio wave still leaves the REAL drone, so the bearing uses truth.p, not the lie.
  const sig = opts.bearingSigDeg * Math.PI / 180;
  const bearings = CFG.receivers.map(r => ({ rid: r.id, theta: bearingFrom(r, truth.p) + sig * rng.gauss() }));
  return { t, seq, pos, vel, bearings };
}
