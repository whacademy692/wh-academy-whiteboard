/**
 * ex-pen.js - W.H. Academy
 * Teacher pen for the Exercise Solutions page (exercise-solutions.html).
 * Turned on only in the browser of a teacher (opened from the teacher panel with ?pen=1). Students never see it.
 *
 * What it does: a pen icon opens a floating toolbar that can be dragged anywhere. Tools: Hand (scroll / use the page),
 * Select (move, recolour, change thickness, change text size), Pen, Highlighter, Eraser, Shapes, Text.
 * Shapes are made of sides: every side can get its own colour and thickness.
 * Everything written stays in THIS browser (IndexedDB) after the tab is closed, until the teacher clears it.
 * No network calls, no cookies, no tokens, no innerHTML from data (only fixed icon strings).
 *
 * Ink is attached to the question card it was drawn on, so opening / closing a solution does not shift it.
 */
(function () {
  'use strict';

  var KEY_ON = 'wha:exp:on', KEY_POS = 'wha:exp:pos', KEY_PREF = 'wha:exp:pref';
  var DB_NAME = 'wha-ex-pen', FALLBACK = 'wha:exp:d:';
  var FONT = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';
  var COLORS = ['#111827', '#dc2626', '#ea580c', '#d97706', '#16a34a', '#0d9488', '#0891b2', '#2563eb', '#4f46e5', '#7c3aed', '#c026d3', '#db2777', '#ffffff', '#64748b', '#92400e', '#065f46'];
  var HLC = ['#facc15', '#86efac', '#f9a8d4', '#7dd3fc', '#fdba74', '#c4b5fd'];
  var WIDTHS = [1.5, 3, 5, 8, 12];
  var HWIDTHS = [12, 18, 26, 38];
  var FSIZES = [18, 24, 32, 44, 60];
  var SYMS = ['θ', 'π', 'α', 'β', '∠', '√', '°', '²', '³', '±', '×', '÷', '≤', '≥', '≠', '∞', '∴', '→', '⇒', 'Δ', '∈', '∪', '∩'];

  /* ---------------------------------------------------------------- switch on (teacher only) */
  function enabled() {
    try {
      var q = new URLSearchParams(location.search);
      if (q.get('pen') === '1') localStorage.setItem(KEY_ON, '1');
      if (q.get('pen') === '0') localStorage.removeItem(KEY_ON);
      return localStorage.getItem(KEY_ON) === '1';
    } catch (e) { return false; }
  }

  /* ---------------------------------------------------------------- tiny helpers */
  function h(tag, attrs, kids) {
    var n = document.createElement(tag), k;
    attrs = attrs || {};
    for (k in attrs) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function svg(inner, extra) {
    var s = h('span', { class: 'exp__ico', 'aria-hidden': 'true' });
    s.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' + (extra || '') + '>' + inner + '</svg>'; // fixed strings only
    return s;
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  var ICON = {
    hand: '<path d="M7 11V6a1.5 1.5 0 013 0v4M10 10V4.5a1.5 1.5 0 013 0V10M13 10V5.5a1.5 1.5 0 013 0V11M16 11V8a1.5 1.5 0 013 0v6c0 4-3 7-7 7h-1c-3 0-4.5-1.5-6-4l-2-3.5a1.5 1.5 0 012.5-1.5L7 14"/>',
    select: '<path d="M5 3l14 9-6.5 1.5L9 20z"/>',
    pen: '<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/>',
    hl: '<path d="M9 3l6 6-7 9H5v-3z"/><path d="M4 21h16" stroke-width="3"/>',
    eraser: '<path d="M4 15l9-9 7 7-6 6H8z"/><path d="M9 20h11"/>',
    shapes: '<rect x="3" y="11" width="9" height="9"/><circle cx="16" cy="8" r="5"/>',
    undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 010 12" transform="translate(0 -6)"/>',
    redo: '<path d="M15 7l5 5-5 5"/><path d="M20 12H10a6 6 0 000 12" transform="translate(0 -6)"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M3 3l18 18M10 6.2A9 9 0 0112 5c6 0 10 7 10 7a17 17 0 01-3 3.7M6.5 7A17 17 0 002 12s4 7 10 7a9 9 0 004-.9"/>',
    min: '<path d="M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    grip: '<circle cx="8" cy="6" r="1.3"/><circle cx="16" cy="6" r="1.3"/><circle cx="8" cy="12" r="1.3"/><circle cx="16" cy="12" r="1.3"/><circle cx="8" cy="18" r="1.3"/><circle cx="16" cy="18" r="1.3"/>',
    dup: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>'
  };
  var SHAPES = [
    ['line', 'Line', '<path d="M4 20L20 4"/>'],
    ['arrow', 'Arrow', '<path d="M4 20L19 5M11 5h8v8"/>'],
    ['dash', 'Dashed line', '<path d="M4 20L20 4" stroke-dasharray="3 3"/>'],
    ['rect', 'Rectangle', '<rect x="3" y="6" width="18" height="12"/>'],
    ['square', 'Square', '<rect x="5" y="5" width="14" height="14"/>'],
    ['tri', 'Triangle', '<path d="M12 4l9 16H3z"/>'],
    ['rtri', 'Right triangle', '<path d="M5 4v16h16z"/>'],
    ['rhomb', 'Rhombus', '<path d="M12 3l9 9-9 9-9-9z"/>'],
    ['para', 'Parallelogram', '<path d="M8 5h13l-5 14H3z"/>'],
    ['trap', 'Trapezium', '<path d="M8 5h8l5 14H3z"/>'],
    ['pent', 'Pentagon', '<path d="M12 3l9 7-3.5 11h-11L3 10z"/>'],
    ['hex', 'Hexagon', '<path d="M7 4h10l5 8-5 8H7l-5-8z"/>'],
    ['circle', 'Circle', '<circle cx="12" cy="12" r="9"/>'],
    ['ell', 'Ellipse', '<ellipse cx="12" cy="12" rx="10" ry="6"/>'],
    ['poly', 'Polygon: click each corner, double-click to finish', '<path d="M4 18l3-12 10-2 3 10-9 6z" stroke-dasharray="2 2"/>']
  ];

  /* ---------------------------------------------------------------- state */
  var S = { tool: 'hand', shape: 'rect', color: '#dc2626', w: 3, hlColor: '#facc15', hlW: 18, fs: 24, scope: 'side', open: false, hidden: false, finger: false };
  var objs = [], sel = [], selEdge = -1;
  var undoSt = [], redoSt = [], lastSnap = '[]';
  var pageKey = '', ready = false, loadTok = 0;
  var root, cv, ctx, bar, fab, optsBox, confirmBox, nameEl, taEl = null;
  var dpr = 1, fr = {}, rafId = 0, saveT = 0;
  var gest = null;            // the gesture in progress
  var polyDraft = null;       // polygon being built by clicks
  var hover = null;

  function loadPrefs() {
    try {
      var p = JSON.parse(localStorage.getItem(KEY_PREF) || '{}');
      ['color', 'w', 'hlColor', 'hlW', 'fs', 'shape', 'scope', 'open'].forEach(function (k) { if (p[k] != null) S[k] = p[k]; });
    } catch (e) { /* ignore */ }
  }
  function savePrefs() {
    try { localStorage.setItem(KEY_PREF, JSON.stringify({ color: S.color, w: S.w, hlColor: S.hlColor, hlW: S.hlW, fs: S.fs, shape: S.shape, scope: S.scope, open: S.open })); } catch (e) { /* ignore */ }
  }

  /* ---------------------------------------------------------------- storage (IndexedDB, local only) */
  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      try {
        var r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('pages', { keyPath: 'key' }); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      } catch (e) { rej(e); }
    });
    return dbp;
  }
  function idb(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction('pages', mode), out = fn(t.objectStore('pages'));
        t.oncomplete = function () { res(out && 'result' in out ? out.result : undefined); };
        t.onerror = function () { rej(t.error); };
        t.onabort = function () { rej(t.error); };
      });
    });
  }
  function dbGet(key) {
    return idb('readonly', function (s) { return s.get(key); }).then(function (r) { return r ? r.objs : []; }, function () {
      try { return JSON.parse(localStorage.getItem(FALLBACK + key) || '[]'); } catch (e) { return []; }
    });
  }
  function dbPut(key, list) {
    return idb('readwrite', function (s) { return list.length ? s.put({ key: key, objs: list, t: Date.now() }) : s.delete(key); }).catch(function () {
      try { if (list.length) localStorage.setItem(FALLBACK + key, JSON.stringify(list)); else localStorage.removeItem(FALLBACK + key); } catch (e) { /* ignore */ }
    });
  }
  function dbClearAll() {
    try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf(FALLBACK) === 0) localStorage.removeItem(k); }); } catch (e) { /* ignore */ }
    return idb('readwrite', function (s) { return s.clear(); }).catch(function () { /* ignore */ });
  }
  function saveSoon() { clearTimeout(saveT); var k = pageKey, l = objs; saveT = setTimeout(function () { if (k === pageKey) dbPut(k, l); }, 350); }
  function flush() { clearTimeout(saveT); if (ready) dbPut(pageKey, objs); }

  function routeKey() { return (location.pathname.split('/').pop() || 'index') + (location.hash || ''); }
  function openPage(key) {
    flush();
    pageKey = key; ready = false; objs = []; sel = []; selEdge = -1; undoSt = []; redoSt = []; lastSnap = '[]';
    var tok = ++loadTok;
    dbGet(key).then(function (list) {
      if (tok !== loadTok) return;
      objs = Array.isArray(list) ? list : []; lastSnap = JSON.stringify(objs); ready = true; invalidate(); refreshBar();
    });
    invalidate(); refreshBar();
  }

  /* ---------------------------------------------------------------- history */
  function commit() {
    var now = JSON.stringify(objs);
    if (now === lastSnap) return;
    undoSt.push(lastSnap); if (undoSt.length > 80) undoSt.shift();
    redoSt = []; lastSnap = now; saveSoon(); refreshBar();
  }
  function restore(str) { objs = JSON.parse(str); lastSnap = str; sel = []; selEdge = -1; saveSoon(); invalidate(); refreshBar(); }
  function undo() { if (!undoSt.length) return; redoSt.push(lastSnap); restore(undoSt.pop()); }
  function redo() { if (!redoSt.length) return; undoSt.push(lastSnap); restore(redoSt.pop()); }

  /* ---------------------------------------------------------------- geometry: ink is stored relative to its question card */
  function mainEl() { return document.getElementById('main-content') || document.body; }
  function rawGeom(a) {
    var g = fr[a];
    if (g !== undefined) return g;
    var el = a ? document.getElementById(a) : mainEl();
    g = null;
    if (el) { var r = el.getBoundingClientRect(); if (r.width > 0) g = { ox: r.left, oy: r.top, w: r.width }; }
    fr[a] = g;
    return g;
  }
  function geom(o) { var g = rawGeom(o.a || ''); return g ? { ox: g.ox, oy: g.oy, s: g.w / (o.w0 || g.w) } : null; }
  function anchorAt(cx, cy) {
    var els = document.elementsFromPoint(cx, cy);
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      if (root.contains(e)) continue;
      var c = e.closest ? e.closest('article.ex-q') : null;
      if (c && c.id) return c.id;
    }
    return '';
  }
  function toScreen(o, g) {
    var s = g.s, r = Object.assign({}, o);
    if (o.pts) r.pts = o.pts.map(function (p) { return [g.ox + p[0] * s, g.oy + p[1] * s]; });
    if (o.k === 'ell') { r.cx = g.ox + o.cx * s; r.cy = g.oy + o.cy * s; r.rx = o.rx * s; r.ry = o.ry * s; }
    if (o.k === 'txt') { r.x = g.ox + o.x * s; r.y = g.oy + o.y * s; r.fs = o.fs * s; }
    if (o.k === 'pen' || o.k === 'ell') r.w = o.w * s;
    if (o.k === 'poly') r.ed = o.ed.map(function (e) { return { c: e.c, w: e.w * s }; });
    return r;
  }
  /** screen-space object -> stored object attached to anchor a */
  function fromScreen(so, a) {
    var ga = rawGeom(a);
    if (!ga) { fr = {}; ga = rawGeom(a); }
    var o = Object.assign({}, so);
    o.a = a; o.w0 = ga.w;
    if (so.pts) o.pts = so.pts.map(function (p) { return [p[0] - ga.ox, p[1] - ga.oy]; });
    if (so.k === 'ell') { o.cx = so.cx - ga.ox; o.cy = so.cy - ga.oy; }
    if (so.k === 'txt') { o.x = so.x - ga.ox; o.y = so.y - ga.oy; }
    return o;
  }
  function screenObjs() {
    fr = {};
    var out = [];
    objs.forEach(function (o) { var g = geom(o); if (g) out.push({ o: o, s: toScreen(o, g), g: g }); });
    return out;
  }

  /* ---------------------------------------------------------------- shapes from a drag */
  function polyFromBox(kind, x0, y0, x1, y1) {
    var dx = x1 - x0, dy = y1 - y0, x, y, w, hh;
    if (kind === 'square' || kind === 'circle') {
      var side = Math.max(Math.abs(dx), Math.abs(dy));
      x = dx >= 0 ? x0 : x0 - side; y = dy >= 0 ? y0 : y0 - side; w = side; hh = side;
    } else { x = Math.min(x0, x1); y = Math.min(y0, y1); w = Math.abs(dx); hh = Math.abs(dy); }
    var P;
    if (kind === 'rect' || kind === 'square') P = [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]];
    else if (kind === 'tri') P = [[x + w / 2, y], [x + w, y + hh], [x, y + hh]];
    else if (kind === 'rtri') P = [[x, y], [x, y + hh], [x + w, y + hh]];
    else if (kind === 'rhomb') P = [[x + w / 2, y], [x + w, y + hh / 2], [x + w / 2, y + hh], [x, y + hh / 2]];
    else if (kind === 'para') P = [[x + w * 0.25, y], [x + w, y], [x + w * 0.75, y + hh], [x, y + hh]];
    else if (kind === 'trap') P = [[x + w * 0.2, y], [x + w * 0.8, y], [x + w, y + hh], [x, y + hh]];
    else if (kind === 'pent' || kind === 'hex') {
      var n = kind === 'pent' ? 5 : 6, st = kind === 'pent' ? -90 : 0; P = [];
      for (var i = 0; i < n; i++) { var an = (st + i * 360 / n) * Math.PI / 180; P.push([x + w / 2 + Math.cos(an) * w / 2, y + hh / 2 + Math.sin(an) * hh / 2]); }
    }
    return { P: P, box: [x, y, w, hh] };
  }
  function makeShape(kind, x0, y0, x1, y1, shift) {
    var a = anchorAt(x0, y0), c = S.color, w = S.w, so;
    if (kind === 'line' || kind === 'arrow' || kind === 'dash') {
      if (shift) { var ang = Math.round(Math.atan2(y1 - y0, x1 - x0) / (Math.PI / 12)) * (Math.PI / 12), d = dist(x0, y0, x1, y1); x1 = x0 + Math.cos(ang) * d; y1 = y0 + Math.sin(ang) * d; }
      so = { k: 'poly', pts: [[x0, y0], [x1, y1]], closed: 0, ed: [{ c: c, w: w }], dash: kind === 'dash' ? 1 : 0, arrow: kind === 'arrow' ? 1 : 0 };
    } else if (kind === 'circle' || kind === 'ell') {
      var b = polyFromBox(kind, x0, y0, x1, y1).box;
      so = { k: 'ell', cx: b[0] + b[2] / 2, cy: b[1] + b[3] / 2, rx: b[2] / 2, ry: b[3] / 2, c: c, w: w, dash: 0 };
    } else {
      var P = polyFromBox(kind, x0, y0, x1, y1).P;
      so = { k: 'poly', pts: P, closed: 1, ed: P.map(function () { return { c: c, w: w }; }), dash: 0, arrow: 0 };
    }
    return fromScreen(so, a);
  }

  /* ---------------------------------------------------------------- drawing */
  function pathPen(c, pts) {
    c.beginPath();
    if (pts.length === 1) { c.arc(pts[0][0], pts[0][1], 0.1, 0, 7); return; }
    c.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length - 1; i++) { var mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2; c.quadraticCurveTo(pts[i][0], pts[i][1], mx, my); }
    c.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
  }
  function lines(str) { return String(str || '').split('\n'); }
  function textBox(so) {
    ctx.font = '600 ' + so.fs + 'px ' + FONT;
    var L = lines(so.s), mw = 0;
    L.forEach(function (t) { mw = Math.max(mw, ctx.measureText(t).width); });
    return { x: so.x, y: so.y, w: Math.max(mw, so.fs * 0.6), h: L.length * so.fs * 1.25, L: L };
  }
  function drawObj(c, so, hlPass) {
    if (so.k === 'pen') {
      if (!!so.hl !== hlPass) return;
      c.save();
      c.lineJoin = 'round'; c.lineCap = so.hl ? 'butt' : 'round';
      c.strokeStyle = so.c; c.lineWidth = Math.max(0.6, so.w); c.globalAlpha = so.hl ? 0.38 : 1;
      pathPen(c, so.pts); c.stroke();
      c.restore();
      return;
    }
    if (hlPass) return;
    if (so.k === 'poly') {
      c.save(); c.lineJoin = 'round'; c.lineCap = 'round';
      if (so.dash) c.setLineDash([so.ed[0].w * 3, so.ed[0].w * 2.5]);
      var n = so.pts.length, ne = so.closed ? n : n - 1;
      for (var i = 0; i < ne; i++) {
        var A = so.pts[i], B = so.pts[(i + 1) % n], e = so.ed[i] || so.ed[0];
        c.beginPath(); c.moveTo(A[0], A[1]); c.lineTo(B[0], B[1]); c.strokeStyle = e.c; c.lineWidth = Math.max(0.6, e.w); c.stroke();
      }
      if (so.arrow && n >= 2) {
        var P = so.pts[n - 2], Q = so.pts[n - 1], ang = Math.atan2(Q[1] - P[1], Q[0] - P[0]), L = 10 + so.ed[0].w * 3;
        c.setLineDash([]); c.strokeStyle = so.ed[0].c; c.lineWidth = Math.max(0.6, so.ed[0].w);
        c.beginPath(); c.moveTo(Q[0] - L * Math.cos(ang - 0.45), Q[1] - L * Math.sin(ang - 0.45)); c.lineTo(Q[0], Q[1]); c.lineTo(Q[0] - L * Math.cos(ang + 0.45), Q[1] - L * Math.sin(ang + 0.45)); c.stroke();
      }
      c.restore(); return;
    }
    if (so.k === 'ell') {
      c.save(); c.strokeStyle = so.c; c.lineWidth = Math.max(0.6, so.w); if (so.dash) c.setLineDash([so.w * 3, so.w * 2.5]);
      c.beginPath(); c.ellipse(so.cx, so.cy, Math.max(0.5, so.rx), Math.max(0.5, so.ry), 0, 0, Math.PI * 2); c.stroke(); c.restore(); return;
    }
    if (so.k === 'txt') {
      if (so._edit) return;
      var tb = textBox(so);
      c.save(); c.fillStyle = so.c; c.textBaseline = 'top'; c.font = '600 ' + so.fs + 'px ' + FONT;
      tb.L.forEach(function (t, i) { c.fillText(t, so.x, so.y + i * so.fs * 1.25); });
      c.restore();
    }
  }
  function bbox(so) {
    var x0, y0, x1, y1, p;
    if (so.k === 'pen' || so.k === 'poly') {
      x0 = y0 = 1e9; x1 = y1 = -1e9;
      so.pts.forEach(function (q) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); });
      p = so.k === 'pen' ? so.w / 2 : Math.max.apply(null, so.ed.map(function (e) { return e.w; })) / 2;
      return [x0 - p, y0 - p, x1 + p, y1 + p];
    }
    if (so.k === 'ell') return [so.cx - so.rx - so.w / 2, so.cy - so.ry - so.w / 2, so.cx + so.rx + so.w / 2, so.cy + so.ry + so.w / 2];
    var tb = textBox(so);
    return [tb.x, tb.y, tb.x + tb.w, tb.y + tb.h];
  }

  function invalidate() { if (!rafId) rafId = requestAnimationFrame(draw); }
  function sizeCanvas() {
    var w = window.innerWidth, hh = window.innerHeight, d = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(hh * d) || dpr !== d) {
      dpr = d; cv.width = Math.round(w * d); cv.height = Math.round(hh * d);
    }
    cv.style.width = w + 'px'; cv.style.height = hh + 'px';
  }
  function draw() {
    rafId = 0; fr = {};
    sizeCanvas();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cv.width / dpr, cv.height / dpr);
    if (S.hidden) return;
    var list = screenObjs();
    list.forEach(function (it) { drawObj(ctx, it.s, true); });
    list.forEach(function (it) { drawObj(ctx, it.s, false); });
    /* the one being made right now */
    if (gest && gest.live) { drawObj(ctx, gest.live, true); drawObj(ctx, gest.live, false); }
    if (polyDraft) drawPolyDraft();
    /* selection */
    if (sel.length) drawSelection(list);
    if (gest && gest.marquee) {
      var m = gest.marquee; ctx.save(); ctx.strokeStyle = '#2563eb'; ctx.fillStyle = 'rgba(37,99,235,.10)'; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.5;
      ctx.fillRect(m[0], m[1], m[2] - m[0], m[3] - m[1]); ctx.strokeRect(m[0], m[1], m[2] - m[0], m[3] - m[1]); ctx.restore();
    }
    if (S.tool === 'eraser' && hover) { ctx.save(); ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(hover[0], hover[1], 10, 0, 7); ctx.stroke(); ctx.restore(); }
  }
  function drawPolyDraft() {
    var pts = polyDraft.pts.concat(polyDraft.cur ? [polyDraft.cur] : []);
    ctx.save(); ctx.strokeStyle = S.color; ctx.lineWidth = S.w; ctx.lineJoin = 'round'; ctx.setLineDash([8, 5]);
    ctx.beginPath(); pts.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = '#2563eb';
    polyDraft.pts.forEach(function (p) { ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, 7); ctx.fill(); });
    ctx.restore();
  }
  function drawSelection(list) {
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, one = null;
    list.forEach(function (it) {
      if (sel.indexOf(it.o) < 0) return;
      var b = bbox(it.s); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
      if (sel.length === 1) one = it;
    });
    if (x0 > x1) return;
    ctx.save();
    if (one && one.s.k === 'poly' && selEdge >= 0) {
      var n = one.s.pts.length, A = one.s.pts[selEdge], B = one.s.pts[(selEdge + 1) % n];
      ctx.strokeStyle = 'rgba(37,99,235,.35)'; ctx.lineWidth = (one.s.ed[selEdge] ? one.s.ed[selEdge].w : 3) + 10; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke();
    }
    ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
    ctx.strokeRect(x0 - 5, y0 - 5, x1 - x0 + 10, y1 - y0 + 10);
    ctx.setLineDash([]);
    if (one && one.s.k === 'poly') {
      one.s.pts.forEach(function (p) { ctx.beginPath(); ctx.arc(p[0], p[1], 7, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 2.5; ctx.stroke(); });
    }
    ctx.restore();
  }

  /* ---------------------------------------------------------------- hit testing (screen space) */
  function segDist(px, py, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    if (!l2) return dist(px, py, a[0], a[1]);
    var t = clamp(((px - a[0]) * dx + (py - a[1]) * dy) / l2, 0, 1);
    return dist(px, py, a[0] + t * dx, a[1] + t * dy);
  }
  /** returns {edge} when (x,y) touches the object, else null */
  function hitObj(so, x, y, tol) {
    var i, d;
    if (so.k === 'pen') {
      for (i = 0; i < so.pts.length - 1; i++) if (segDist(x, y, so.pts[i], so.pts[i + 1]) <= tol + so.w / 2) return { edge: -1 };
      if (so.pts.length === 1 && dist(x, y, so.pts[0][0], so.pts[0][1]) <= tol + so.w / 2) return { edge: -1 };
      return null;
    }
    if (so.k === 'poly') {
      var n = so.pts.length, ne = so.closed ? n : n - 1, best = null, bd = 1e9;
      for (i = 0; i < ne; i++) { d = segDist(x, y, so.pts[i], so.pts[(i + 1) % n]); var e = so.ed[i] || so.ed[0]; if (d <= tol + e.w / 2 && d < bd) { bd = d; best = i; } }
      return best == null ? null : { edge: best };
    }
    if (so.k === 'ell') {
      var nx = (x - so.cx) / Math.max(1, so.rx), ny = (y - so.cy) / Math.max(1, so.ry);
      d = Math.abs(Math.hypot(nx, ny) - 1) * Math.min(Math.max(so.rx, 1), Math.max(so.ry, 1));
      return d <= tol + so.w / 2 ? { edge: -1 } : null;
    }
    var b = bbox(so);
    return (x >= b[0] - 4 && x <= b[2] + 4 && y >= b[1] - 4 && y <= b[3] + 4) ? { edge: -1 } : null;
  }
  function pick(x, y, touch) {
    var tol = touch ? 16 : 9, list = screenObjs();
    for (var i = list.length - 1; i >= 0; i--) {
      var hh = hitObj(list[i].s, x, y, tol);
      if (hh) return { it: list[i], edge: hh.edge };
    }
    return null;
  }
  function vertexAt(x, y) {
    if (sel.length !== 1 || sel[0].k !== 'poly') return -1;
    var g = geom(sel[0]); if (!g) return -1;
    var s = toScreen(sel[0], g);
    for (var i = 0; i < s.pts.length; i++) if (dist(x, y, s.pts[i][0], s.pts[i][1]) <= 12) return i;
    return -1;
  }

  /* ---------------------------------------------------------------- selection edits */
  function describeSel() {
    if (!sel.length) return '';
    if (sel.length > 1) return sel.length + ' items selected';
    var o = sel[0];
    if (o.k === 'pen') return o.hl ? 'Highlight' : 'Pen stroke';
    if (o.k === 'txt') return 'Text';
    if (o.k === 'ell') return 'Ellipse';
    var n = o.pts.length, names = { 2: 'Line', 3: 'Triangle', 4: 'Four-sided shape', 5: 'Pentagon', 6: 'Hexagon' };
    var nm = o.closed ? (names[n] || n + '-sided shape') : (o.arrow ? 'Arrow' : (n === 2 ? 'Line' : 'Open shape'));
    if (o.closed && selEdge >= 0) return nm + ' · side ' + (selEdge + 1) + ' of ' + n;
    return nm;
  }
  function selColor() {
    if (!sel.length) return S.color;
    var o = sel[0];
    if (o.k === 'poly') return (selEdge >= 0 && sel.length === 1 && S.scope === 'side' ? o.ed[selEdge] : o.ed[0]).c;
    return o.c;
  }
  function selWidth() {
    if (!sel.length) return S.w;
    var o = sel[0];
    if (o.k === 'poly') return (selEdge >= 0 && sel.length === 1 && S.scope === 'side' ? o.ed[selEdge] : o.ed[0]).w;
    return o.k === 'txt' ? o.fs : o.w;
  }
  function applyColor(c) {
    sel.forEach(function (o) {
      if (o.k === 'poly') {
        if (selEdge >= 0 && sel.length === 1 && S.scope === 'side') o.ed[selEdge].c = c; else o.ed.forEach(function (e) { e.c = c; });
      } else o.c = c;
    });
  }
  function applyWidth(w) {
    sel.forEach(function (o) {
      if (o.k === 'poly') {
        if (selEdge >= 0 && sel.length === 1 && S.scope === 'side') o.ed[selEdge].w = w; else o.ed.forEach(function (e) { e.w = w; });
      } else if (o.k === 'pen' || o.k === 'ell') o.w = w;
    });
  }
  function applyFont(fs) { sel.forEach(function (o) { if (o.k === 'txt') o.fs = clamp(fs, 10, 120); }); }
  function removeSel() { objs = objs.filter(function (o) { return sel.indexOf(o) < 0; }); sel = []; selEdge = -1; commit(); invalidate(); refreshBar(); }
  function duplicateSel() {
    var copies = sel.map(function (o) { var c = clone(o); (c.pts || []).forEach(function (p) { p[0] += 24; p[1] += 24; }); if (c.k === 'ell') { c.cx += 24; c.cy += 24; } if (c.k === 'txt') { c.x += 24; c.y += 24; } return c; });
    objs = objs.concat(copies); sel = copies; selEdge = -1; commit(); invalidate(); refreshBar();
  }

  /* ---------------------------------------------------------------- pointer handling */
  function pt(e) { return [e.clientX, e.clientY]; }
  function isTouch(e) { return e.pointerType === 'touch'; }
  function onDown(e) {
    if (!ready || S.hidden) return;
    if (e.button != null && e.button > 0 && e.pointerType === 'mouse') return;
    if (isTouch(e) && !S.finger) { gest = { scroll: true, y: e.clientY, id: e.pointerId }; try { cv.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } e.preventDefault(); return; }
    fr = {};
    var p = pt(e), t = S.tool;
    if (taEl) endText(true);
    try { cv.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
    e.preventDefault();
    if (t === 'pen' || t === 'hl') {
      var a = anchorAt(p[0], p[1]);
      gest = { kind: 'ink', id: e.pointerId, a: a, hl: t === 'hl', pts: [p], live: null };
      gest.live = { k: 'pen', hl: t === 'hl' ? 1 : 0, c: t === 'hl' ? S.hlColor : S.color, w: t === 'hl' ? S.hlW : S.w, pts: gest.pts };
    } else if (t === 'eraser') {
      gest = { kind: 'erase', id: e.pointerId }; eraseAt(p[0], p[1], isTouch(e));
    } else if (t === 'shape') {
      if (S.shape === 'poly') { polyClick(p, e); return; }
      gest = { kind: 'shape', id: e.pointerId, p0: p, live: null };
    } else if (t === 'text') {
      var hit = pick(p[0], p[1], isTouch(e));
      if (hit && hit.it.o.k === 'txt') startText(hit.it.s.x, hit.it.s.y, hit.it.o); else startText(p[0], p[1], null);
      gest = null;
    } else if (t === 'select') {
      selectDown(e, p);
    }
    invalidate();
  }
  function onMove(e) {
    var p = pt(e);
    hover = p;
    if (!gest) { if (S.tool === 'eraser' || polyDraft) { if (polyDraft) polyDraft.cur = p; invalidate(); } return; }
    if (gest.id != null && e.pointerId !== gest.id) return;
    if (gest.scroll) { window.scrollBy(0, gest.y - e.clientY); gest.y = e.clientY; return; }
    fr = {};
    if (gest.kind === 'ink') {
      var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      (evs.length ? evs : [e]).forEach(function (ev) { var q = pt(ev), l = gest.pts[gest.pts.length - 1]; if (dist(q[0], q[1], l[0], l[1]) >= 1.2) gest.pts.push(q); });
    } else if (gest.kind === 'erase') { eraseAt(p[0], p[1], isTouch(e)); }
    else if (gest.kind === 'shape') {
      var saved = S.w; gest.live = toScreenAnchored(makeShape(S.shape, gest.p0[0], gest.p0[1], p[0], p[1], e.shiftKey)); S.w = saved;
    } else if (gest.kind === 'move') {
      var dx = p[0] - gest.start[0], dy = p[1] - gest.start[1];
      if (!gest.moved && Math.hypot(dx, dy) < 3) return;
      gest.moved = true;
      gest.orig.forEach(function (it) {
        var g = geom(it.o); if (!g) return; var o = it.o, c = it.c, ddx = dx / g.s, ddy = dy / g.s;
        if (c.pts) o.pts = c.pts.map(function (q) { return [q[0] + ddx, q[1] + ddy]; });
        if (o.k === 'ell') { o.cx = c.cx + ddx; o.cy = c.cy + ddy; }
        if (o.k === 'txt') { o.x = c.x + ddx; o.y = c.y + ddy; }
      });
    } else if (gest.kind === 'vertex') {
      var o2 = gest.o, g2 = geom(o2); if (g2) o2.pts[gest.i] = [(p[0] - g2.ox) / g2.s, (p[1] - g2.oy) / g2.s];
    } else if (gest.kind === 'marquee') {
      gest.marquee = [Math.min(gest.start[0], p[0]), Math.min(gest.start[1], p[1]), Math.max(gest.start[0], p[0]), Math.max(gest.start[1], p[1])];
    }
    invalidate();
  }
  function onUp(e) {
    if (!gest) return;
    if (gest.id != null && e.pointerId !== gest.id) return;
    var g = gest; gest = null; fr = {};
    if (g.scroll) return;
    if (g.kind === 'ink') {
      var so = { k: 'pen', hl: g.hl ? 1 : 0, c: g.live.c, w: g.live.w, pts: g.pts };
      objs.push(fromScreen(so, g.a)); commit();
    } else if (g.kind === 'shape' && g.live) {
      var d = dist(g.p0[0], g.p0[1], pt(e)[0], pt(e)[1]);
      if (d > 6) { var o = makeShape(S.shape, g.p0[0], g.p0[1], pt(e)[0], pt(e)[1], e.shiftKey); objs.push(o); sel = [o]; selEdge = -1; commit(); }
    } else if (g.kind === 'move' && g.moved) {
      g.orig.forEach(function (it) { reanchor(it.o); });
      commit();
    } else if (g.kind === 'move' && !g.moved && g.edgeClick != null) {
      selEdge = g.edgeClick; refreshBar();
    } else if (g.kind === 'vertex') { commit(); }
    else if (g.kind === 'marquee') {
      var m = g.marquee || [g.start[0], g.start[1], g.start[0], g.start[1]], picked = [];
      if (g.marquee) { screenObjs().forEach(function (it) { var b = bbox(it.s); if (b[2] >= m[0] && b[0] <= m[2] && b[3] >= m[1] && b[1] <= m[3]) picked.push(it.o); }); }
      sel = g.add ? sel.concat(picked.filter(function (o) { return sel.indexOf(o) < 0; })) : picked; selEdge = -1; refreshBar();
    } else if (g.kind === 'erase') { commit(); }
    invalidate();
  }
  function toScreenAnchored(o) { var g = geom(o); return g ? toScreen(o, g) : null; }
  function reanchor(o) {
    var g = geom(o); if (!g) return;
    var so = toScreen(o, g), b = bbox(so), a = anchorAt((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
    if (a === (o.a || '')) return;
    var no = fromScreen(so, a), k;
    for (k in o) if (!(k in no)) delete o[k];
    Object.assign(o, no);
  }
  function eraseAt(x, y, touch) {
    var hit = pick(x, y, touch);
    if (hit) { objs = objs.filter(function (o) { return o !== hit.it.o; }); sel = sel.filter(function (o) { return o !== hit.it.o; }); }
  }
  function selectDown(e, p) {
    var vi = vertexAt(p[0], p[1]);
    if (vi >= 0) { gest = { kind: 'vertex', id: e.pointerId, o: sel[0], i: vi }; return; }
    var hit = pick(p[0], p[1], isTouch(e));
    if (hit) {
      var o = hit.it.o;
      if (e.shiftKey) { var ix = sel.indexOf(o); if (ix >= 0) sel.splice(ix, 1); else sel.push(o); }
      else if (sel.indexOf(o) < 0) sel = [o];
      selEdge = (sel.length === 1 && o.k === 'poly') ? hit.edge : -1;
      gest = { kind: 'move', id: e.pointerId, start: p, moved: false, edgeClick: selEdge >= 0 ? selEdge : null, orig: [] };
      sel.forEach(function (so) { gest.orig.push({ o: so, c: clone(so) }); });
      refreshBar();
    } else {
      if (!e.shiftKey) { sel = []; selEdge = -1; }
      gest = { kind: 'marquee', id: e.pointerId, start: p, marquee: null, add: e.shiftKey };
      refreshBar();
    }
  }
  function polyClick(p, e) {
    var now = Date.now();
    if (!polyDraft) polyDraft = { pts: [], a: anchorAt(p[0], p[1]), cur: p, t: 0 };
    var d = polyDraft, last = d.pts[d.pts.length - 1];
    if (last && dist(last[0], last[1], p[0], p[1]) < 8) { if (d.pts.length >= 2) finishPoly(true); return; }
    if (d.pts.length >= 3 && dist(d.pts[0][0], d.pts[0][1], p[0], p[1]) < 12) { finishPoly(true); return; }
    d.pts.push(p); d.t = now; invalidate();
  }
  function finishPoly(closed) {
    var d = polyDraft; polyDraft = null;
    if (!d || d.pts.length < 2) { invalidate(); return; }
    var pts = d.pts.slice();
    var so = { k: 'poly', pts: pts, closed: closed && pts.length >= 3 ? 1 : 0, ed: pts.map(function () { return { c: S.color, w: S.w }; }), dash: 0, arrow: 0 };
    var o = fromScreen(so, d.a); objs.push(o); sel = [o]; selEdge = -1; commit(); invalidate(); refreshBar();
  }
  function onDbl(e) {
    if (S.tool === 'select') {
      var hit = pick(e.clientX, e.clientY, false);
      if (hit && hit.it.o.k === 'txt') { sel = [hit.it.o]; startText(hit.it.s.x, hit.it.s.y, hit.it.o); }
    }
  }

  /* ---------------------------------------------------------------- text */
  function startText(cx, cy, ex) {
    endText(true);
    var g = ex ? geom(ex) : null, fs = ex ? ex.fs * (g ? g.s : 1) : S.fs;
    var ta = h('textarea', { class: 'exp__ta', rows: '1', 'aria-label': 'Write text', spellcheck: 'false' });
    ta.value = ex ? ex.s : '';
    ta.style.left = cx + 'px'; ta.style.top = cy + 'px'; ta.style.fontSize = fs + 'px'; ta.style.color = ex ? ex.c : S.color;
    root.appendChild(ta); taEl = ta;
    taEl._ex = ex || null; taEl._at = [cx, cy]; taEl._fs = fs;
    if (ex) ex._edit = true;
    function fit() {
      ctx.font = '600 ' + fs + 'px ' + FONT;
      var L = lines(ta.value), mw = 0; L.forEach(function (t) { mw = Math.max(mw, ctx.measureText(t).width); });
      ta.style.width = Math.max(140, mw + fs + 12) + 'px'; ta.rows = Math.max(1, L.length);
    }
    fit();
    ta.addEventListener('input', fit);
    ta.addEventListener('keydown', function (ev) {
      ev.stopPropagation();
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); endText(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); endText(false); }
    });
    ta.addEventListener('blur', function () { setTimeout(function () { if (taEl === ta) endText(true); }, 0); });
    ta.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    setTimeout(function () { ta.focus(); }, 0);
    refreshBar(); invalidate();
  }
  function insertSym(s) {
    if (!taEl) return;
    var ta = taEl, a = ta.selectionStart, b = ta.selectionEnd;
    ta.value = ta.value.slice(0, a) + s + ta.value.slice(b); ta.selectionStart = ta.selectionEnd = a + s.length;
    ta.dispatchEvent(new Event('input')); ta.focus();
  }
  function endText(save) {
    if (!taEl) return;
    var ta = taEl; taEl = null;
    var val = ta.value.replace(/\s+$/, ''), ex = ta._ex, at = ta._at;
    if (ta.parentNode) ta.parentNode.removeChild(ta);
    if (ex) delete ex._edit;
    fr = {};
    if (save) {
      if (ex) {
        if (val) ex.s = val; else { objs = objs.filter(function (o) { return o !== ex; }); sel = sel.filter(function (o) { return o !== ex; }); }
      } else if (val) {
        var so = { k: 'txt', x: at[0], y: at[1], s: val, fs: S.fs, c: S.color };
        var o = fromScreen(so, anchorAt(at[0], at[1])); objs.push(o);
      }
      commit();
    }
    invalidate(); refreshBar();
  }

  /* ---------------------------------------------------------------- toolbar */
  function btn(act, ico, title, extra) {
    var b = h('button', { type: 'button', class: 'exp__btn' + (extra ? ' ' + extra : ''), 'data-act': act, title: title, 'aria-label': title });
    if (ico) b.appendChild(ico);
    return b;
  }
  function tbtn(act, html, title) { return btn(act, svg(html), title, 'exp__tool'); }
  function swatches(list, cur, act) {
    var row = h('div', { class: 'exp__sw' });
    list.forEach(function (c) {
      var b = h('button', { type: 'button', class: 'exp__swb' + (c.toLowerCase() === String(cur).toLowerCase() ? ' is-on' : ''), 'data-act': act, 'data-v': c, title: c, 'aria-label': 'Colour ' + c });
      b.style.background = c; row.appendChild(b);
    });
    var cin = h('input', { type: 'color', class: 'exp__cin', 'data-act': act + '-custom', title: 'Any colour', 'aria-label': 'Choose any colour', value: /^#[0-9a-f]{6}$/i.test(cur) ? cur : '#000000' });
    row.appendChild(cin);
    return row;
  }
  function widthRow(list, cur, act, label) {
    var row = h('div', { class: 'exp__row' });
    row.appendChild(h('span', { class: 'exp__lbl', text: label }));
    list.forEach(function (w) {
      var b = h('button', { type: 'button', class: 'exp__wb' + (Math.abs(w - cur) < 0.26 ? ' is-on' : ''), 'data-act': act, 'data-v': String(w), title: label + ' ' + w, 'aria-label': label + ' ' + w });
      var line = h('span', { class: 'exp__wl' }); line.style.height = Math.min(w, 16) + 'px'; b.appendChild(line); row.appendChild(b);
    });
    var rg = h('input', { type: 'range', class: 'exp__rg', min: act === 'hlw' ? '6' : '1', max: act === 'hlw' ? '60' : '30', step: '0.5', value: String(cur), 'data-act': act + '-range', 'aria-label': label + ' slider' });
    row.appendChild(rg);
    return row;
  }
  function buildBar() {
    nameEl = h('span', { class: 'exp__name', text: 'Pen' });
    var head = h('div', { class: 'exp__head' }, [
      h('span', { class: 'exp__grip', 'data-drag': '1', title: 'Drag to move the toolbar', 'aria-label': 'Drag to move the toolbar' }, [svg(ICON.grip)]),
      nameEl,
      btn('eye', svg(ICON.eye), 'Show / hide the writing', 'exp__btn--ghost'),
      btn('min', svg(ICON.min), 'Collapse toolbar', 'exp__btn--ghost'),
      btn('shut', svg(ICON.close), 'Close pen tools (writing stays)', 'exp__btn--ghost')
    ]);
    var tools = h('div', { class: 'exp__tools' }, [
      tbtn('t-hand', ICON.hand, 'Hand: scroll and use the page'),
      tbtn('t-select', ICON.select, 'Select: move, recolour, thicker or thinner'),
      tbtn('t-pen', ICON.pen, 'Pen'),
      tbtn('t-hl', ICON.hl, 'Highlighter'),
      tbtn('t-eraser', ICON.eraser, 'Eraser'),
      tbtn('t-shape', ICON.shapes, 'Shapes'),
      btn('t-text', h('span', { class: 'exp__T', text: 'T' }), 'Text', 'exp__tool')
    ]);
    optsBox = h('div', { class: 'exp__opts' });
    var acts = h('div', { class: 'exp__acts' }, [
      btn('undo', svg(ICON.undo), 'Undo (Ctrl+Z)'), btn('redo', svg(ICON.redo), 'Redo (Ctrl+Y)'),
      h('button', { type: 'button', class: 'exp__txtbtn', 'data-act': 'finger', text: 'Finger: scrolls' }),
      h('button', { type: 'button', class: 'exp__txtbtn', 'data-act': 'clr-page', text: 'Clear this page' }),
      h('button', { type: 'button', class: 'exp__txtbtn exp__txtbtn--bad', 'data-act': 'clr-all', text: 'Clear everything' }),
      h('button', { type: 'button', class: 'exp__txtbtn', 'data-act': 'off', text: 'Turn pen off here' })
    ]);
    confirmBox = h('div', { class: 'exp__confirm', hidden: '' });
    bar = h('div', { class: 'exp__bar', role: 'toolbar', 'aria-label': 'Teacher pen tools', hidden: '' }, [head, tools, optsBox, acts, confirmBox]);
    bar.addEventListener('click', onBarClick);
    bar.addEventListener('input', onBarInput);
    bar.addEventListener('change', onBarChange);
    bar.addEventListener('pointerdown', onBarDown);
    /* a button click must not take the keyboard away from the text being typed (symbols) */
    bar.addEventListener('mousedown', function (e) { if (taEl && e.target.closest && e.target.closest('button')) e.preventDefault(); });
    root.appendChild(bar);
    fab = h('button', { type: 'button', class: 'exp__fab', title: 'Pen tools', 'aria-label': 'Open pen tools' }, [svg(ICON.pen, ''), h('span', { class: 'exp__fabt', text: 'Pen' })]);
    fab.addEventListener('click', function () { setOpen(true); setTool('pen'); });
    root.appendChild(fab);
  }
  function setOpen(v) {
    S.open = v; savePrefs();
    if (!v) { endText(true); setTool('hand'); sel = []; selEdge = -1; polyDraft = null; }
    refreshBar(); placeBar(); invalidate();
  }
  function setTool(t) {
    if (taEl) endText(true);
    if (t !== 'shape' && polyDraft) finishPoly(false);
    S.tool = t;
    if (t !== 'select') { sel = []; selEdge = -1; }
    if (S.hidden && t !== 'hand') { S.hidden = false; }
    refreshBar(); invalidate();
  }
  var TOOLNAME = { hand: 'Hand', select: 'Select', pen: 'Pen', hl: 'Highlighter', eraser: 'Eraser', shape: 'Shapes', text: 'Text' };
  function refreshBar() {
    if (!bar) return;
    bar.hidden = !S.open; fab.hidden = S.open;
    cv.style.pointerEvents = (S.open && S.tool !== 'hand' && !S.hidden) ? 'auto' : 'none';
    cv.style.cursor = S.tool === 'text' ? 'text' : S.tool === 'select' ? 'default' : S.tool === 'eraser' ? 'none' : 'crosshair';
    nameEl.textContent = TOOLNAME[S.tool] || 'Pen';
    bar.classList.toggle('is-min', !!bar._min);
    ['hand', 'select', 'pen', 'hl', 'eraser', 'shape', 'text'].forEach(function (t) {
      var b = bar.querySelector('[data-act="t-' + t + '"]'); if (b) b.classList.toggle('is-on', S.tool === t);
    });
    var eye = bar.querySelector('[data-act="eye"]'); eye.replaceChild(svg(S.hidden ? ICON.eyeoff : ICON.eye), eye.firstChild); eye.classList.toggle('is-on', S.hidden);
    bar.querySelector('[data-act="finger"]').textContent = S.finger ? 'Finger: writes' : 'Finger: scrolls';
    bar.querySelector('[data-act="undo"]').disabled = !undoSt.length;
    bar.querySelector('[data-act="redo"]').disabled = !redoSt.length;
    renderOpts();
  }
  function renderOpts() {
    var b = optsBox; b.textContent = '';
    var t = S.tool;
    if (t === 'pen') { b.appendChild(swatches(COLORS, S.color, 'col')); b.appendChild(widthRow(WIDTHS, S.w, 'w', 'Thickness')); }
    else if (t === 'hl') { b.appendChild(swatches(HLC, S.hlColor, 'hlcol')); b.appendChild(widthRow(HWIDTHS, S.hlW, 'hlw', 'Width')); }
    else if (t === 'eraser') { b.appendChild(h('p', { class: 'exp__hint', text: 'Touch any writing, shape or text to erase it.' })); }
    else if (t === 'hand') { b.appendChild(h('p', { class: 'exp__hint', text: 'Scroll and use the page. Your writing stays on screen. Pick Pen to write.' })); }
    else if (t === 'shape') {
      var grid = h('div', { class: 'exp__shapes' });
      SHAPES.forEach(function (s) { grid.appendChild(btn('shape:' + s[0], svg(s[2]), s[1], 'exp__shp' + (S.shape === s[0] ? ' is-on' : ''))); });
      b.appendChild(grid);
      b.appendChild(swatches(COLORS, S.color, 'col')); b.appendChild(widthRow(WIDTHS, S.w, 'w', 'Thickness'));
      b.appendChild(h('p', { class: 'exp__hint', text: S.shape === 'poly' ? 'Click each corner. Double-click (or click the first corner) to finish.' : 'Drag on the page. Hold Shift for a straight / square shape.' }));
    } else if (t === 'text') {
      b.appendChild(swatches(COLORS, S.color, 'col'));
      var r = h('div', { class: 'exp__row' }); r.appendChild(h('span', { class: 'exp__lbl', text: 'Size' }));
      FSIZES.forEach(function (f) { r.appendChild(h('button', { type: 'button', class: 'exp__fb' + (f === S.fs ? ' is-on' : ''), 'data-act': 'fs', 'data-v': String(f), text: String(f) })); });
      b.appendChild(r);
      var sy = h('div', { class: 'exp__syms' });
      SYMS.forEach(function (s) { sy.appendChild(h('button', { type: 'button', class: 'exp__sym', 'data-act': 'sym', 'data-v': s, text: s, 'aria-label': 'Insert ' + s })); });
      b.appendChild(sy);
      b.appendChild(h('p', { class: 'exp__hint', text: 'Click on the page, type, press Enter. Shift+Enter = new line.' }));
    } else if (t === 'select') {
      if (!sel.length) { b.appendChild(h('p', { class: 'exp__hint', text: 'Click writing, a shape or text to select it. Drag to move it. Drag on empty space to select many. For a shape, click one side to change only that side.' })); return; }
      b.appendChild(h('p', { class: 'exp__sel', text: describeSel() }));
      b.appendChild(swatches(COLORS.concat(HLC), selColor(), 'scol'));
      var o = sel[0], poly = sel.length === 1 && o.k === 'poly';
      if (sel.some(function (x) { return x.k !== 'txt'; })) b.appendChild(widthRow(WIDTHS, selWidth(), 'sw', 'Thickness'));
      if (sel.some(function (x) { return x.k === 'txt'; })) {
        var fr2 = h('div', { class: 'exp__row' }); fr2.appendChild(h('span', { class: 'exp__lbl', text: 'Text size' }));
        fr2.appendChild(h('button', { type: 'button', class: 'exp__txtbtn', 'data-act': 'sfs-', text: 'A −' }));
        fr2.appendChild(h('button', { type: 'button', class: 'exp__txtbtn', 'data-act': 'sfs+', text: 'A +' }));
        b.appendChild(fr2);
      }
      if (poly && o.closed) {
        var sc = h('div', { class: 'exp__row' }); sc.appendChild(h('span', { class: 'exp__lbl', text: 'Change' }));
        sc.appendChild(h('button', { type: 'button', class: 'exp__txtbtn' + (S.scope === 'side' ? ' is-on' : ''), 'data-act': 'scope-side', text: selEdge >= 0 ? 'This side' : 'Side (click one)' }));
        sc.appendChild(h('button', { type: 'button', class: 'exp__txtbtn' + (S.scope === 'whole' ? ' is-on' : ''), 'data-act': 'scope-whole', text: 'Whole shape' }));
        b.appendChild(sc);
      }
      var ar = h('div', { class: 'exp__row' });
      ar.appendChild(h('button', { type: 'button', class: 'exp__txtbtn', 'data-act': 'dup', text: 'Duplicate' }));
      ar.appendChild(h('button', { type: 'button', class: 'exp__txtbtn exp__txtbtn--bad', 'data-act': 'del', text: 'Delete' }));
      b.appendChild(ar);
    }
  }
  function onBarClick(e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el || el.disabled) return;
    var act = el.getAttribute('data-act'), v = el.getAttribute('data-v');
    if (act.indexOf('t-') === 0) { setTool(act.slice(2)); return; }
    if (act.indexOf('shape:') === 0) { S.shape = act.slice(6); savePrefs(); refreshBar(); return; }
    switch (act) {
      case 'col': S.color = v; savePrefs(); refreshBar(); break;
      case 'hlcol': S.hlColor = v; savePrefs(); refreshBar(); break;
      case 'w': S.w = parseFloat(v); savePrefs(); refreshBar(); break;
      case 'hlw': S.hlW = parseFloat(v); savePrefs(); refreshBar(); break;
      case 'fs': S.fs = parseInt(v, 10); savePrefs(); refreshBar(); break;
      case 'sym': insertSym(v); break;
      case 'scol': applyColor(v); commit(); invalidate(); refreshBar(); break;
      case 'sw': applyWidth(parseFloat(v)); commit(); invalidate(); refreshBar(); break;
      case 'sfs+': applyFont(Math.round(selWidth() * 1.2)); commit(); invalidate(); refreshBar(); break;
      case 'sfs-': applyFont(Math.round(selWidth() / 1.2)); commit(); invalidate(); refreshBar(); break;
      case 'scope-side': S.scope = 'side'; savePrefs(); refreshBar(); break;
      case 'scope-whole': S.scope = 'whole'; savePrefs(); refreshBar(); break;
      case 'dup': duplicateSel(); break;
      case 'del': removeSel(); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'finger': S.finger = !S.finger; refreshBar(); break;
      case 'eye': S.hidden = !S.hidden; if (S.hidden) { sel = []; } refreshBar(); invalidate(); break;
      case 'min': bar._min = !bar._min; refreshBar(); placeBar(); break;
      case 'shut': setOpen(false); break;
      case 'clr-page': askConfirm('page'); break;
      case 'clr-all': askConfirm('all'); break;
      case 'yes-page': objs = []; sel = []; selEdge = -1; commit(); closeConfirm(); invalidate(); refreshBar(); break;
      case 'yes-all': objs = []; sel = []; selEdge = -1; undoSt = []; redoSt = []; lastSnap = '[]'; clearTimeout(saveT); dbClearAll().then(function () { invalidate(); refreshBar(); }); closeConfirm(); invalidate(); refreshBar(); break;
      case 'off': askConfirm('off'); break;
      case 'yes-off': flush(); try { localStorage.removeItem(KEY_ON); history.replaceState(null, '', location.pathname + location.hash); } catch (er) { /* ignore */ } window.location.reload(); break;
      case 'no': closeConfirm(); break;
      default: break;
    }
  }
  function onBarInput(e) {
    var el = e.target, act = el.getAttribute && el.getAttribute('data-act');
    if (!act) return;
    var v = el.value;
    if (act === 'col-custom') { S.color = v; savePrefs(); }
    else if (act === 'hlcol-custom') { S.hlColor = v; savePrefs(); }
    else if (act === 'w-range') { S.w = parseFloat(v); savePrefs(); }
    else if (act === 'hlw-range') { S.hlW = parseFloat(v); savePrefs(); }
    else if (act === 'scol-custom') { applyColor(v); invalidate(); }
    else if (act === 'sw-range') { applyWidth(parseFloat(v)); invalidate(); }
  }
  function onBarChange(e) {
    var act = e.target.getAttribute && e.target.getAttribute('data-act');
    if (!act) return;
    if (act === 'scol-custom' || act === 'sw-range') { commit(); refreshBar(); }
    else if (act === 'col-custom' || act === 'hlcol-custom' || act === 'w-range' || act === 'hlw-range') refreshBar();
  }
  function askConfirm(kind) {
    confirmBox.hidden = false; confirmBox.textContent = '';
    var q = { all: 'Clear ALL writing on EVERY exercise page? This cannot be undone.', page: 'Clear all writing on this page?', off: 'Turn the teacher pen off on this device? Your writing stays saved. Open the Exercise tab in the teacher panel to turn it on again.' };
    var yes = { all: ['yes-all', 'Yes, clear everything'], page: ['yes-page', 'Yes, clear this page'], off: ['yes-off', 'Yes, turn it off'] };
    confirmBox.appendChild(h('p', { class: 'exp__cq', text: q[kind] }));
    confirmBox.appendChild(h('button', { type: 'button', class: 'exp__txtbtn exp__txtbtn--bad', 'data-act': yes[kind][0], text: yes[kind][1] }));
    confirmBox.appendChild(h('button', { type: 'button', class: 'exp__txtbtn', 'data-act': 'no', text: 'Cancel' }));
  }
  function closeConfirm() { confirmBox.hidden = true; confirmBox.textContent = ''; }

  /* ---------------------------------------------------------------- toolbar position (drag it anywhere) */
  function placeBar() {
    var pos = null;
    try { pos = JSON.parse(localStorage.getItem(KEY_POS) || 'null'); } catch (e) { pos = null; }
    var w = bar.offsetWidth || 440, hh = bar.offsetHeight || 300;
    var x = pos ? pos.x : window.innerWidth - w - 16, y = pos ? pos.y : 84;
    x = clamp(x, 6, Math.max(6, window.innerWidth - Math.min(w, window.innerWidth) - 6));
    y = clamp(y, 6, Math.max(6, window.innerHeight - 70));
    bar.style.left = x + 'px'; bar.style.top = y + 'px';
  }
  function onBarDown(e) {
    var g = e.target.closest ? e.target.closest('[data-drag]') : null;
    var head = e.target.closest ? e.target.closest('.exp__head') : null;
    if (!g && !(head && !e.target.closest('button'))) return;
    var r = bar.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    try { bar.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
    function mv(ev) {
      var x = clamp(ev.clientX - dx, 6 - r.width + 80, window.innerWidth - 80), y = clamp(ev.clientY - dy, 6, window.innerHeight - 50);
      bar.style.left = x + 'px'; bar.style.top = y + 'px';
    }
    function up() {
      bar.removeEventListener('pointermove', mv); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up);
      try { localStorage.setItem(KEY_POS, JSON.stringify({ x: parseFloat(bar.style.left), y: parseFloat(bar.style.top) })); } catch (er) { /* ignore */ }
    }
    bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', up); bar.addEventListener('pointercancel', up);
    e.preventDefault();
  }

  /* ---------------------------------------------------------------- keys */
  function onKey(e) {
    if (!S.open) return;
    if (e.target.closest && e.target.closest('textarea,input,select')) return;
    var k = e.key, mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && k.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    else if (mod && (k.toLowerCase() === 'y' || (e.shiftKey && k.toLowerCase() === 'z'))) { e.preventDefault(); redo(); }
    else if (mod && k.toLowerCase() === 'd' && sel.length) { e.preventDefault(); duplicateSel(); }
    else if ((k === 'Delete' || k === 'Backspace') && sel.length) { e.preventDefault(); removeSel(); }
    else if (k === 'Escape') { if (polyDraft) { polyDraft = null; invalidate(); } else if (sel.length) { sel = []; selEdge = -1; refreshBar(); invalidate(); } else setTool('hand'); }
    else if (k === 'Enter' && polyDraft) { finishPoly(false); }
    else if (!mod && !e.altKey) {
      var m = { v: 'select', p: 'pen', h: 'hl', e: 'eraser', t: 'text', s: 'shape', m: 'hand' }[k.toLowerCase()];
      if (m) setTool(m);
    }
  }

  /* ---------------------------------------------------------------- start */
  function init() {
    if (!document.getElementById('ex-grid') || !enabled()) return;
    loadPrefs();
    root = h('div', { class: 'exp', id: 'exp-root' });
    cv = h('canvas', { class: 'exp__cv', 'aria-hidden': 'true' });
    ctx = cv.getContext('2d');
    root.appendChild(cv);
    document.body.appendChild(root);
    buildBar();
    placeBar();
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('pointerleave', function () { hover = null; invalidate(); });
    cv.addEventListener('dblclick', onDbl);
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', invalidate, { passive: true });
    window.addEventListener('resize', function () { invalidate(); placeBar(); });
    document.addEventListener('toggle', invalidate, true);
    if (window.ResizeObserver) new ResizeObserver(invalidate).observe(mainEl());
    var lastKey = '';
    function route() { var k = routeKey(); if (k !== lastKey) { lastKey = k; openPage(k); } else invalidate(); }
    var grid = document.getElementById('ex-grid');
    new MutationObserver(route).observe(grid, { childList: true, subtree: true });
    window.addEventListener('hashchange', route);
    window.addEventListener('popstate', route);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
    route();
    refreshBar();
    window.WHAExPen = { objects: function () { return objs; }, state: S, selected: function () { return sel; }, ready: function () { return ready; } };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
