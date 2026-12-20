// Seeded random numbers so calibration and benchmark runs are repeatable.
// mulberry32: tiny, fast, good enough for simulation noise.

export function makeRng(seed) {
  let s = seed >>> 0;
  const r = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Standard normal sample (Box–Muller)
  r.gauss = () => {
    let u = 0;
    while (!u) u = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
  };
  r.uni = (a, b) => a + (b - a) * r();
  return r;
}
