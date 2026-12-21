// Truth-firewall check: the detection side (js/detectors.js, js/kalman.js) must never import,
// directly or through another module, any file that can see the true drone state.
// Run from the project root: node tests/firewall.mjs   or   jsc -m tests/firewall.mjs -- <project root>
import { check, info, finish, argv, readText } from './lib/harness.mjs';

const ROOT = (argv[0] || '.').replace(/\/+$/, '');
const DETECTION_SIDE = ['js/detectors.js', 'js/kalman.js'];
const TRUTH_SIDE = ['flight.js', 'quad.js', 'autopilot3d.js', 'attacks.js', 'traj.js', 'broadcast.js', 'view3d.js'];
// Allow-list: everything the detection side may load. A new import fails F2 until it is reviewed and added here,
// so a future truth-side module can't slip through just because it isn't in TRUTH_SIDE yet.
const ALLOWED = ['js/detectors.js', 'js/kalman.js', 'js/config.js'];

// Resolve a relative specifier against the importing file (both relative to ROOT).
function resolve(from, spec) {
  const parts = from.split('/'); parts.pop();
  for (const s of spec.split('/')) {
    if (s === '' || s === '.') continue;
    if (s === '..') parts.pop(); else parts.push(s);
  }
  return parts.join('/');
}

// Every module specifier a source file can load: static import/export-from, bare import, dynamic import().
// Dynamic imports with a computed argument cannot be checked statically, so they count as a violation.
function specifiers(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, ' ');   // drop block comments: an import inside one is not real
  const found = [], computed = [];
  const add = (re, list = found) => { for (const m of code.matchAll(re)) list.push(m[1]); };
  add(/^[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s*['"]([^'"]+)['"]/gm);
  add(/^[ \t]*import\s*['"]([^'"]+)['"]/gm);
  add(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g);
  add(/\bimport\s*\(\s*([^'"\s)][^)]*)\)/g, computed);
  return { found, computed };
}

// Depth-first walk; returns every reachable module with the chain that reached it.
async function walk(entry) {
  const seen = new Map([[entry, [entry]]]), stack = [entry], problems = [];
  while (stack.length) {
    const file = stack.pop();
    let src;
    try { src = await readText(`${ROOT}/${file}`); }
    catch (e) { problems.push(`cannot read ${file}`); continue; }
    const { found, computed } = specifiers(src);
    for (const c of computed) problems.push(`${file}: dynamic import with computed path ${c.trim()}`);
    for (const spec of found) {
      if (!spec.startsWith('.') && !spec.startsWith('/')) { problems.push(`${file}: bare/external import '${spec}'`); continue; }
      const dep = spec.startsWith('/') ? spec.slice(1) : resolve(file, spec);
      if (!seen.has(dep)) { seen.set(dep, [...seen.get(file), dep]); stack.push(dep); }
    }
  }
  return { seen, problems };
}

const violations = seen => [...seen.entries()].filter(([f]) => TRUTH_SIDE.includes(f.split('/').pop()));

// Sanity check on the checker itself, so the firewall can't pass just because nothing was found:
// js/benchmark.js is evaluation code and legitimately reaches the truth side, so it must be flagged.
{
  const { seen } = await walk('js/benchmark.js');
  const flagged = violations(seen).map(([f]) => f);
  check('F0 checker sanity: js/benchmark.js is flagged for reaching attacks.js, broadcast.js, traj.js, flight.js',
    ['js/attacks.js', 'js/broadcast.js', 'js/traj.js', 'js/flight.js'].every(x => flagged.includes(x)), `flagged ${flagged.join(', ')}`);
  const t = specifiers("import { a,\n  b } from './x.js';\nexport { c } from \"./y.js\";\nimport './z.js';\n// import q from './no.js'\nconst m = await import('./w.js');");
  check('F0 parser sanity: multi-line, export-from, bare, dynamic imports found; commented line ignored',
    ['./x.js', './y.js', './z.js', './w.js'].every(s => t.found.includes(s)) && !t.found.includes('./no.js'), t.found.join(', '));
}

for (const entry of DETECTION_SIDE) {
  const { seen, problems } = await walk(entry);
  const bad = violations(seen);
  check(`F1 ${entry} cannot reach any truth-side module`, bad.length === 0 && problems.length === 0,
    bad.length || problems.length
      ? [...bad.map(([, chain]) => chain.join(' -> ')), ...problems].join('; ')
      : `reaches only ${[...seen.keys()].join(', ')}`);
}
for (const entry of DETECTION_SIDE) {
  const { seen } = await walk(entry);
  const extra = [...seen.keys()].filter(f => !ALLOWED.includes(f));
  check(`F2 ${entry} loads only allow-listed modules`, extra.length === 0,
    extra.length ? `not reviewed: ${extra.map(f => seen.get(f).join(' -> ')).join('; ')}` : '');
}
info(`truth side: ${TRUTH_SIDE.join(', ')}; allowed: ${ALLOWED.join(', ')}`);

finish('firewall');
