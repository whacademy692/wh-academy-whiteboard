import json, sys, time, re
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4173/'
fails = []
def check(name, cond, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra) if extra else ''))
    if not cond: fails.append(name)

def strokes(page):
    return page.evaluate("""() => new Promise((res, rej) => {
      const r = indexedDB.open('wh-board');
      r.onsuccess = () => { const tx = r.result.transaction('boards'); const g = tx.objectStore('boards').getAll();
        g.onsuccess = () => res(g.result.map(b => ({title:b.title, kind:b.kind, pages:b.pages.map(p=>p.strokes.length), scratch:b.scratch.strokes.length, notes:b.notes, exportedAt:b.exportedAt, bg:b.pages.map(p=>p.bg)}))) };
      r.onerror = () => rej(r.error) })""")

def surf_box(page):
    return page.locator('.main .surface__live').bounding_box()

def stroke_with_mouse(page, pts):
    page.mouse.move(*pts[0]); page.mouse.down()
    for p in pts[1:]: page.mouse.move(*p, steps=4)
    page.mouse.up()

with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    for (w, h) in [(1024, 768), (1280, 800), (390, 800)]:
        ctx = br.new_context(viewport={'width': w, 'height': h}, accept_downloads=True, has_touch=True)
        ctx.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(status=200, content_type='text/css', body=''))
        page = ctx.new_page()
        if w != 390:
            ctx.add_init_script("try{localStorage.setItem('whb:sidebar','open')}catch(e){}")
        errs, reqs = [], []
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('request', lambda r: reqs.append(r.url))
        page.goto(BASE); page.wait_for_selector('.main .surface__live')
        page.wait_for_timeout(500)
        check(f'[{w}] loads, no console errors', not errs, errs)
        ext = [u for u in reqs if not u.startswith(BASE) and not u.startswith('https://fonts.g') and not u.startswith('data:') and not u.startswith('blob:')]
        check(f'[{w}] no external requests', not ext, ext)
        b = surf_box(page)
        check(f'[{w}] surface visible', b and b['width'] > 200, b)
        # overflow
        ov = page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
        check(f'[{w}] no horizontal overflow', not ov)
        bh = page.locator('.bar').bounding_box()['height']
        print(f'     toolbar height at {w}: {bh:.0f}px')
        small = page.evaluate("""() => [...document.querySelectorAll('button,input,select,span,p,textarea')].filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 17.5 && e.textContent.trim()).map(e=>e.className+':'+getComputedStyle(e).fontSize).slice(0,5)""")
        check(f'[{w}] no small fonts', not small, small)
        if w == 1024:
            x0, y0 = b['x'] + 100, b['y'] + 100
            stroke_with_mouse(page, [(x0, y0), (x0 + 80, y0 + 40), (x0 + 160, y0 + 10)])
            stroke_with_mouse(page, [(x0, y0 + 80), (x0 + 120, y0 + 90)])
            page.wait_for_timeout(900)
            s = strokes(page)
            check('mouse strokes saved', s and s[0]['pages'][0] == 2, s)
            # pixels drawn?
            px = page.evaluate("""() => { const c=document.querySelector('.main .surface__base'); const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let n=0; for(let i=0;i<d.length;i+=4){ if(d[i]<80&&d[i+1]<80) n++ } return n }""")
            check('ink pixels on canvas', px > 200, px)
            # undo/redo
            page.get_by_role('button', name='Undo', exact=True).click(); page.wait_for_timeout(800)
            check('undo removes stroke', strokes(page)[0]['pages'][0] == 1)
            page.get_by_role('button', name='Redo', exact=True).click(); page.wait_for_timeout(800)
            check('redo restores stroke', strokes(page)[0]['pages'][0] == 2)
            # pen via CDP, then touch must be ignored
            cdp = ctx.new_cdp_session(page)
            def pen(t, x, y, pressure=0.6):
                cdp.send('Input.dispatchMouseEvent', {'type': t, 'x': x, 'y': y, 'button': 'left' if t != 'mouseMoved' else 'none', 'buttons': 1 if t != 'mouseReleased' else 0, 'clickCount': 1 if t != 'mouseMoved' else 0, 'pointerType': 'pen', 'force': pressure})
            pen('mouseMoved', x0, y0 + 200); pen('mousePressed', x0, y0 + 200)
            for i in range(1, 8): pen('mouseMoved', x0 + i * 20, y0 + 200 + (i % 3) * 8, 0.3 + i * 0.08)
            pen('mouseReleased', x0 + 160, y0 + 200)
            page.wait_for_timeout(800)
            check('pen stroke saved', strokes(page)[0]['pages'][0] == 3, strokes(page))
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0 + 300, 'y': y0 + 100}]})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + 340, 'y': y0 + 140}]})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
            page.wait_for_timeout(800)
            check('finger ignored after pen (palm rejection)', strokes(page)[0]['pages'][0] == 3, strokes(page))
            page.get_by_role('button', name='Finger', exact=True).click()
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0 + 300, 'y': y0 + 100}]})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + 340, 'y': y0 + 140}]})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + 380, 'y': y0 + 160}]})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
            page.wait_for_timeout(800)
            check('finger draws when enabled', strokes(page)[0]['pages'][0] == 4, strokes(page))
            # eraser
            page.get_by_role('button', name='Eraser').click()
            page.get_by_role('button', name='Whole', exact=True).click()
            page.mouse.move(x0 - 10, y0 + 5); page.mouse.down(); page.mouse.move(x0 + 170, y0 + 20, steps=10); page.mouse.up()
            page.wait_for_timeout(800)
            n_after = strokes(page)[0]['pages'][0]
            check('eraser removes a stroke', n_after < 4, n_after)
            page.get_by_role('button', name='Undo', exact=True).click(); page.wait_for_timeout(800)
            check('eraser undo restores it', strokes(page)[0]['pages'][0] == 4, strokes(page))
            page.get_by_role('button', name='Pen', exact=True).click()
            # background change to blackboard switches colour
            page.get_by_role('button', name='Page ▾').click()
            page.select_option('select[aria-label="Page background"]', 'black'); page.wait_for_timeout(800)
            check('background saved', strokes(page)[0]['bg'][0] == 'black')
            page.select_option('select[aria-label="Page background"]', 'math')
            page.get_by_role('button', name='Page ▴').click()
            # side pane notes
            page.get_by_role('button', name='Notes', exact=True).first.click()
            page.fill('textarea.notes', 'Remember: Ex 2.3 Q4 uses the adjoint method')
            page.wait_for_timeout(800)
            check('notes saved', 'adjoint' in strokes(page)[0]['notes'])
            # blank window drawing
            page.get_by_role('button', name='Blank window').click()
            sb = page.locator('.pane .surface__live').bounding_box()
            cy = sb['y'] + sb['height'] / 2
            page.mouse.move(sb['x'] + 60, cy); page.mouse.down(); page.mouse.move(sb['x'] + 140, cy + 40, steps=5); page.mouse.up()
            page.wait_for_timeout(800)
            check('blank window ink saved separately', strokes(page)[0]['scratch'] == 1 and strokes(page)[0]['pages'][0] == 4, strokes(page))
            # add page
            page.get_by_role('button', name='Add page').click(); page.wait_for_timeout(600)
            check('add page', len(strokes(page)[0]['pages']) == 2)
            # collapse sidebar
            page.get_by_role('button', name='Collapse sidebar').click(); page.wait_for_timeout(300)
            wcol = page.locator('aside.side').bounding_box()['width']
            check('sidebar collapses to rail', wcol < 100, wcol)
            page.get_by_role('button', name='Open sidebar').click()
            # reload persists
            page.reload(); page.wait_for_selector('.main .surface__live'); page.wait_for_timeout(500)
            check('reload keeps board', strokes(page)[0]['pages'] == [4, 0], strokes(page))
            px = page.evaluate("""() => document.querySelectorAll('.thumb').length""")
            check('thumbnails render', px == 2, px)
            # pdf export
            page.evaluate("window.showSaveFilePicker = undefined")
            with page.expect_download() as dl:
                page.get_by_role('button', name='Save PDF').first.click()
            d = dl.value
            path = d.path()
            data = open(path, 'rb').read()
            check('pdf is a PDF', data[:5] == b'%PDF-', data[:8])
            pages = len(re.findall(rb'/Type\s*/Page[^s]', data))
            check('pdf pages (2 pages + blank window + notes = 4)', pages == 4, pages)
            check('pdf file name', d.suggested_filename.endswith('.pdf') and 'Whiteboard' in d.suggested_filename, d.suggested_filename)
            open('/tmp/board_test.pdf', 'wb').write(data)
            page.get_by_role('button', name='Keep board').click()
            check('export marks board', strokes(page)[0]['exportedAt'] is not None)
            badge = page.locator('aside .badge').inner_text()
            check('badge says saved as PDF', 'PDF saved' in badge, badge)
            # new board and delete flow
            page.get_by_role('tab', name='Boards').click()
            page.get_by_role('button', name='New board').click(); page.wait_for_timeout(600)
            page.get_by_role('tab', name='Boards').click()
            check('two boards listed', page.locator('.boardrow').count() == 2, page.locator('.boardrow').count())
            page.screenshot(path='/tmp/board_1024.png')
        else:
            page.screenshot(path=f'/tmp/board_{w}.png')
        check(f'[{w}] no console errors at end', not errs, errs)
        ctx.close()

    # default sidebar state on a 1024 tablet: collapsed rail so the board gets the room
    ctx = br.new_context(viewport={'width': 1024, 'height': 768})
    ctx.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(status=200, content_type='text/css', body=''))
    page = ctx.new_page(); page.goto(BASE); page.wait_for_selector('.main .surface__live')
    wside = page.locator('aside.side').bounding_box()['width']
    check('[1024] sidebar starts collapsed', wside < 100, wside)
    print('     toolbar height 1024 collapsed:', page.locator('.bar').bounding_box()['height'])
    page.screenshot(path='/tmp/board_1024_collapsed.png')
    ctx.close()

    # exercise mode
    ctx = br.new_context(viewport={'width': 1024, 'height': 768}, has_touch=True)
    ctx.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(status=200, content_type='text/css', body=''))
    page = ctx.new_page()
    errs = []
    reqs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('request', lambda r: reqs.append(r.url))
    page.route('https://whacademypk.com/**', lambda r: r.fulfill(status=200, content_type='text/html', body='<html><body style="font:24px sans-serif"><h1 id="t">Exercise page stub</h1><div style="height:3000px">tall</div></body></html>'))
    page.goto(BASE + '?mode=exercise'); page.wait_for_selector('.main .surface__live'); page.wait_for_timeout(800)
    fr = page.frame_locator('iframe.site')
    check('exercise: site iframe shows page', fr.locator('#t').count() == 1)
    pe = page.evaluate("getComputedStyle(document.querySelector('.surface__live')).pointerEvents")
    check('exercise: pen OFF lets page receive input', pe == 'none', pe)
    page.get_by_role('button', name='Scroll mode (pen off)').click()
    pe = page.evaluate("getComputedStyle(document.querySelector('.surface__live')).pointerEvents")
    check('exercise: pen ON captures input', pe != 'none', pe)
    b = surf_box(page)
    stroke_with_mouse(page, [(b['x'] + 80, b['y'] + 80), (b['x'] + 200, b['y'] + 120)])
    page.wait_for_timeout(800)
    s = strokes(page)
    ex = [x for x in s if x['kind'] == 'exercise']
    check('exercise: ink saved on exercise board', ex and ex[0]['pages'] == [1] and ex[0]['bg'] == ['none'], s)
    with page.expect_download() as dl:
        page.evaluate("window.showSaveFilePicker = undefined")
        page.get_by_role('button', name='Save PDF').first.click()
    data = open(dl.value.path(), 'rb').read()
    check('exercise: pdf created', data[:5] == b'%PDF-')
    page.get_by_role('button', name='Keep board').click()
    page.screenshot(path='/tmp/board_exercise.png')
    # bad src is refused
    page2 = ctx.new_page(); page2.route('**/*', lambda r: r.continue_())
    page2.goto(BASE + '?mode=exercise&src=https://evil.example.com/x'); page2.wait_for_selector('iframe.site')
    src = page2.get_attribute('iframe.site', 'src')
    check('exercise: foreign src refused', src.startswith('https://whacademypk.com/'), src)
    page.get_by_role('button', name='Icon', exact=True).click()
    check('exercise: bar can be hidden', page.locator('.bar').is_hidden() and page.get_by_role('button', name='Open the full toolbar').is_visible())
    page.get_by_role('button', name='Open the full toolbar').click()
    check('exercise: bar comes back', page.locator('.bar').is_visible())
    check('exercise: no page errors', not errs, errs)
    ctx.close(); br.close()

print('\nFAILS:', fails if fails else 'none')
sys.exit(1 if fails else 0)
