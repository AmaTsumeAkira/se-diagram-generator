"""Browser regression for editing the local, exported and restored radial ER diagram."""
import re
import threading
import xml.etree.ElementTree as ET
from functools import partial
from http.server import ThreadingHTTPServer
from playwright.sync_api import sync_playwright, expect
from testLocalModels import DIST, Static

SQL = """CREATE TABLE users(id INT PRIMARY KEY, name VARCHAR(50), age INT, email VARCHAR(80)) COMMENT='用户';
CREATE TABLE orders(id INT PRIMARY KEY, user_id INT, amount DECIMAL(10,2), status TEXT,
    FOREIGN KEY(user_id) REFERENCES users(id)) COMMENT='订单';"""


def center(el):
    rect = el.bounding_box()
    return [rect['x'] + rect['width'] / 2, rect['y'] + rect['height'] / 2]


def check(el, xy, dx=0, dy=0):
    x, y = center(el)
    assert abs(x - xy[0] - dx) < 1.3 and abs(y - xy[1] - dy) < 1.3, (x, y, xy, dx, dy)


def layout(page):
    return page.locator('.canvas-content svg').first.evaluate("""s => Array.from(
        s.querySelectorAll('rect,ellipse,polygon,line,path,text'), n =>
        [n.tagName, ...['x','y','x1','y1','x2','y2','cx','cy','points','d'].map(k => n.getAttribute(k))])""")


def drag(page, el, dx, dy, cancel=False):
    xy = center(el)
    page.mouse.move(*xy)
    page.mouse.down()
    page.mouse.move(xy[0] + dx, xy[1] + dy, steps=6)
    page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    check(el, xy, dx, dy)
    if cancel:
        page.keyboard.press('Escape')
    page.mouse.up()
    if cancel:
        check(el, xy)
    else:
        check(el, xy, dx, dy)


def exercise(browser, base):
    ctx = browser.new_context(viewport={'width': 1366, 'height': 900}, service_workers='block',
                              has_touch=browser.browser_type.name == 'chromium')
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) and r.request.method == 'GET' else r.abort())
    errors = []
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(8500)
    page.goto(base + 'er-diagram/')
    button = lambda name: page.get_by_role('button', name=name, exact=True)
    button('字段环绕').click()
    page.locator('.er-code').fill(SQL)
    button('生成 ER 图').click()
    target = 'g[data-er-id="ent_users"]'
    owner = page.locator(target + ' > rect')
    field = page.locator(target + '[data-er-field="0"] > ellipse')
    other = page.locator('g[data-er-id="ent_orders"] > rect')
    diamond = page.locator('g[data-er-id] > polygon')
    reset = button('恢复自动布局')
    expect(owner).to_be_visible()
    expect(diamond).to_have_count(1)
    expect(page.locator('.canvas-content svg ellipse')).to_have_count(8)
    expect(reset).to_be_disabled()
    original = layout(page)
    fields = page.locator('#er-entity-list textarea').first
    draft = fields.input_value() + '\nextra_col INT  '
    fields.fill(draft)
    # Moving the leftmost group changes the viewBox origin. Nothing else may jump.
    first, peer = center(field), center(other)
    drag(page, owner, -37, 26)
    check(field, first, -37, 26)
    check(other, peer)
    expect(fields).to_have_value(draft)
    expect(reset).to_be_enabled()
    moved = layout(page)
    assert original != moved
    drag(page, owner, 19, -20, cancel=True)
    assert layout(page) == moved
    initial = center(owner)
    drag(page, field, 20, -44)
    check(owner, initial)
    check(other, peer)
    adjusted = layout(page)
    assert moved != adjusted
    page.keyboard.press('Control+z')
    assert layout(page) == moved
    page.keyboard.press('Control+Shift+z')
    assert layout(page) == adjusted
    drag(page, diamond, 8, 49)
    check(owner, initial)
    saved = layout(page)
    assert saved != adjusted
    expect(fields).to_have_value(draft)
    page.wait_for_function("""() => (localStorage.getItem('diagram-editor-configs')?.match(/"attributeOffset"/g) || []).length === 3""")
    page.reload()
    expect(owner).to_be_visible()
    expect(fields).to_have_value(draft)
    assert layout(page) == saved
    for mode in ['实体直连', '表格型', '陈氏']:
        button(mode).click()
        expect(page.locator('.canvas-content svg text').filter(has_text=re.compile('^用户$')).first).to_be_visible()
        expect(page.locator('g[data-er-id]')).to_have_count(0)
        expect(reset).to_have_count(0)
    button('字段环绕').click()
    assert layout(page) == saved
    button('导出图片').click()
    expect(page.get_by_text('有未应用的修改', exact=True)).to_be_visible()
    button('导出已应用版本').click()
    with page.expect_download() as out:
        button('下载全图 SVG').click()
    raw = out.value.path().read_text(encoding='utf-8')
    assert 'data-er-' not in raw and 'attributeOffset' not in raw
    exported = [[n.tag.split('}')[-1], *[n.get(k) for k in 'x y x1 y1 x2 y2 cx cy points d'.split()]]
                for n in ET.fromstring(raw).iter() if n.tag.split('}')[-1] in ('rect', 'ellipse', 'polygon', 'line', 'path', 'text')]
    assert exported == saved
    page.keyboard.press('Escape')
    expect(fields).to_have_value(draft)
    page.once('dialog', lambda d: d.accept())
    button('放弃草稿').click()
    expect(fields).not_to_have_value(draft)
    reset.click()
    assert layout(page) == original
    expect(reset).to_be_disabled()
    page.keyboard.press('Control+z')
    assert layout(page) == saved
    reset.click()
    page.get_by_test_id('canvas-controls').locator('button').nth(2).click()
    # Panning a zoomed view must never create a position edit.
    rect = page.locator('.canvas-content').bounding_box()
    px, py = rect['x'] + 50, rect['y'] + 137
    page.mouse.move(px, py)
    page.mouse.down()
    page.mouse.move(px + 30, py - 15, steps=5)
    page.mouse.up()
    expect(reset).to_be_disabled()
    assert layout(page) == original
    peer = center(other)
    drag(page, owner, 23, -19)
    check(other, peer)
    reset.click()
    drag(page, field, 12, 18)
    button('自动重排').click()
    expect(reset).to_be_disabled()
    assert layout(page) == original
    if browser.browser_type.name == 'chromium':
        page.set_viewport_size({'width': 390, 'height': 844})
        expect(page.locator('.er-code')).not_to_be_visible()
        expect(reset).to_be_visible()
        assert reset.bounding_box()['x'] + reset.bounding_box()['width'] < page.get_by_test_id('canvas-controls').bounding_box()['x']
        cdp = ctx.new_cdp_session(page)
        def touch(action, points):
            cdp.send('Input.dispatchTouchEvent', {'type': action, 'touchPoints':
                [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(points)]})
        x, y = center(owner)
        touch('touchStart', [(x, y)])
        touch('touchMove', [(x + 16, y + 34)])
        touch('touchEnd', [])
        expect(reset).to_be_enabled()
        check(owner, (x, y), 16, 34)
        reset.click()
        x, y = center(owner)
        touch('touchStart', [(x, y)])
        touch('touchMove', [(x + 10, y + 7)])
        touch('touchStart', [(x + 10, y + 7), (x + 70, y)])
        touch('touchMove', [(x - 20, y), (x + 110, y)])
        touch('touchEnd', [])
        expect(reset).to_be_disabled()
        assert layout(page) == original
    assert not errors, errors
    ctx.close()
    print('PASS', browser.browser_type.name, 'radial drag, cancel, history, reload, export, pan and reset', flush=True)


if __name__ == '__main__':
    assert (DIST / 'er-diagram/index.html').exists(), 'run npm run build first'
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Static, directory=DIST)) as server, sync_playwright() as p:
        base = 'http://127.0.0.1:%d/' % server.server_port
        threading.Thread(target=server.serve_forever, daemon=True).start()
        for engine in [p.chromium, p.webkit, p.firefox]:
            browser = engine.launch()
            exercise(browser, base)
            browser.close()
        server.shutdown()
