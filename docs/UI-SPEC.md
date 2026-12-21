# UI spec: three layouts, one markup (architect, v18 target; builders read all of this first)

## Why
The clutter comes from layout freedom: six presets, free docking, grips, splitters, move/close buttons on every panel,
five top-level tabs, a `<kbd>` hint that looks clickable, and a 5-column control strip. Swap freedom for three fixed,
composed layouts that the Layout button cycles. Body attributes carry the state and CSS draws it. One DOM serves all
three layouts, so no node moves at runtime and every id main.js uses stays valid.

## Body attributes (the whole contract between JS and CSS)
| attr | values | written by |
|---|---|---|
| `data-layout` | `mission` \| `cinematic` \| `split` | js/layout.js |
| `data-rp` (right panel) | `race` \| `console` \| `inspect` \| `log` \| `bench` \| `none` (cinematic only) | js/layout.js |
| `data-drawer` | `` \| `attack` \| `settings` | js/layout.js |
| `data-state` | `fly` \| `armed` \| `spoofing` \| `detected` | js/main.js |
| `data-quality` | `low` \| `med` \| `high` | js/main.js |
`fly` means no track yet (`!S.bank.kf.ready` or `S.bank.n <= CFG.det.warmup`). `armed` means a track and no attack. `spoofing` means an attack is running
(a glitch counts; the pill says "GPS glitch"). `detected` means a spoof is running and `S.first.D7 !== undefined`. Stop goes to `armed`. Display only: gates nothing.

## DOM (index.html; `*` = existing id/class/attr kept exactly)
```
body[data-layout][data-rp][data-drawer][data-state][data-quality]
 header.topbar
   .brand (hand-made inline SVG mark + "Spoof detection bench"; original, so no ASSETS.md entry)
   span.seg2[aria-label="Flight mode"] > button.fm*[data-m=beginner|acro]*      (moved from the pilot header)
   .spacer
   span#pstat*.pill[role=status]   text "Honest" | "Spoofing · Drift · 12.3 s" | "GPS glitch · 3.0 s" | "Detected · 4.1 s"
   button#layoutBtn (text = current layout name, title "Layout (L)", click = next)   button#menuBtn[aria-haspopup=menu][aria-expanded]
   div#menu.menu[role=menu][hidden]
     button.pick[role=menuitemradio][data-pick=mission|cinematic|split][aria-checked] ; button#saveLayout* "Save as default view"
     label.sel "Render quality" > select#quality* ; button#settingsBtn "Gamepad & calibration…" ; button#keysBtn "Keyboard shortcuts ?" ; button#howBtn "How it works"
 main#app
   section#hero.view.pview[aria-label="Pilot view"]
     div.cv.fpv*  canvas#pilot*, div.hud#hud* (children unchanged), .stick.l*/.stick.r* (#padL/#padR unchanged)
       div.view-tools  span.seg2[aria-label=Camera] > button.cm*[data-c=chase|fpv]* ; span.legend[title=full text] (2 swatches)
   aside#side.side[aria-label="Detection"]
     nav.rseg[role=group][aria-label="Detection panels"]  button.tab[data-tab=race|console|inspect|log|bench]*[aria-pressed] ; button#sideClose
     div.rstack
       section.panel[data-panel=race]    header.ph > h2.ph-t "Detector race", span#raceT.ph-meta ; div.pb > p#raceEmpty.empty, table#board.lanes* (thead kept), p#boardnote*
       section.panel.cpanel[data-panel=console]  header.ph > h2.ph-t "Detection console",
                     span.ph-act > label.ck > input#reveal* "Truth", button#c3dBtn* "3D", span#cstat*.chip[role=status][aria-live=polite]
                     div.cv#cvbox* > canvas#console* (main.js appends #console3d here) ; div.legend
       section.panel[data-panel=inspect] header.ph ; div.pb#inspect*
       section.panel[data-panel=log]     header.ph ; div.pb > ol#log*
       section.panel[data-panel=bench]   header.ph ; div.pb (children unchanged; #bres starts with a p.empty)
   footer#strip.strip[aria-label="Controls"]
     ol.steps > li[data-s=fly|armed|spoofing|detected][title] ; div.seg#models[aria-label="Spoof model"] > button.atk*#a-jumpA|a-jumpB|a-drift|a-glitch*
     button#spoof*.go ; button#attackBtn[aria-expanded][aria-controls=attackDrawer] "Attack" ; button#reset*
     div#attackDrawer.drawer  p#atkdesc*, label.ck > input#smart*, label.knob ×3 (#driftSpeed #jumpR #jumpStep + outputs)*
 aside#settings.sheet[aria-label=Settings]  header.ph (h2, button#settingsClose)
     "Sensor": #bearingSigDeg*, #rate*, #faPerTenMin* ; "Calibration": #calinfo*, #calMine* ; "Gamepad": #axes*
 dialog#howto[aria-labelledby=howtoT]  quick start in 3 steps (Fly / Start spoof / Watch the race; "Inspect explains every detector
     and the Kalman filter"), then the current .notes text, then button#howClose "Start flying"
 dialog#keys[aria-labelledby=keysT]  shortcut table (the old .hint text + L layout, ? this sheet, Esc close)
```
Removed: `#stage #views #dockL #dockR #parking #preset .grip .split .vh .hint .layout-ctl .controls .grp`, panel `.mv`/`.x`.

## Layout geometry (css/style.css, pure CSS on `data-layout`)
- **mission**: `#app` grid areas `"hero side" "strip strip"`, columns `minmax(0,1fr) clamp(360px,32vw,560px)`, rows `minmax(0,1fr) var(--h-strip)`,
  gap and padding `--s1`. In `.rstack`, race is `flex:none` (content height, max 55%) and the console is `flex:1; min-height:200px`.
- **cinematic**: the hero goes full-bleed. The topbar and strip are `position:fixed` glass (strip bottom `--s1`, sides `--s2`). `.rseg` is
  a glass pill top-right under the topbar. `.rstack` is a glass sheet `width:min(400px,36vw)` that slides in from the right (`transform`,
  `--t`, none under reduced motion) while `data-rp != none`. `.side` gets `pointer-events:none` and its children `auto`.
  Clicking the active segment or `#sideClose` sets `none`.
- **split**: like mission, but columns `minmax(0,1fr) minmax(0,1fr)`. Race over console, console `flex:1`.
- Panel visibility in every layout: `race` shows race and console. `console|inspect|log|bench` shows that panel alone. `none` hides
  `.rstack`. Hidden means `display:none`; inspector.js already skips work when `offsetParent` is null.
- **HUD safe box** (css/fpv.css): the hud, sticks and `.view-tools` are inset by `--safe-t/--safe-r/--safe-b/--safe-l` (default 0).
  Cinematic sets `--safe-t: calc(var(--h-bar) + var(--s1))` and `--safe-b: calc(var(--h-strip) + var(--s2))`. While the sheet is open it also
  sets `--safe-r: calc(min(400px,36vw) + var(--s2))`. No HUD item is ever under glass. Perf overlay: `top: calc(var(--safe-t) + 48px)`.
- Drawers: `#attackDrawer` is `position:absolute; bottom:100%` above the strip, right-aligned to `#attackBtn`, 360px wide. `#settings` is a fixed
  right sheet, 360px wide. The menu is a popover under `#menuBtn`, z-index above the sheets.
- Narrow (`max-width:899px`, `max-height:520px`): `data-layout` is ignored and the page scrolls: hero (aspect 8/5), then strip (wraps), then side
  (panels `max-height:80vh`). Canvases use `pan-y`; pads keep `touch-action:none`.
- Race lanes: `#board tbody{display:flex;flex-direction:column}`, `tr{display:grid}` with columns `7.5em 1fr auto 4.5em 2.5em`
  (name, track, status, delay, FA). main.js sets an inline `order` on each tr. Lane height is `--h-lane`.

## Design tokens (new css/tokens.css, linked before style.css; style.css and fpv.css use only these)
- Space (8 px grid): `--s0:4px` (icon gaps only), `--s1:8px --s2:16px --s3:24px --s4:32px`. Heights: `--h-bar:40px`, `--h-ctl:32px`
  (buttons, panel header, segments), `--h-strip:56px`, `--h-lane:24px`; small controls 24px.
- Type, two sizes only: `--fs:13px/20px` (body, buttons, titles at 600) and `--fs-s:11px/16px` (labels, meta, chips, pill, table heads;
  section labels uppercase with .06em spacing). `--font-sans` IBM Plex Sans and `--font-mono` IBM Plex Mono, both OFL and already in use. `.num, output, .chip,
  .pill, #raceT` use mono with `tabular-nums`. Exempt: the HUD/OSD inside `.cv.fpv` (instrument, cq sizes). Bench `.fig .v` drops to 13/600.
- UI colour: `--bg #0b1014 --surface #11181d --surface-2 #172027 --line #223039 --ink #e6ebee --mute #8c9ba4`. One accent:
  `--accent #5cc8da` / `--accent-ink #071318`, used for pressed segments, the focus ring, the Start spoof fill (Stop is the outline) and the current step.
  For alarms only: `--warn #f0b44c` and `--alarm #ff5148`, used solely on `.warn .alarm .hot .pill.detected` and `#log .fa .hit`. No red buttons.
- Data colours (canvas legends and pad dot only): `--data-tag #ff6b57 --data-est #5cc8da --data-drone #7c8a92`.
- Surfaces: `--r:6px` (controls) and `--r2:10px` (panels, sheets). `--shadow:0 8px 24px rgba(0,0,0,.45)`. `--glass:rgba(10,14,17,.80)` with
  `blur(10px)`, opaque `--surface` under `[data-quality=low]`. Motion: `--t:160ms ease-out`.
- Shared panel header `.ph` (every panel, sheet and dialog): height `--h-ctl`, padding `0 --s1 0 --s2`. Inside it, `h2.ph-t` is `--fs`/600
  with a one-line ellipsis, `.ph-meta` is `--fs-s` mono mute, and `.ph-act` holds right-aligned 24px controls.
- Empty state `.empty`: centred, padding `--s2`, an `--fs-s` uppercase mute label then one `--fs` sentence. Used for `#raceEmpty` ("No race yet.
  Press Start spoof (Space) to race the detectors."), `#bres`, the first `#log` item, and the console before packets.
- Pill modifiers on `#pstat.pill`: `.honest` (neutral), `.spoofing` (accent outline), `.glitch` (neutral outline), `.detected` (alarm fill).
  Stepper: `body[data-state=X] li[data-s=X]` is current (accent). Earlier steps are done (mute with a check).

## js/layout.js (rewrite, about 120 lines; UI only, no simulation data)
- `LAYOUTS = { mission:'Mission control', cinematic:'Cinematic', split:'Split telemetry' }`, cycling m→c→s. Aliases for old links and tests:
  `pilot→mission, flight→cinematic, race|analysis|study|learn→split`. Default rp: mission `race`, cinematic `none`, split `race`.
  A `none` carried into mission or split becomes `race`.
- Start: `?layout=` (alias-mapped), else `localStorage['sdb.view.v3']` = `{layout, rp}`, else mission. Cycling does not persist.
  `#saveLayout` stores `{layout, rp}` and removes the old `sdb.layout.*` keys.
- Wires `#layoutBtn` (cycle), the menu (`.pick`, closes on outside click or Esc, `aria-expanded`), and the `.tab` buttons (set rp, sync
  `aria-pressed`; in cinematic the active one toggles to `none`). Also `#sideClose`, `#attackBtn`/`#settingsBtn`/`#settingsClose`
  (`data-drawer`, `aria-expanded`), `#keysBtn` and `#howBtn` (`dialog.show()`, non-modal so nothing is inerted), and `#howClose`.
  Esc closes the menu first, then the drawer, then the dialog.
- First run: open `#howto` if `localStorage['sdb.intro.v1']` is unset and the URL lacks `intro=0`. Closing it sets the key.
- After every change, dispatch `window` event `sdb:layout` with `{layout, rp}`. Export
  `initLayout($) → { cycle(), set(name), panel(id), keys(), consoleShown() }`, where `consoleShown` = rp ∈ {race, console}.
- Deleted: PRESETS, sanitize, custom v1/v2, docks, `fitConsole`, splitters, grips, ResizeObservers.

## js/main.js changes (behaviour only)
1. `const layout = initLayout($)`. In onKey, `KeyL` calls `layout.cycle()` and `Slash`+shift calls `layout.keys()`. On `sdb:layout`, set `consoleDirty = true`.
2. `syncState()` once per frame writes `body.dataset.state` and the `#pstat` text and class, only on change. `setQuality` also writes `body.dataset.quality`.
3. Console 3D by default: `set3d(true)` after init (a WebGL failure leaves 2D). Skip all console drawing while `!layout.consoleShown()`.
4. Race lanes. `buildBoard()` emits `<tr class="lane" data-id>` with cells name (`<b>Dn</b>name`), track
   (`<div class="track"><i class="tfill" id="t-Dn"></i></div><div class="bar"><i id="b-Dn"></i><span></span></div>`), `#s-Dn` chip, `#d-Dn`, `#f-Dn`.
   `updateBoard()` sets the tfill width to `elapsed / CFG.bench.Tmax`, frozen at `S.first[id]` with `.done`. Lanes are ordered by finish (fired lanes
   by delay, then the rest in config order) through `tr.style.order`. `#raceT` shows elapsed time. `#raceEmpty.hidden` is true while a race is running or held.
   `endAttack()` saves `S.lastFirst = {...S.first}` so the last race stays drawn after `resetTrack`.

## Build tasks (3 builders in parallel on disjoint files, then integration)
Phase 1 (parallel, each against this spec only):
- **B1 shell**: `index.html` (the DOM above, plus `<link href="css/tokens.css">`), `js/layout.js` (rewrite), `tests/ui-layout.html` (rewrite).
- **B2 behaviour**: `js/main.js` (items 1-4), `tests/console3d.html`, `tests/inspector.html`, `tests/mainflow.html`, `tests/README.md`.
- **B3 look**: `css/tokens.css` (new), `css/style.css` (rewrite: shell, 3 layouts, panels, lanes, strip, drawers, menu, dialogs, `.ins-*`
  restyled with tokens), `css/fpv.css` (safe-box insets and tokens; HUD sizes unchanged).
Phase 2 (serial): B1 runs ui-layout and sends each failure to the file's owner; then B2 runs the full `tests/run.sh`. No builder edits another
builder's file. js/inspector.js, js/render.js and js/console3d.js stay untouched.

## Test changes
- **tests/ui-layout.html** (B1). Cases: `{mission,cinematic,split}×{1280x720,1440x900,1920x1080}`, `mission-2560`, `narrow-800`, `cycle`,
  `chrome`, `intro`. Children load with `&intro=0`, except in the `intro` case. `settle()` waits 2 RAF + 300 ms (no preset re-dispatch). Kept, adapted:
  - race-fit: 7 lanes, then padded to 8, with no scroll and no horizontal clip; console w:h ≤ 3 and h ≥ 160. Cinematic clicks `[data-tab=race]` first.
  - console-hd: one row, everything inside.
  - hud: no overlaps, inside the safe box, not touching `.topbar`, `#strip`, `.rseg`, `.rstack` or `.view-tools`.
  - legend: now in `.view-tools`. touch: narrow layout. selects: open the menu and the settings sheet first.
  - a11y: sliders labelled and distinct, `#cstat` live, `.tab` names distinct with one pressed (none in cinematic), canvases role=img, dialogs labelled.
  - contrast: HUD ≥ 4.5, pad ≥ 3, and `--ink` on `--glass` over white ≥ 4.5.
  Dropped: header (no `.vh`), hint, close-button names. New:
  - topbar: one row, nothing clipped, worst pill text "Spoofing · Jump A · 888.8 s" fits at 1280. strip: one row ≤ 56 px in every `data-state`, `#spoof` inside.
  - `cycle`: the button and L go m→c→s→m and update `data-layout` and the label; the saved default is restored; `?layout=pilot` maps to mission.
  - `chrome`: all visible non-HUD text is 11 or 13 px; nothing outside the alarm list computes `--warn`/`--alarm`; Esc closes menu, drawer and dialog.
  - `intro`: shown on first run, closed by `#howClose`, not shown on reload.
- **tests/console3d.html** (B2): the first check becomes "3-D console shown by default". Click → 2D, click → 3D, then the existing checks run.
- **tests/inspector.html** (B2): same flow (`[data-tab=inspect]` click). The info line reads `body.dataset.rp`.
- **tests/mainflow.html** (B2): add "lanes order by finish after a Jump A race" and "`data-state` walks fly→armed→spoofing→detected".
- `tests/smoke.html` and `tests/run.sh` need no edit (`?layout=pilot` is an alias). B2 updates the ui-layout case names in `tests/README.md`.
