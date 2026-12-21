# Third-party assets

Everything below was checked against `index.html`, `css/`, and `js/` (grep for `import`, `<script>`, `<link>`, `url(`, `fetch(`, `http`). Nothing else from outside the repo is loaded.

| Name | Version | License | Source | Where used |
|---|---|---|---|---|
| three.js (`three.module.js` + `three.core.js`, vendored, unmodified build) | r187 (`REVISION = '187'` in `js/vendor/three.core.js`) | MIT (© 2010-2026 three.js authors; text in `js/vendor/three.LICENSE`) | https://github.com/mrdoob/three.js · https://threejs.org | `js/view3d.js` line 14 (`import * as THREE from './vendor/three.module.js'`): the 3-D pilot view (chase and FPV cameras). No other file imports it. |
| IBM Plex Sans (400/500/600) and IBM Plex Mono (400/500) | Google Fonts CSS2 stylesheet, current at page load (not vendored) | SIL Open Font License 1.1 | https://github.com/IBM/plex · served by https://fonts.google.com (`fonts.googleapis.com`, `fonts.gstatic.com`) | `index.html` lines 7-9 (loaded at runtime from the Google Fonts CDN); referenced in `css/style.css` and `css/fpv.css`. Falls back to `system-ui` / `ui-monospace` if offline. |

Not used: no other JS libraries, no images, icons, audio, 3-D models, textures, or map tiles. The drone model, terrain, and all drawing are generated in code (`js/view3d.js`, `js/render.js`). The dev/test tooling (`tests/`, `dev/`, `tools/`) uses Node and headless Chrome only as tools; none of it ships in the page.

## Statements

- **No proprietary material.** The spoof models, detectors, and filters are written from first principles with generic parameters. Nothing comes from a former employer's code, data, tuned constants, or platform names.
- **All numbers are simulation results.** Every figure the app and the docs show (detection rates, delays, false-alarm rates, thresholds) comes from this simulation. None is real-world performance.
