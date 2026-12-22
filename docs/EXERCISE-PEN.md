# Exercise Pen (teacher tool on the real Exercise Solutions page)

Status 2026-12-22: built, tested locally, delivered. Deployed copy lives in repo `whacademy-`; reference copy in `exercise-pen/`.

## How a teacher uses it
Teacher/admin panel -> Exercise tab -> "Open Exercise Solutions with pen" (opens games/exercise-solutions.html?pen=1).
Sign in there with a student-type account on the Max plan whose scope covers the subject (admin creates it). The pen does not unlock any plan.

## Tools
Hand, Select, Pen, Highlighter, Eraser, Shapes (line, arrow, dash, rect, square, triangles, rhombus, parallelogram, trapezium,
pentagon, hexagon, circle, ellipse, polygon by clicks), Text with symbols. 16 colours + 6 highlight colours + custom colour,
widths, undo/redo, "Finger: scrolls/writes". Toolbar is draggable. Select moves any stroke/text/shape, drags vertices,
and a click on ONE side recolours/thickens only that side.

## Storage (local only, no network)
IndexedDB `wha-ex-pen` / store `pages` (fallback localStorage `wha:exp:d:<key>`). Ink is anchored to the question card
(`article.ex-q` id). Stays until "Clear everything" (all pages) or "Clear this page". Flag `wha:exp:on` (set by `?pen=1`,
cleared by `?pen=0` or "Turn pen off here"); toolbar position `wha:exp:pos`, prefs `wha:exp:pref`.

## Security note
The flag is local and unlocks nothing, but a student could turn the pen on for their own screen by typing `?pen=1`.
PENDING (backend): server-verified teacher flag so the pen only starts when the server says so. See pending tasks in the project docs.

## v214 (2026-12-22)
- One whiteboard app everywhere: `npm run build`, then copy `dist/board` (without `frame-test.*`) to `games/board/` (site) and `board/` (wha-admin). The exercise pen opens it in a same-origin iframe (`board/index.html?embed=1`); the app posts `{type:'wha-board-back'}` to close.
- PDF without print view: `ex-pdf.js` redraws the page block by block through SVG foreignObject (no library) and downloads it. The same file is `assets/js/pdf-save.js` in wha-admin (fee voucher, `plain: true`).
- Pen: duplicate/copy/paste, thin quick strip, dock float/left/right/top/bottom. `?pen=` is removed from the address bar after it is read.
