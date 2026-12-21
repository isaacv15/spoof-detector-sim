// Layout shell (UI only: no simulation data passes through this module).
// One DOM serves three fixed layouts. This module only writes body attributes
// (data-layout, data-rp, data-drawer); css/style.css draws them. No node ever moves.
//   data-layout  mission | cinematic | split
//   data-rp      race | console | inspect | log | bench | none (none: cinematic only)
//   data-drawer  '' | attack | settings

export const LAYOUTS = { mission: 'Mission control', cinematic: 'Cinematic', split: 'Split telemetry' };
const ORDER = Object.keys(LAYOUTS);
const ALIAS = { pilot: 'mission', flight: 'cinematic', race: 'split', analysis: 'split', study: 'split', learn: 'split' };
const DEFAULT_RP = { mission: 'race', cinematic: 'none', split: 'race' };
const RPS = ['race', 'console', 'inspect', 'log', 'bench', 'none'];
export const THEMES = { ocean: 'Ocean', neon: 'Neon', amber: 'Amber', aurora: 'Aurora' };
const THEME_KEY = 'sdb.theme.v1';
const VIEW_KEY = 'sdb.view.v3', INTRO_KEY = 'sdb.intro.v1';

const load = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const norm = n => (LAYOUTS[n] ? n : ALIAS[n] || null);

export function initLayout($) {
  const body = document.body;
  const params = new URLSearchParams(location.search);
  const saved = load(VIEW_KEY) || {};
  let layout = norm(params.get('layout')) || norm(saved.layout) || 'mission';
  let rp = RPS.includes(saved.rp) && norm(saved.layout) === layout ? saved.rp : DEFAULT_RP[layout];
  if (norm(params.get('layout'))) rp = DEFAULT_RP[layout];   // an explicit link wins over the saved panel
  let drawer = '';
  const savedTheme = load(THEME_KEY);
  let theme = THEMES[savedTheme] ? savedTheme : 'ocean';
  const getTheme = () => theme;
  function setTheme(n) {
    if (!THEMES[n]) return;
    theme = n;
    body.dataset.theme = n;
    store(THEME_KEY, n);
    const el = document.getElementById('themeName');
    if (el) el.textContent = THEMES[n];
  }
  setTheme(theme);

  const menu = $('menu'), menuBtn = $('menuBtn');
  const howto = $('howto'), keys = $('keys');
  const tabs = [...document.querySelectorAll('.tab')];

  function emit() { window.dispatchEvent(new CustomEvent('sdb:layout', { detail: { layout, rp } })); }

  function render() {
    if (layout !== 'cinematic' && rp === 'none') rp = 'race';
    body.dataset.layout = layout;
    body.dataset.rp = rp;
    body.dataset.drawer = drawer;
    $('layoutBtn').textContent = LAYOUTS[layout];
    for (const t of tabs) t.setAttribute('aria-pressed', String(t.dataset.tab === rp));
    for (const p of document.querySelectorAll('.pick')) p.setAttribute('aria-checked', String(p.dataset.pick === layout));
    $('attackBtn').setAttribute('aria-expanded', String(drawer === 'attack'));
    $('settingsBtn').setAttribute('aria-expanded', String(drawer === 'settings'));
    emit();
  }

  function set(name) {
    const n = norm(name);
    if (!n) return;
    layout = n;
    rp = DEFAULT_RP[n];
    render();
  }
  const cycle = () => set(ORDER[(ORDER.indexOf(layout) + 1) % ORDER.length]);
  function panel(id) {
    if (!RPS.includes(id)) return;
    rp = id;
    render();
  }

  function setMenu(open) {
    menu.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
  }
  function setDrawer(d) { drawer = drawer === d ? '' : d; render(); }

  function openDialog(d) { if (!d.open) d.show(); }
  function closeDialog(d) { if (d.open) d.close(); }
  const keysDlg = () => { setMenu(false); openDialog(keys); };

  $('layoutBtn').addEventListener('click', cycle);
  $('themeBtn').addEventListener('click', () => { const k = Object.keys(THEMES); setTheme(k[(k.indexOf(theme) + 1) % k.length]); });
  menuBtn.addEventListener('click', () => setMenu(menu.hidden));
  for (const p of document.querySelectorAll('.pick')) p.addEventListener('click', () => { set(p.dataset.pick); setMenu(false); });
  document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target) && e.target !== menuBtn) setMenu(false); });

  for (const t of tabs) {
    t.addEventListener('click', () => {
      const id = t.dataset.tab;
      if (layout === 'cinematic' && rp === id) rp = 'none'; else rp = id;
      render();
    });
  }
  $('sideClose').addEventListener('click', () => { if (layout === 'cinematic') { rp = 'none'; render(); } });

  $('attackBtn').addEventListener('click', () => setDrawer('attack'));
  $('settingsBtn').addEventListener('click', () => { setMenu(false); setDrawer('settings'); });
  $('settingsClose').addEventListener('click', () => { drawer = ''; render(); });
  $('keysBtn').addEventListener('click', keysDlg);
  $('keysClose').addEventListener('click', () => closeDialog(keys));
  $('howBtn').addEventListener('click', () => { setMenu(false); openDialog(howto); });
  $('howClose').addEventListener('click', () => { closeDialog(howto); store(INTRO_KEY, 1); });
  howto.addEventListener('close', () => store(INTRO_KEY, 1));

  $('saveLayout').addEventListener('click', () => {
    store(VIEW_KEY, { layout, rp });
    for (const k of ['sdb.layout.v2', 'sdb.layout.custom.v2', 'sdb.layout.custom.v1']) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
    setMenu(false);
  });

  // Esc closes the menu first, then the drawer, then a dialog.
  addEventListener('keydown', e => {
    if (e.code !== 'Escape') return;
    if (!menu.hidden) setMenu(false);
    else if (drawer) { drawer = ''; render(); }
    else if (howto.open) { closeDialog(howto); store(INTRO_KEY, 1); }
    else if (keys.open) closeDialog(keys);
  });

  render();
  let intro = false;
  try { intro = !localStorage.getItem(INTRO_KEY); } catch { /* ignore */ }
  if (intro && params.get('intro') !== '0') openDialog(howto);

  return { getTheme, setTheme, cycle, set, panel, keys: keysDlg, consoleShown: () => rp === 'race' || rp === 'console' };
}
