// SIM SIDE — this module is allowed to see the truth.
// It turns the true drone state (+ any attack offset) into what the RF platform receives:
// one decoded broadcast packet and one bearing measurement per receiver.
//
// Frame: { t, seq, pos: [x, y, z], vel: [vx, vy, vz], bearings: [{ rid, theta, phi }] }
//   - theta = azimuth, phi = elevation of the signal at that receiver (rad, antenna at CFG.receivers[].z).
//     phi is present only for a 3-D truth (a 2-D truth has no height to measure).
//   - Remote ID broadcasts altitude, so pos/vel carry z when the truth has it (the 3-D quad).
//     Index 0/1 are always horizontal x/y, so 2-D consumers that read only [0] and [1] are unaffected.
//   - Spoof offsets are horizontal: b_z = att.b[2] if an attack ever sets it, else 0.
//   - Bearings (azimuth + elevation) come from the REAL drone (scenario a), never from the spoofed position.
//
// Random draw order (fixed; calibration and benchmark results depend on it):
//   x pos, y pos, x vel, y vel, one per receiver azimuth, then z pos, z vel, then one per receiver elevation.
//   The z and elevation draws come last and happen only when the truth is 3-D, so a 2-D truth trajectory
//   (the old autopilot) gets exactly the same noise sequence as before and reports z = vz = 0, and a 3-D
//   truth keeps the same x/y/azimuth/z noise as before elevation existed.
import { CFG } from './config.js';

export const bearingFrom = (r, p) => Math.atan2(p[1] - r.y, p[0] - r.x);
// Elevation of point p seen from receiver r: atan2(height difference, horizontal range).
export const elevationFrom = (r, p) => Math.atan2(p[2] - (r.z || 0), Math.hypot(p[0] - r.x, p[1] - r.y));

const SIG_PZ = 2.5;   // fallback altitude noise (1σ, m) until config.js carries gps.sigPz

// Returns a frame containing ONLY data a real detection platform could have.
export function makeFrame(rng, t, seq, truth, att, opts) {
  const { sigP, sigV } = CFG.gps;
  const b = att ? att.b : [0, 0];
  const vSpoof = att && att.spoofVel ? att.bdot : [0, 0];
  const pos = [truth.p[0] + b[0] + sigP * rng.gauss(), truth.p[1] + b[1] + sigP * rng.gauss(), 0];
  const vel = [truth.v[0] + vSpoof[0] + sigV * rng.gauss(), truth.v[1] + vSpoof[1] + sigV * rng.gauss(), 0];
  // Scenario (a): the radio wave still leaves the REAL drone, so the bearing uses truth.p, not the lie.
  const sig = opts.bearingSigDeg * Math.PI / 180;
  const bearings = CFG.receivers.map(r => ({ rid: r.id, theta: bearingFrom(r, truth.p) + sig * rng.gauss() }));
  if (truth.p.length > 2) {
    const sigPz = CFG.gps.sigPz ?? SIG_PZ, sigVz = CFG.gps.sigVz ?? sigV;
    pos[2] = truth.p[2] + (b[2] || 0) + sigPz * rng.gauss();
    vel[2] = (truth.v[2] || 0) + (vSpoof[2] || 0) + sigVz * rng.gauss();
    // Elevation from the REAL position, same angular noise as the azimuth.
    CFG.receivers.forEach((r, i) => { bearings[i].phi = elevationFrom(r, truth.p) + sig * rng.gauss(); });
  }
  return { t, seq, pos, vel, bearings };
}
