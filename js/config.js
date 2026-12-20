// All tunable constants live here so every other module reads one source of truth.
// Units: metres, seconds, radians (degrees only where a UI slider says so).

export const CFG = {
  world: { w: 800, h: 500 },            // airspace size (m); y points north
  physDt: 1 / 120,                       // physics step (s)

  // Simplified multirotor: stick -> commanded acceleration, first-order attitude lag, linear drag.
  // Top speed = aMax / drag ≈ 17.8 m/s.
  drone: { aMax: 8, drag: 0.45, tau: 0.12 },

  gps: { sigP: 1.5, sigV: 0.3 },        // honest GPS noise in each broadcast (1σ)
  dropProb: 0.05,                        // fraction of packets the receivers miss

  // RF receivers of the detection platform (fixed sites). They measure the bearing
  // of the radio signal itself, which comes from the REAL drone even when the packet lies.
  receivers: [
    { id: 'R1', x: 110, y: 40 },
    { id: 'R2', x: 690, y: 40 }
  ],

  kf: { sigA: 4.0 },                     // Kalman process noise: expected pilot acceleration (1σ, m/s²)
  det: { W: 5, k5: 2, k6: 2, warmup: 4 },// window length, CUSUM allowances, packets ignored after track start
  bench: { preRoll: 20, Tmax: 30 }       // benchmark: honest seconds before attack, max detection time
};

export const DEFAULTS = {
  attack: 'drift',
  rate: 2,              // broadcast packets per second
  bearingSigDeg: 1.5,   // RF bearing noise (1σ, degrees)
  driftSpeed: 1.5,      // drift attack speed (m/s)
  jumpR: 80,            // Jump A max scatter radius (m)
  jumpStep: 12,         // Jump B step per packet (m)
  smart: true,          // attacker also spoofs the velocity field so it matches the fake motion
  faPerTenMin: 1        // false-alarm target used to calibrate every threshold
};

export const DETECTORS = [
  { id: 'D1', name: 'Physics bound',      note: 'Implied speed between packets' },
  { id: 'D2', name: 'Packet consistency', note: 'Reported velocity vs position change' },
  { id: 'D3', name: 'Single-packet NIS',  note: 'Kalman innovation, one packet' },
  { id: 'D4', name: 'Windowed NIS',       note: 'Innovation summed over 5 packets' },
  { id: 'D5', name: 'CUSUM',              note: 'Innovation evidence built over time' },
  { id: 'D6', name: 'RF bearing',         note: 'Reported position vs signal bearing' },
  { id: 'D7', name: 'Fused',              note: 'Worst of D5 and D6, calibrated together' }
];
