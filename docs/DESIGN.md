# W.H. Academy Whiteboard ("WH Board")

Teacher/admin ink board for live classes (Google Meet has no annotate on a shared tab).
Built for a tablet + stylus; also works with mouse and touch.

## Rules Rehan set
- Boards are saved ONLY in the browser (IndexedDB). Nothing goes to the backend. Nothing external is loaded.
- Everything on a board can be exported to PDF. After export the teacher can delete the local copy.
- Only pages of whacademypk.com may be shown under the pen (allow-list in `safeSiteUrl`, plus the CSP `frame-src`).
- Fonts never small (>= 18px), touch targets >= 46px.
- Light: first-load JS ~14 KB gzip. jsPDF (~125 KB gzip) loads only when "Save PDF" is pressed.

## Where it runs
Built with Vite (`base: './'`) and deployed as the folder `board/` INSIDE the `wha-admin` repo, so it has the same
address as the teacher and admin panels (admin.whacademypk.com/board/). The panels show it in a same-address iframe:
- Teacher panel: tab "Whiteboard" (`board/`); the "Exercise" tab is a launcher for the native pen (see Exercise mode)
- Admin panel: "Whiteboard" (same); "Exercise" = same launcher
Host script: `assets/js/board-tab.js` in wha-admin. Left menu entries come from `assets/js/staff-shell.js` (TEACHER_NAV).

## Code map
- `src/core/types.ts` data model (Board > Page > Stroke), palette, sizes, backgrounds
- `src/core/surface.ts` one drawing page: two canvases (saved + live), pointer events, palm rejection, eraser, zoom/pan camera, text editor, point tool
- `src/core/inkxf.ts` on graph pages ink is stored in graph units ("math pixels"); this maps them to page units and back
- `src/core/plane.ts` 2D / Argand / 3D graph backgrounds: nice grid steps, numbers pinned to the page edge, axis names
- `src/core/shapes.ts` the 30+ diagram shapes (and highlight box, point dot)
- `src/core/brand.ts` W.H. Academy logo pill on screen and in the PDF
- `src/core/render.ts` backgrounds + stroke drawing (shared shapes also used by the PDF)
- `src/core/geometry.ts` perfect-freehand outline, eraser hit test
- `src/core/history.ts` undo/redo per page
- `src/core/store.ts` IndexedDB + debounced autosave
- `src/export/pdf.ts` vector PDF (jsPDF, loaded lazily)
- `src/ui/app.ts` toolbar, collapsible sidebar, side window (Notes / Blank), board list, export-and-delete
- `public/frame-test.html` run once to check that site pages can be framed

## Exercise mode (CHANGED 2026-12-22: now a native pen, no iframe)
The Exercise tab of the teacher and admin panels no longer frames the Exercise page. It shows a launcher card with a
button that opens the REAL student page `games/exercise-solutions.html?pen=1` in a new tab, where a native pen overlay
(`ex-pen.js` + `ex-pen.css`) draws on top of the page.
- The pen files are DEPLOYED in the main site repo `whacademy-` (games/assets/js/ex-pen.js, games/assets/css/pages/ex-pen.css),
  because the page's CSP only allows its own scripts. A reference copy is kept here in `exercise-pen/`. Edit here, then copy to the site repo.
- Details, storage keys and tests: `docs/EXERCISE-PEN.md`.
- The board app's own `?mode=exercise` code is not used by the panels any more; it is left as is.
