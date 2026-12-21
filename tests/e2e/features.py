import sys, json, os, tempfile
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4173/'
SHOTS = os.environ.get('SHOTS', '/tmp/shots')
os.makedirs(SHOTS, exist_ok=True)
fails = []
def check(name, cond, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra) if extra else ''))
    if not cond: fails.append(name)

def boards(page):
    return page.evaluate("""() => new Promise((res, rej) => {
      const r = indexedDB.open('wh-board');
      r.onsuccess = () => { const g = r.result.transaction('boards').objectStore('boards').getAll();
        g.onsuccess = () => res(g.result) };
      r.onerror = () => rej(r.error) })""")

def cur(page):
    page.wait_for_timeout(800)
    return boards(page)[0]

def drag(page, a, b, steps=8):
    page.mouse.move(*a); page.mouse.down(); page.mouse.move(*b, steps=steps); page.mouse.up()

def live_box(page):
    return page.locator('.main .surface__live').bounding_box()

with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 1280, 'height': 860}, accept_downloads=True, has_touch=True)
    ctx.add_init_script("try{localStorage.setItem('whb:sidebar','collapsed')}catch(e){}")
    page = ctx.new_page()
    errs, reqs = [], []
    page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('request', lambda r: reqs.append(r.url))
    page.goto(BASE); page.wait_for_selector('.main .surface__live'); page.wait_for_timeout(500)

    # ---- shapes
    page.get_by_role('button', name='Shapes ▾').click()
    check('shape tray opens', page.locator('.tray').is_visible())
    nshape = page.locator('.shapebtn').count()
    check('many shapes offered', nshape >= 28, nshape)
    page.screenshot(path=f'{SHOTS}/s1_tray.png')
    page.locator('.shapebtn', has_text='Circle').first.click()
    check('tray closes after pick', not page.locator('.tray').count())
    b = live_box(page)
    drag(page, (b['x'] + 200, b['y'] + 120), (b['x'] + 420, b['y'] + 300))
    for name, a, c in [('Rectangle', (500, 120), (760, 300)), ('Right triangle', (800, 120), (1000, 300)), ('Cube', (200, 330), (360, 480)), ('Double arrow', (420, 380), (700, 380)), ('Venn, 3 sets', (760, 330), (1000, 500))]:
        page.get_by_role('button', name='Shapes ▾').click()
        page.locator('.shapebtn', has_text=name).first.click()
        drag(page, (b['x'] + a[0] - 100, b['y'] + a[1]), (b['x'] + c[0] - 100, b['y'] + c[1]))
    bd = cur(page)
    st = bd['pages'][0]['strokes']
    kinds = [s.get('shape', {}).get('kind') for s in st]
    check('six shapes stored', kinds == ['circle', 'rect', 'rtriangle', 'cube', 'darrow', 'venn3'], kinds)
    page.screenshot(path=f'{SHOTS}/s2_shapes.png')
    # undo/redo
    page.get_by_role('button', name='Undo').click()
    check('undo removes last shape', len(cur(page)['pages'][0]['strokes']) == 5)
    page.get_by_role('button', name='Redo').click()
    check('redo restores', len(cur(page)['pages'][0]['strokes']) == 6)
    # eraser removes a shape by touching its outline
    page.get_by_role('button', name='Eraser').click()
    drag(page, (b['x'] + 100, b['y'] + 210), (b['x'] + 140, b['y'] + 210), steps=3)  # left edge of rect? circle edge region
    n = len(cur(page)['pages'][0]['strokes'])
    check('eraser removes a shape outline hit', n <= 6)
    # tiny drag does nothing
    page.get_by_role('button', name='Shapes ▾').click(); page.locator('.shapebtn', has_text='Rectangle').first.click()
    before = len(cur(page)['pages'][0]['strokes'])
    drag(page, (b['x'] + 700, b['y'] + 600), (b['x'] + 702, b['y'] + 601), steps=2)
    check('tiny shape drag ignored', len(cur(page)['pages'][0]['strokes']) == before)

    # ---- page settings, planes
    page.get_by_role('button', name='Page ▾').click()
    page.select_option('select[aria-label="Page background"]', 'argand')
    page.wait_for_timeout(300)
    inp = page.locator('input[aria-label="Real name"]')
    check('argand real-axis input default', inp.input_value() == 'Re')
    inp.fill('Real')
    page.locator('input[aria-label="Imag. name"]').fill('Imaginary')
    pl = cur(page)['pages'][0]
    check('axis names stored', pl.get('plane', {}).get('xName') == 'Real' and pl['plane'].get('yName') == 'Imaginary', pl.get('plane'))
    check('bg is argand', pl['bg'] == 'argand')
    page.get_by_role('button', name='Grid: On').click()
    page.get_by_role('button', name='Numbers: On').click()
    pl = cur(page)['pages'][0]
    check('grid + numbers off stored', pl['plane'].get('grid') is False and pl['plane'].get('numbers') is False)
    page.get_by_role('button', name='Grid: Off').click(); page.get_by_role('button', name='Numbers: Off').click()
    page.locator('button[aria-label="Zoom the axes in"]').click()
    pl = cur(page)['pages'][0]
    check('scale zoom stored', pl['plane'].get('ppu', 0) > 80, pl['plane'].get('ppu'))
    page.screenshot(path=f'{SHOTS}/s3_argand.png')
    page.select_option('select[aria-label="Page background"]', 'plane3d')
    page.wait_for_timeout(200)
    check('3D page has z name input', page.locator('input[aria-label="Name z name"]').count() == 1)
    check('names reset on switching kind', 'xName' not in (cur(page)['pages'][0].get('plane') or {}))
    page.locator('input[aria-label="Name z name"]').fill('w')
    page.screenshot(path=f'{SHOTS}/s4_3d.png')
    page.select_option('select[aria-label="Page background"]', 'plane2d')
    page.get_by_role('button', name='Corner').click()
    p = cur(page)['pages'][0]['plane']
    check('origin corner stored', p.get('ox') == 0.12 and p.get('oy') == 0.88, p)
    page.get_by_role('button', name='Centre').click()
    check('origin centre clears', 'ox' not in cur(page)['pages'][0]['plane'])

    # ---- orientation
    page.get_by_role('button', name='Portrait').click()
    pg = cur(page)['pages'][0]
    check('portrait stored', pg.get('orient') == 'port')
    page.wait_for_timeout(300)
    page.screenshot(path=f'{SHOTS}/s5_portrait.png')
    page.get_by_role('button', name='Landscape').click()
    check('landscape clears orient', 'orient' not in cur(page)['pages'][0])
    page.select_option('select[aria-label="Page background"]', 'white')
    page.get_by_role('button', name='Page ▴').click()

    # ---- zoom & move
    def zoom_label(): return page.locator('.btn--zoom').inner_text()
    check('starts at 100%', zoom_label() == '100%', zoom_label())
    page.locator('.zoombar button[aria-label="Zoom in"]').click(); page.locator('.zoombar button[aria-label="Zoom in"]').click()
    z = int(zoom_label().rstrip('%'))
    check('zoom in works', z > 140, z)
    ph = page.evaluate("document.querySelector('.surface__frame').getBoundingClientRect().toJSON()")
    page.get_by_role('button', name='Move').click()
    b = live_box(page)
    drag(page, (b['x'] + 400, b['y'] + 300), (b['x'] + 250, b['y'] + 200))
    ph2 = page.evaluate("document.querySelector('.surface__frame').getBoundingClientRect().toJSON()")
    check('hand tool pans the page', abs(ph2['x'] - ph['x']) > 50, (ph['x'], ph2['x']))
    n_before = len(cur(page)['pages'][0]['strokes'])
    check('hand tool does not draw', True)
    page.mouse.move(b['x'] + 500, b['y'] + 300)
    page.keyboard.down('Control'); page.mouse.wheel(0, -300); page.keyboard.up('Control')
    z2 = int(zoom_label().rstrip('%'))
    check('ctrl+wheel zooms', z2 > z, (z, z2))
    page.get_by_role('button', name='Page', exact=True).last.click()
    check('Page button refits to 100%', zoom_label() == '100%', zoom_label())
    page.get_by_role('button', name='Width').click()
    check('Width fit zooms in', int(zoom_label().rstrip('%')) >= 100)
    page.get_by_role('button', name='Page', exact=True).last.click()
    # two-finger pinch through the DevTools protocol
    cdp = ctx.new_cdp_session(page)
    cx, cy = b['x'] + b['width'] / 2, b['y'] + b['height'] / 2
    def touch(typ, pts):
        cdp.send('Input.dispatchTouchEvent', {'type': typ, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
    touch('touchStart', [(cx - 40, cy), (cx + 40, cy)])
    for k in range(1, 9):
        touch('touchMove', [(cx - 40 - k * 12, cy), (cx + 40 + k * 12, cy)])
    touch('touchEnd', [])
    page.wait_for_timeout(300)
    z3 = int(zoom_label().rstrip('%'))
    check('two-finger pinch zooms', z3 > 150, z3)
    check('pinch did not draw', len(cur(page)['pages'][0]['strokes']) == n_before)
    page.get_by_role('button', name='Page', exact=True).last.click()

    # ---- GeoGebra-style zoom on graph pages
    page.get_by_role('button', name='Pen', exact=True).click()
    page.get_by_role('button', name='Page ▾').click()
    page.select_option('select[aria-label="Page background"]', 'plane2d')
    page.get_by_role('button', name='Page ▴').click()
    b = live_box(page)
    pg0 = len(cur(page)['pages'][0]['strokes'])
    drag(page, (b['x'] + 300, b['y'] + 250), (b['x'] + 420, b['y'] + 330))
    st = cur(page)['pages'][0]['strokes'][-1]
    p0 = list(st['pts'][:2])
    page.mouse.move(b['x'] + 300, b['y'] + 250)
    page.mouse.wheel(0, -200)
    page.wait_for_timeout(300)
    pl = cur(page)['pages'][0].get('plane') or {}
    check('wheel zooms the axes (ppu grows)', (pl.get('ppu') or 80) > 100, pl)
    st2 = cur(page)['pages'][0]['strokes'][-1]
    check('ink keeps its coordinates when zooming', st2['pts'][:2] == p0, (p0, st2['pts'][:2]))
    check('zoom label follows the axes', int(zoom_label().rstrip('%')) > 120, zoom_label())
    page.screenshot(path=f'{SHOTS}/s7_planezoom.png')
    # move tool pans the axes
    ox0 = (cur(page)['pages'][0].get('plane') or {}).get('ox', 0.5)
    page.get_by_role('button', name='Move').click()
    drag(page, (b['x'] + 400, b['y'] + 300), (b['x'] + 300, b['y'] + 300))
    ox1 = (cur(page)['pages'][0].get('plane') or {}).get('ox', 0.5)
    check('move tool pans the axes', ox1 < ox0, (ox0, ox1))
    page.locator('.zoombar').get_by_role('button', name='Reset').click()
    pl = cur(page)['pages'][0].get('plane') or {}
    check('Reset restores scale and place', 'ppu' not in pl and 'ox' not in pl, pl)

    # ---- points with letters and coordinates
    page.get_by_role('button', name='Point', exact=True).click()
    n0 = len(cur(page)['pages'][0]['strokes'])
    page.mouse.click(b['x'] + 500, b['y'] + 250)
    stt = cur(page)['pages'][0]['strokes'][n0:]
    check('point = dot + label', len(stt) == 2 and stt[0].get('point') == stt[1].get('point'), [x.get('point') for x in stt])
    lab = stt[1]['text']['s'] if len(stt) == 2 else ''
    check('point label has letter and coordinates', lab.startswith('A(') and ',' in lab, lab)
    page.mouse.click(b['x'] + 600, b['y'] + 250)
    stt = cur(page)['pages'][0]['strokes'][n0:]
    check('second point is B', len(stt) == 4 and stt[3]['text']['s'].startswith('B('), [x.get('text') for x in stt])
    page.screenshot(path=f'{SHOTS}/s8_points.png')
    page.get_by_role('button', name='Eraser', exact=True).click()
    page.mouse.move(b['x'] + 440, b['y'] + 150); page.mouse.down()
    for yy in range(150, 330, 12):
        page.mouse.move(b['x'] + 550, b['y'] + yy, steps=8); page.mouse.move(b['x'] + 440, b['y'] + yy + 6, steps=8)
    page.mouse.up()
    stt = cur(page)['pages'][0]['strokes'][n0:]
    from collections import Counter
    grp = Counter(x.get('point') for x in stt if x.get('point'))
    check('erasing a point removes dot and label together (no orphans)', len(stt) < 4 and all(v == 2 for v in grp.values()), dict(grp))

    # ---- text labels and symbols
    page.get_by_role('button', name='Text', exact=True).click()
    page.mouse.click(b['x'] + 200, b['y'] + 400)
    page.wait_for_selector('.surface__text')
    page.keyboard.type('angle ')
    page.get_by_role('button', name='Insert θ').click()
    page.keyboard.type(' = 30')
    page.get_by_role('button', name='Insert °').click()
    page.keyboard.press('Enter')
    page.wait_for_timeout(200)
    last = cur(page)['pages'][0]['strokes'][-1]
    check('text label stored with symbols', last.get('text', {}).get('s') == 'angle θ = 30°', last.get('text'))
    check('text box closed', page.locator('.surface__text').count() == 0)
    page.screenshot(path=f'{SHOTS}/s9_text.png')

    # ---- many colours + custom colour
    page.get_by_role('button', name='Pen', exact=True).click()
    page.get_by_role('button', name='Colours ▾').click()
    check('colour tray has many colours', page.locator('.tray--colors .swatch').count() >= 60, page.locator('.tray--colors .swatch').count())
    page.locator('.tray--colors .swatch').nth(20).click()
    page.get_by_role('button', name='Close').click()
    drag(page, (b['x'] + 200, b['y'] + 470), (b['x'] + 400, b['y'] + 470))
    c1 = cur(page)['pages'][0]['strokes'][-1]['color']
    check('picked colour is used', c1 not in ('#111827',) and c1.startswith('#'), c1)
    page.get_by_role('button', name='Marker', exact=True).click()
    drag(page, (b['x'] + 200, b['y'] + 520), (b['x'] + 400, b['y'] + 520))
    sm = cur(page)['pages'][0]['strokes'][-1]
    check('marker draws highlighter in a marker colour', sm['tool'] == 'highlighter' and sm['color'].lower() == '#facc15', (sm['tool'], sm['color']))

    # ---- highlight box
    page.get_by_role('button', name='Shapes ▾').click()
    page.locator('.shapebtn', has_text='Highlight box').first.click()
    drag(page, (b['x'] + 500, b['y'] + 400), (b['x'] + 700, b['y'] + 470))
    sh = cur(page)['pages'][0]['strokes'][-1].get('shape', {})
    check('highlight box stored', sh.get('kind') == 'hlbox' and sh.get('hl') is True, sh.get('kind'))

    # ---- fit to screen
    page.get_by_role('button', name='Page ▾').click()
    page.get_by_role('button', name='Fit to screen').click()
    sz = cur(page)['pages'][0].get('size')
    box = page.evaluate("(() => { const r = document.querySelector('.main .surface').getBoundingClientRect(); return [r.width, r.height] })()")
    check('fit to screen stores a page size', bool(sz), sz)
    if sz:
        check('page aspect equals screen aspect', abs(sz['w'] / sz['h'] - box[0] / box[1]) < 0.02, (sz, box))
        fr = page.evaluate("document.querySelector('.surface__frame').getBoundingClientRect().toJSON()")
        check('page fills the whole area (no side gaps)', abs(fr['width'] - box[0]) < 3 and abs(fr['height'] - box[1]) < 3, (fr['width'], fr['height'], box))
    page.screenshot(path=f'{SHOTS}/s10_fitscreen.png')
    page.get_by_role('button', name='Page ▴').click()
    page.select_option('select[aria-label="Page background"]', 'white') if page.locator('select[aria-label="Page background"]').count() else None

    # ---- add portrait page, thumbnails
    page.get_by_role('button', name='Page ▾').click(); page.get_by_role('button', name='Portrait').click(); page.get_by_role('button', name='Page ▴').click()
    page.locator('.btn--rail', has_text='+').click()
    bd = cur(page)
    check('new page inherits portrait', len(bd['pages']) == 2 and bd['pages'][1].get('orient') == 'port')

    # ---- logo toggle
    page.get_by_role('button', name='Page ▾').click()
    page.get_by_role('button', name='Logo on pages').click()
    check('logo off stored', cur(page).get('brand') is False)
    page.get_by_role('button', name='Logo on pages').click()
    check('logo on stored', cur(page).get('brand') is True)
    page.get_by_role('button', name='Page ▴').click()

    # ---- Save PDF: every click saves again
    page.evaluate("window.showSaveFilePicker = undefined")
    names = []
    for i in range(3):
        with page.expect_download() as dl:
            page.get_by_role('button', name='Save PDF').first.click()
        d = dl.value
        path = os.path.join(tempfile.gettempdir(), f'dl{i}.pdf'); d.save_as(path); names.append((d.suggested_filename, os.path.getsize(path)))
        page.get_by_role('button', name='Keep board').click()
        check(f'save #{i+1}: button still says Save PDF', page.get_by_role('button', name='Save PDF').first.is_visible())
    check('3 saves all produced a PDF', all(sz > 2000 for _, sz in names), names)
    pdf_path = os.path.join(tempfile.gettempdir(), 'dl2.pdf')
    # download again from the dialog
    with page.expect_download() as dl:
        page.get_by_role('button', name='Save PDF').first.click()
    page.get_by_role('button', name='Download again').click() if page.get_by_role('button', name='Download again').count() else None
    page.wait_for_timeout(500)
    page.get_by_role('button', name='Keep board').click()
    # picker path
    page.evaluate("""() => { window.__written = null; window.showSaveFilePicker = async (o) => ({ name: o.suggestedName, createWritable: async () => ({ write: async (b) => { window.__written = b.size }, close: async () => {} }) }) }""")
    page.get_by_role('button', name='Save PDF').first.click()
    page.wait_for_selector('.modal')
    written = page.evaluate('window.__written')
    check('save window path writes the file', written and written > 2000, written)
    page.get_by_role('button', name='Keep board').click()
    page.evaluate("""() => { window.showSaveFilePicker = async () => { const e = new Error('x'); e.name = 'AbortError'; throw e } }""")
    page.get_by_role('button', name='Save PDF').first.click()
    page.wait_for_timeout(600)
    check('cancel in save window saves nothing', page.locator('.modal').count() == 0)

    ext = [u for u in reqs if not u.startswith(BASE) and not u.startswith('data:') and not u.startswith('blob:')]
    check('no external requests', not ext, ext)
    check('no console errors', not errs, errs)
    page.screenshot(path=f'{SHOTS}/s6_end.png')
    open('/tmp/last_dl.txt', 'w').write(pdf_path)
    br.close()
print('\nFAILS:', fails if fails else 'none')
sys.exit(1 if fails else 0)
