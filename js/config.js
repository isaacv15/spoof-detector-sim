// All tunable constants live here so every other module reads one source of truth.
// Units: metres, seconds, radians (degrees only where a UI slider says so).

export const CFG = {
  world: { w: 800, h: 500 },            // airspace size (m); y points north
  physDt: 1 / 120,                       // physics step (s)

  // Simplified multirotor: stick -> commanded acceleration, first-order attitude lag, linear drag.
  // Top speed = aMax / drag ≈ 17.8 m/s.
  drone: { aMax: 8, drag: 0.45, tau: 0.12 },

  // Honest GPS noise in each broadcast (1σ). Altitude is noisier than horizontal position (generic
  // GNSS behaviour), so it has its own σ; vertical velocity uses sigV like the horizontal axes.
  gps: { sigP: 1.5, sigV: 0.3, sigPz: 2.5 },
  dropProb: 0.05,                        // fraction of packets the receivers miss

  // RF receivers of the detection platform (fixed sites). They measure the bearing
  // of the radio signal itself, which comes from the REAL drone even when the packet lies.
  // z = antenna height above the ground (m); each receiver measures azimuth AND elevation of the signal.
  receivers: [
    { id: 'R1', x: 110, y: 40, z: 8 },
    { id: 'R2', x: 690, y: 40, z: 8 }
  ],

  // Kalman process noise: expected pilot acceleration (1σ, m/s²). One value for both flight modes,
  // because the receiver can't see the mode: 20 m/s² keeps the filter consistent in FPV flight too
  // (detection-design.md, E3). The D8 bias EKF uses the same motion model.
  kf: { sigA: 20 },
  det: {
    W: 5,          // D4: window length (packets)
    k5: 2,         // D5: CUSUM allowance above the honest NIS mean (dof)
    cap5: 2,       // D5: CUSUM capped at cap5 × threshold, and reset to 0 when an alarm episode ends
    glrWin: 30,    // D6: ramp-GLR window (s); candidate onsets are the packet times inside it
    nearR: 150,    // D8: within this horizontal range (m) of a receiver the bearing noise is inflated by (nearR/ρ)
    qb: 2,         // D8: random-walk intensity of the broadcast offset (m²/s)
    d8Warmup: 10,  // D8: seconds after a track starts before its statistic counts (the offset estimate is
                   //     still settling: honest false alarms run ~4× higher in the first 10 s)
    warmup: 4      // packets ignored after a track starts
  },
  // Benchmark: honest seconds before the attack, max detection time, and the fewest hits
  // a median delay needs before it is shown (fewer hits give a meaningless median).
  bench: { preRoll: 20, Tmax: 30, minHits: 5 },
  // Calibration: honest minutes per flight mode, noise replays of each flight, seed of the honest set.
  calib: { minutesPerMode: 60, passes: 3, seed: 7, noiseSeed: 11 }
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

// The detector set. Everything else (bank, calibration, benchmark, scoreboard) follows this list,
// so removing an entry removes the detector everywhere. IDs stay stable (D1, the old speed bound,
// was retired: a mode-blind speed limit only catches what D3 already catches).
//   fuse: [ids]  a fused detector, computed OUTSIDE the bank from its members' statistics, each
//                divided by its own threshold, and calibrated as one unit (fuse() in detectors.js).
//                Members must be listed before it.
export const DETECTORS = [
  { id: 'D2', name: 'Packet consistency', note: 'Reported velocity vs position change, each axis over its own noise (χ² 3 dof)' },
  { id: 'D3', name: 'Single-packet NIS',  note: 'Kalman innovation of one packet (3-D filter, σa 20 m/s²)' },
  { id: 'D4', name: 'Windowed NIS',       note: 'Innovation summed over the last 5 packets' },
  { id: 'D5', name: 'CUSUM',              note: 'Innovation evidence built over time, capped and reset after each alarm' },
  { id: 'D6', name: 'RF bearing',         note: 'Signal bearing vs the reported position: ramp test with unknown start' },
  { id: 'D8', name: 'Bias EKF',           note: 'Estimates the broadcast offset from position + bearings; alarm on its size' },
  { id: 'D7', name: 'Fused',              note: 'Worst of D3 and D8, each over its own threshold, calibrated together', fuse: ['D3', 'D8'] }
];

// Obstacles in sim coordinates (metres). Kept ≥ 100 m from the spawn point (400, 250).
// Used by the renderer (view3d.js) and by collision in quad.js.
export const OBSTACLES = {
  pillars: [   // x, y, w (square side), h
    [470, 385, 5, 30], [330, 115, 6, 45], [655, 330, 4, 20],
    [150, 310, 6, 60], [705, 430, 5, 35], [560, 85, 4, 15]
  ],
  gates: [     // x, y, bottom z, yaw (deg, gate normal measured from +x CCW), opening (m)
    [525, 300, 0, 0, 6], [300, 335, 12, 90, 6], [600, 175, 25, 30, 7], [235, 175, 5, -45, 6]
  ]
};
