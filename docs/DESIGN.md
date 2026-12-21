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
- Teacher panel: tabs "Exercise" (`board/?mode=exercise`) and "Whiteboard" (`board/`)
- Admin panel: "Exercise" and "Whiteboard"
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

## Exercise mode
The real Exercise Solutions page is framed; a transparent ink layer sits on top.
"Scroll mode" lets the page scroll/click; "Pen mode" locks the page and draws.
Ink belongs to a SCREEN (page of the board), not to the page content: use "New screen" after scrolling.
The PDF of a screen has the ink and a caption with the site address (pixels of a framed page cannot be copied).

## Phase 2 (2026-12-21)
- Graph pages zoom like GeoGebra: the wheel / pinch / +- change the SCALE of the axes (grid and numbers are redrawn, ink keeps its coordinates), Move pans the origin, "Reset" returns to the start view. Scale 2..8000 px per unit.
- "Fit to screen" makes the page exactly the shape of the work area (no empty margins); new boards/pages start that way. Landscape/Portrait still available.
- Tools: Pen, Marker (yellow/green/pink/orange/blue/red presets, translucent), Eraser, Shapes, Text (symbols θ π √ ° ...), Point (A, B, C... with (x, y) or a+bi and grid snap), Move. 60+ colours and a free colour picker.
- Points are two strokes sharing `point` id (dot + label): erased together, one undo step.
- Graph pages: changing background with ink on it rebases the ink (kept in place) and clears undo history.
- PDF: ink transformed with the same map, text drawn as sharp images (so Greek letters work).
- Security: board only frames whacademypk.com, never reads tokens/sessionStorage, no network calls, no innerHTML, referrer off.

## Next (Rehan's order: grow gradually)
1. Per-question memory: site page posts its hash/scroll to the board (small bridge script in games/).
2. Page picker for other site pages (notes, dashboard tabs), notes bridge for the 116 notes pages.
3. Ruler, protractor, compass, shapes, text, laser pointer. Snapshot/recording of the shared tab.
