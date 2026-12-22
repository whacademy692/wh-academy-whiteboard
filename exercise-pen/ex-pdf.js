/* ex-pdf.js - W.H. Academy. Writes what is on the page into a real PDF file that goes
   straight to the Downloads folder: no print window, no page address, only our own name.
   The page is redrawn block by block, laid on A4-shaped sheets, and the teacher's writing is painted on top by ex-pen.js. */
(function () {
  'use strict';
  /* A block is redrawn by the browser itself: its HTML plus the page's own styles and fonts are
     wrapped in an SVG picture. Nothing leaves the device and no library is needed. */
  var cssp = null, urlCache = {};
  function dataUrl(url) {
    urlCache[url] = urlCache[url] || fetch(url).then(function (r) { if (!r.ok) throw new Error('missing'); return r.blob(); }).then(function (blob) {
      return new Promise(function (res, rej) { var f = new FileReader(); f.onload = function () { res(f.result); }; f.onerror = rej; f.readAsDataURL(blob); });
    }).catch(function () { return ''; });
    return urlCache[url];
  }
  function inlineUrls(text, base) {
    var found = [];
    text.replace(/url\((["']?)([^"')]+)\1\)/g, function (m, q, u) { if (u.indexOf('data:') !== 0 && u.charAt(0) !== '#') found.push([m, u]); return m; });
    return Promise.all(found.map(function (f) {
      var abs = new URL(f[1], base).href;
      /* other sites are not allowed to be read, and each font only needs its woff2 form */
      var skip = new URL(abs).origin !== location.origin || /\.(ttf|woff)(\?|$)/i.test(abs);
      return (skip ? Promise.resolve('') : dataUrl(abs)).then(function (d) { return [f[0], d]; });
    })).then(function (pairs) {
      pairs.forEach(function (p) { text = text.split(p[0]).join(p[1] ? 'url("' + p[1] + '")' : 'url("data:,")'); });
      return text;
    });
  }
  function pageCss() {
    cssp = cssp || Promise.all(Array.prototype.map.call(document.styleSheets, function (sh) {
      var text = '';
      try { Array.prototype.forEach.call(sh.cssRules, function (r) { if (r.type !== 3 /* @import */) text += r.cssText + '\n'; }); } catch (e) { return ''; }
      return inlineUrls(text, sh.href || location.href);
    })).then(function (list) { return list.join('\n'); });
    return cssp;
  }
  function picture(b, css) {
    var el = b.el, copy = el.cloneNode(true);
    /* drawings and images have to travel inside the picture */
    var from = el.querySelectorAll('canvas'), to = copy.querySelectorAll('canvas');
    Array.prototype.forEach.call(from, function (c, i) {
      try { var img = document.createElement('img'); img.src = c.toDataURL(); img.className = c.className; img.setAttribute('style', (c.getAttribute('style') || '') + ';width:' + c.offsetWidth + 'px;height:' + c.offsetHeight + 'px'); to[i].replaceWith(img); } catch (e) { /* skip */ }
    });
    var imgs = Array.prototype.slice.call(copy.querySelectorAll('img')).concat(copy.tagName === 'IMG' ? [copy] : []);
    var waits = imgs.map(function (img) {
      var src = img.getAttribute('src') || '';
      if (!src || src.indexOf('data:') === 0) return null;
      img.removeAttribute('loading'); img.removeAttribute('srcset');
      return dataUrl(new URL(src, location.href).href).then(function (d) { img.setAttribute('src', d || 'data:,'); });
    });
    return Promise.all(waits).then(function () {
      var doc = document.implementation.createHTMLDocument('');
      var style = doc.createElement('style');
      style.textContent = css + '\n*{animation:none!important;transition:none!important;caret-color:transparent}' +
        'html,body{margin:0!important;padding:0!important;min-height:0!important;height:auto!important;overflow:hidden!important;background:transparent!important}' +
        '[data-shell]{display:block!important;position:static!important;margin:0!important;padding:0!important;border:0!important;width:auto!important;max-width:none!important;min-width:0!important;height:auto!important;min-height:0!important;transform:none!important;background:transparent!important;box-shadow:none!important;overflow:visible!important}' +
        '[data-shot]{margin:0!important;box-sizing:border-box!important;width:' + b.r.width + 'px!important}';
      doc.head.appendChild(style);
      /* the same parents (tag, class, data) so that rules like ".list .card" still apply */
      var chain = [], p = el.parentElement;
      while (p && p !== document.body && p !== document.documentElement) { chain.unshift(p); p = p.parentElement; }
      [[document.documentElement, doc.documentElement], [document.body, doc.body]].forEach(function (pair) {
        Array.prototype.forEach.call(pair[0].attributes, function (a) { if (a.name !== 'style' && a.name.indexOf('on') !== 0 && a.name !== 'xmlns') pair[1].setAttribute(a.name, a.value); });
      });
      var host = doc.body;
      chain.forEach(function (c) {
        var shell = doc.importNode(c, false);
        shell.setAttribute('data-shell', ''); shell.removeAttribute('hidden');
        host.appendChild(shell); host = shell;
      });
      copy.setAttribute('data-shot', '');
      host.appendChild(doc.importNode(copy, true));
      var vw = document.documentElement.clientWidth, hh = Math.ceil(b.r.height);
      var rootFont = getComputedStyle(document.documentElement).fontSize;
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + vw + '" height="' + hh + '" style="font-size:' + rootFont + '"><foreignObject x="0" y="0" width="100%" height="100%">' +
        new XMLSerializer().serializeToString(doc.documentElement).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '') + '</foreignObject></svg>';
      return new Promise(function (res) {
        var img = new Image();
        img.onload = function () { res(img); };
        img.onerror = function () { res(null); /* a block that cannot be drawn is left white */ };
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      });
    });
  }

  function visible(el) {
    var cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') return false;
    var r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }
  function hasOwnText(el) {
    for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && n.textContent.trim()) return true;
    return false;
  }
  /** The pieces of the page, small enough that a sheet rarely has to cut one. */
  function blocksOf(el, maxH, out, depth) {
    Array.prototype.forEach.call(el.children, function (k) {
      if (!visible(k)) return;
      var r = k.getBoundingClientRect();
      if (r.height > maxH && depth < 6 && k.children.length && !hasOwnText(k) && !/^(TABLE|SVG|CANVAS|IMG)$/i.test(k.tagName) && !k.classList.contains('katex')) blocksOf(k, maxH, out, depth + 1);
      else out.push({ el: k, r: r });
    });
    return out;
  }
  /** Blocks that stand side by side stay side by side. */
  function rowsOf(blocks) {
    blocks.sort(function (a, b) { return a.r.top - b.r.top || a.r.left - b.r.left; });
    var rows = [];
    blocks.forEach(function (b) {
      var last = rows[rows.length - 1];
      if (last && b.r.top < last.bottom - 4) { last.items.push(b); last.bottom = Math.max(last.bottom, b.r.bottom); }
      else rows.push({ top: b.r.top, bottom: b.r.bottom, items: [b] });
    });
    return rows;
  }

  /** Spans (from the row's top) that a sheet must not be cut through: lines of text, formulas, pictures. */
  function solidSpans(row) {
    var out = [];
    row.items.forEach(function (b) {
      var all = [b.el].concat(Array.prototype.slice.call(b.el.querySelectorAll('*')));
      var skip = null;
      all.forEach(function (el) {
        if (skip && skip.contains(el)) return;
        var whole = /^(IMG|CANVAS|SVG|TR)$/i.test(el.tagName) || el.classList.contains('katex-display') || el.classList.contains('katex');
        var box = !whole && /^(DIV|LI|ASIDE|FIGURE|TABLE)$/.test(el.tagName); /* a small box stays in one piece */
        if (!whole && !box && !hasOwnText(el)) return;
        var r = el.getBoundingClientRect();
        if (box && r.height >= 300 && !hasOwnText(el)) return;
        if (whole) skip = el;
        if (r.height > 1 && r.height < 400) out.push([r.top - row.top, r.bottom - row.top]);
      });
    });
    return out;
  }
  /** The lowest clean place to cut, at or above `limit`. */
  function cleanCut(spans, limit, floor) {
    var y = limit;
    for (var guard = 0; guard < 400; guard++) {
      var hit = null;
      for (var i = 0; i < spans.length; i++) if (spans[i][0] < y && spans[i][1] > y) { hit = spans[i]; break; }
      if (!hit) return y;
      y = hit[0] - 2;
      if (y <= floor) break;
    }
    return limit;
  }

  /* ---------------------------------------------------------------- a minimal PDF: one JPEG per page */
  function bytes(str) { var u = new Uint8Array(str.length); for (var i = 0; i < str.length; i++) u[i] = str.charCodeAt(i) & 255; return u; }
  function pdfBlob(pages) {
    var parts = [], offs = [], len = 0;
    function add(x) { var u = typeof x === 'string' ? bytes(x) : x; parts.push(u); len += u.length; }
    function obj(n, head, stream) {
      offs[n] = len; add(n + ' 0 obj\n' + head);
      if (stream) { add('\nstream\n'); add(stream); add('\nendstream'); }
      add('\nendobj\n');
    }
    add('%PDF-1.4\n');
    var kids = pages.map(function (p, i) { return (3 + i * 3) + ' 0 R'; }).join(' ');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + kids + '] >>');
    pages.forEach(function (p, i) {
      var n = 3 + i * 3, W = 595.28, H = Math.round(W * p.h / p.w * 100) / 100;
      var draw = 'q ' + W + ' 0 0 ' + H + ' 0 0 cm /Im0 Do Q';
      obj(n, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /XObject << /Im0 ' + (n + 2) + ' 0 R >> >> /Contents ' + (n + 1) + ' 0 R >>');
      obj(n + 1, '<< /Length ' + draw.length + ' >>', draw);
      obj(n + 2, '<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.jpg.length + ' >>', p.jpg);
    });
    var count = 3 + pages.length * 3, xref = len;
    add('xref\n0 ' + count + '\n0000000000 65535 f \n');
    for (var i = 1; i < count; i++) add(('000000000' + offs[i]).slice(-10) + ' 00000 n \n');
    add('trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    return new Blob(parts, { type: 'application/pdf' });
  }
  function jpegBytes(canvas) {
    var d = atob(canvas.toDataURL('image/jpeg', 0.92).split(',')[1]);
    return bytes(d);
  }
  function download(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }
  function pageBg() {
    var list = [document.body, document.documentElement];
    for (var i = 0; i < list.length; i++) {
      var c = getComputedStyle(list[i]).backgroundColor;
      if (c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c)) return c;
    }
    return '#ffffff';
  }

  /**
   * opts: main (element), only (one element, or null), ink [{a, box:[x0,y0,x1,y1], draw(ctx)}] in screen pixels,
   * name (file name), title (line at the top of each sheet), progress(done, total).
   */
  function save(opts) {
    var main = opts.main, mr = main.getBoundingClientRect();
    var M = 24, HEAD = 40, W = Math.ceil((opts.only ? opts.only.getBoundingClientRect().width : mr.width) + M * 2);
    var H = Math.round(W * 1.414), room = H - M * 2 - HEAD;
    var blocks = opts.only ? [{ el: opts.only, r: opts.only.getBoundingClientRect() }] : blocksOf(main, room, [], 0);
    if (!blocks.length) blocks = [{ el: main, r: mr }];
    var x0 = opts.only ? blocks[0].r.left : mr.left;
    var rows = rowsOf(blocks);
    /* every writing goes with the block it belongs to (its card), else the nearest one */
    (opts.ink || []).forEach(function (it) {
      var cx = (it.box[0] + it.box[2]) / 2, cy = (it.box[1] + it.box[3]) / 2, best = null, bd = 1e12;
      blocks.forEach(function (b) {
        var dx = Math.max(b.r.left - cx, 0, cx - b.r.right), dy = Math.max(b.r.top - cy, 0, cy - b.r.bottom);
        var own = it.a && (b.el.id === it.a || (b.el.closest && b.el.closest('#' + CSS.escape(it.a))));
        var d = dx + dy - (own ? 1e6 : 0);
        if (d < bd) { bd = d; best = b; }
      });
      if (opts.only && it.a !== opts.only.id && bd > 40) return;
      (best.ink = best.ink || []).push(it);
    });

    var sheets = [[]], y = 0, prevBottom = null;
    rows.forEach(function (row) {
      var gap = prevBottom === null ? 0 : Math.min(28, Math.max(0, row.top - prevBottom));
      var h = row.bottom - row.top;
      row.items.forEach(function (b) { (b.ink || []).forEach(function (it) { h = Math.max(h, it.box[3] - row.top); }); });
      if (y > 0 && y + gap + h > room) { sheets.push([]); y = 0; gap = 0; }
      var at = y + gap, cut = 0, spans = null;
      while (h > room - at + cut) {
        spans = spans || solidSpans(row);
        var limit = cut + room - at, end = cleanCut(spans, limit, cut + (room - at) * 0.5);
        sheets[sheets.length - 1].push({ row: row, at: at, cut: cut, len: end - cut });
        cut = end; sheets.push([]); at = 0;
      }
      sheets[sheets.length - 1].push({ row: row, at: at, cut: cut, len: h - cut });
      y = at + (h - cut); prevBottom = row.bottom;
    });

    /* one sheet at a time, and each block's picture is thrown away as soon as no later sheet needs it: long pages stay within memory */
    var scale = sheets.length > 8 ? 1.5 : 2, bg = pageBg(), shots = new Map(), pages = [];
    var color = getComputedStyle(document.body).color;
    function shoot(css, b) {
      if (shots.has(b)) return Promise.resolve();
      return picture(b, css).then(function (img) { shots.set(b, img); }, function () { shots.set(b, null); });
    }
    function sheetPage(sheet, n) {
      var c = document.createElement('canvas'); c.width = Math.round(W * scale); c.height = Math.round(H * scale);
      var g = c.getContext('2d'); g.scale(scale, scale);
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      g.fillStyle = color; g.textBaseline = 'middle'; g.font = '800 18px system-ui, "Segoe UI", Roboto, Arial, sans-serif';
      g.fillText('W.H. Academy', M, M + 8);
      g.font = '500 15px system-ui, "Segoe UI", Roboto, Arial, sans-serif'; g.textAlign = 'right';
      g.fillText((opts.title ? opts.title + ' · ' : '') + (n + 1) + ' / ' + sheets.length, W - M, M + 8); g.textAlign = 'left';
      g.strokeStyle = '#4f46e5'; g.lineWidth = 2; g.beginPath(); g.moveTo(M, M + 24); g.lineTo(W - M, M + 24); g.stroke();
      sheet.forEach(function (part) {
        var top = M + HEAD + part.at - part.cut;
        g.save(); g.beginPath(); g.rect(0, M + HEAD + part.at - (part.cut ? 0 : 6), W, part.len + (part.cut ? 0 : 6)); g.clip();
        part.row.items.forEach(function (b) {
          var shot = shots.get(b);
          if (shot) g.drawImage(shot, 0, 0, b.r.width, Math.ceil(b.r.height), M + (b.r.left - x0), top + (b.r.top - part.row.top), b.r.width, Math.ceil(b.r.height));
        });
        part.row.items.forEach(function (b) {
          (b.ink || []).forEach(function (it) {
            g.save(); g.translate(M - x0, top - part.row.top); it.draw(g); g.restore();
          });
        });
        g.restore();
      });
      var out = { w: c.width, h: c.height, jpg: jpegBytes(c) };
      c.width = c.height = 0;
      return out;
    }
    return pageCss().then(function (css) {
      return sheets.reduce(function (chain, sheet, n) {
        return chain.then(function () {
          if (opts.progress) opts.progress(n, sheets.length);
          return sheet.reduce(function (p, part) {
            return part.row.items.reduce(function (q, b) { return q.then(function () { return shoot(css, b); }); }, p);
          }, Promise.resolve()).then(function () {
            pages.push(sheetPage(sheet, n));
            var next = sheets[n + 1] || [];
            shots.forEach(function (img, b) {
              if (!next.some(function (part) { return part.row.items.indexOf(b) >= 0; })) shots.delete(b);
            });
            return new Promise(function (r) { setTimeout(r, 0); }); /* let the page breathe */
          });
        });
      }, Promise.resolve());
    }).then(function () {
      download(pdfBlob(pages), opts.name);
      return pages.length;
    });
  }

  window.WHAPdf = { save: save };
})();
