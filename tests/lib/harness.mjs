// Tiny test harness shared by the JS tests. Runs under Node and the JavaScriptCore shell.
//   check(name, condition, detail)  records PASS/FAIL and prints one line
//   info(text)                      prints a line that is not a check
//   finish()                        prints the summary; throws if anything failed (non-zero exit in both engines)
const g = globalThis;
export const isNode = !!(g.process && g.process.versions && g.process.versions.node);
export const out = (!isNode && typeof g.print === 'function' && typeof g.window === 'undefined')
  ? (...a) => g.print(a.join(' '))
  : (...a) => g.console.log(a.join(' '));
export const argv = isNode ? g.process.argv.slice(2)
  : g.Deno ? g.Deno.args
  : g.scriptArgs ? Array.from(g.scriptArgs)
  : g.arguments ? Array.from(g.arguments) : [];

// Read a text file (path relative to the current directory, or absolute).
export async function readText(path) {
  if (isNode) { const fs = await import('node:fs'); return fs.readFileSync(path, 'utf8'); }
  if (g.Deno) return g.Deno.readTextFileSync(path);
  if (typeof g.readFile === 'function') return g.readFile(path);
  throw new Error('no file reader in this JS engine');
}

export const now = () => (g.performance && g.performance.now ? g.performance.now() : Date.now());

let pass = 0, fail = 0;
const failed = [];
export function check(name, ok, detail = '') {
  if (ok) pass++; else { fail++; failed.push(name); }
  out(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? '  (' + detail + ')' : ''}`);
  return !!ok;
}
export function info(text) { out(`     ${text}`); }

export function finish(suite) {
  if (fail) {
    out(`${suite}: ${fail} FAILED, ${pass} passed: ${failed.join('; ')}`);
    throw new Error(`${suite}: ${fail} check(s) failed`);
  }
  out(`ALL PASS ${suite}: ${pass} checks`);
}
