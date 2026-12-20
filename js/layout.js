// Workspace layout (UI only: no simulation data passes through this module).
//
// The screen is a fixed grid: the two views on top, the control strip along the bottom,
// and a dock on each side of the views. Panels (race, benchmark, log, notes) live in a
// hidden parking area until opened; opening one moves its DOM node into a dock, so every
// id and event listener in main.js keeps working wherever the panel sits.
//
// A preset is only a starting arrangement. After picking one you can open/close panels
// from the tabs, move a panel to the other dock, and drag a dock's edge to resize it.
// The current arrangement is remembered between visits; "Save layout" stores it as
// your own preset.

import { CFG } from './config.js';

const KEY = 'sdb.layout.v1';          // last arrangement
const CUSTOM = 'sdb.layout.custom.v1'; // the user's saved preset

const PANEL_IDS = ['race', 'bench', 'log', 'notes'];

// lw / rw = dock widths as % of the stage width.
// views: 'auto' = side by side (50/50) unless stacking would draw the map larger; 'stack' = always stacked.
export const PRESETS = {
  flight:   { name: 'Flight',   views: 'auto',  left: [],       right: [],                lw: 26, rw: 30 },
  race:     { name: 'Race',     views: 'auto',  left: [],       right: ['race', 'log'],   lw: 26, rw: 34 },
  analysis: { name: 'Analysis', views: 'auto',  left: ['race'], right: ['bench'],         lw: 28, rw: 36 },
  study:    { name: 'Study',    views: 'stack', left: [],       right: ['bench', 'race'], lw: 26, rw: 58 },
  learn:    { name: 'Learn',    views: 'auto',  left: [],       right: ['notes', 'log'],  lw: 26, rw: 30 }
};

const clone = o => JSON.parse(JSON.stringify(o));
const load = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// Repair anything stale in a stored layout (unknown panels, duplicates, odd widths).
function sanitize(s) {
  if (!s || typeof s !== 'object') return null;
  const seen = new Set();
  const list = a => (Array.isArray(a) ? a : []).filter(id => PANEL_IDS.includes(id) && !seen.has(id) && seen.add(id));
  return {
    preset: typeof s.preset === 'string' ? s.preset : '',
    views: s.views === 'stack' ? 'stack' : 'auto',
    left: list(s.left), right: list(s.right),
    lw: clamp(+s.lw || 26, 16, 65), rw: clamp(+s.rw || 30, 16, 65)
  };
}

export function initLayout($) {
  const stage = $('stage'), views = $('views'), park = $('parking'), sel = $('preset');
  const dock = { left: $('dockL'), right: $('dockR') };
  const panel = {};
  // ?layout=<preset> in the URL wins (handy for sharing a demo link); else the last arrangement.
  const q = new URLSearchParams(location.search).get('layout');
  let L = PRESETS[q] ? { ...clone(PRESETS[q]), preset: q }
        : sanitize(load(KEY)) || { ...clone(PRESETS.flight), preset: 'flight' };

  // ---- give every panel header the same buttons: move to the other dock, close ----
  for (const el of document.querySelectorAll('.panel')) {
    const id = el.dataset.panel;
    panel[id] = el;
    const head = el.querySelector('.ph');
    const mv = document.createElement('button');
    mv.className = 'mv';
    mv.addEventListener('click', () => move(id));
    const x = document.createElement('button');
    x.textContent = '✕';
    x.title = 'Close panel';
    x.setAttribute('aria-label', 'Close panel');
    x.addEventListener('click', () => close(id));
    head.append(mv, x);
  }

  const sideOf = id => (L.left.includes(id) ? 'left' : L.right.includes(id) ? 'right' : null);
  const changed = () => { L.preset = ''; apply(); };

  function open(id, side = 'right') { if (!sideOf(id)) { L[side].push(id); changed(); } }
  function close(id) { const s = sideOf(id); if (s) { L[s] = L[s].filter(x => x !== id); changed(); } }
  function move(id) {
    const s = sideOf(id); if (!s) return;
    const t = s === 'left' ? 'right' : 'left';
    L[s] = L[s].filter(x => x !== id);
    L[t].push(id);
    changed();
  }

  // Grid columns: only docks that hold something take space.
  function setColumns() {
    const cols = [];
    if (L.left.length) cols.push(`${L.lw}%`);
    cols.push('minmax(0,1fr)');
    if (L.right.length) cols.push(`${L.rw}%`);
    stage.style.gridTemplateColumns = cols.join(' ');
  }

  // Side by side gives each map (w/2) × h; stacked gives w × (h/2). The world is W × H,
  // so the map scale is s = min(width/W, height/H) for each option: pick the larger.
  function arrangeViews() {
    const W = CFG.world.w, H = CFG.world.h, w = views.clientWidth, h = views.clientHeight;
    const side = Math.min(w / 2 / W, h / H), stack = Math.min(w / W, h / 2 / H);
    views.classList.toggle('stack', L.views === 'stack' || (w > 0 && stack > side * 1.05));
  }
  new ResizeObserver(arrangeViews).observe(stage);

  // Put every panel DOM node where the layout says, then refresh tabs and the preset menu.
  function apply() {
    for (const side of ['left', 'right']) {
      const d = dock[side];
      for (const p of d.querySelectorAll('.panel')) park.append(p);
      for (const id of L[side]) {
        d.append(panel[id]);
        const mv = panel[id].querySelector('.mv');
        mv.textContent = side === 'left' ? '⇥' : '⇤';
        mv.title = side === 'left' ? 'Move to right dock' : 'Move to left dock';
        mv.setAttribute('aria-label', mv.title);
      }
      d.hidden = !L[side].length;
    }
    setColumns();
    arrangeViews();
    for (const t of document.querySelectorAll('.tab')) t.setAttribute('aria-pressed', sideOf(t.dataset.tab) ? 'true' : 'false');
    fillMenu();
    store(KEY, L);
  }

  function fillMenu() {
    const custom = load(CUSTOM);
    const opts = Object.entries(PRESETS).map(([k, p]) => [k, p.name]);
    if (custom) opts.push(['saved', 'My layout']);
    if (!L.preset) opts.push(['', 'Modified']);
    sel.innerHTML = opts.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
    sel.value = L.preset;
  }

  sel.addEventListener('change', () => {
    const v = sel.value;
    const src = v === 'saved' ? sanitize(load(CUSTOM)) : PRESETS[v] && clone(PRESETS[v]);
    if (!src) return;
    L = { ...sanitize(src), preset: v };
    if (q) history.replaceState(null, '', location.pathname);   // drop ?layout= once the user picks
    apply();
  });

  $('saveLayout').addEventListener('click', () => {
    store(CUSTOM, { ...L, preset: 'saved' });
    L.preset = 'saved';
    apply();
  });

  for (const t of document.querySelectorAll('.tab')) {
    t.addEventListener('click', () => (sideOf(t.dataset.tab) ? close(t.dataset.tab) : open(t.dataset.tab)));
  }

  // ---- drag a dock's inner edge to resize it ----
  for (const g of document.querySelectorAll('.grip')) {
    const side = g.dataset.side;
    g.addEventListener('pointerdown', e => {
      e.preventDefault();
      g.setPointerCapture(e.pointerId);
      g.classList.add('drag');
      const onMove = ev => {
        const r = stage.getBoundingClientRect();
        const pct = side === 'left' ? (ev.clientX - r.left) / r.width * 100 : (r.right - ev.clientX) / r.width * 100;
        L[side === 'left' ? 'lw' : 'rw'] = Math.round(clamp(pct, 16, 65) * 10) / 10;
        setColumns();
      };
      const onUp = () => {
        g.classList.remove('drag');
        g.removeEventListener('pointermove', onMove);
        g.removeEventListener('pointerup', onUp);
        g.removeEventListener('pointercancel', onUp);
        changed();
      };
      g.addEventListener('pointermove', onMove);
      g.addEventListener('pointerup', onUp);
      g.addEventListener('pointercancel', onUp);
    });
  }

  apply();
  return { open, close, toggle: id => (sideOf(id) ? close(id) : open(id)) };
}
