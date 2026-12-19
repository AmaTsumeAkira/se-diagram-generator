"""Exercise the actual Vite build without the API server, GPU, or any network services."""
import re
import threading
import time
import xml.etree.ElementTree as ET
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

from playwright.sync_api import sync_playwright, expect

DIST = Path(__file__).resolve().parent.parent / 'dist'
SQL = """CREATE TABLE users (id INT PRIMARY KEY);
CREATE TABLE outbox (id INT PRIMARY KEY,
    ref_id INT COMMENT '寄件方', contact_id INT COMMENT '打款方',
    FOREIGN KEY (ref_id) REFERENCES users(id));"""


class Static(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if self.path.endswith('?stall'):
            # Simulate a connection that stalls until the client cancels it.
            self.connection.settimeout(4)
            try:
                self.connection.recv(1)
            except (TimeoutError, ConnectionError):
                pass
            return
        try:
            super().do_GET()
        except (BrokenPipeError, ConnectionResetError):
            # Page reload or abort during a static asset transfer.
            pass


def exercise(browser, scenario):
    ctx = browser.new_context(viewport={'width': 1276, 'height': 889}, service_workers='block')
    page = ctx.new_page()
    page.set_default_timeout(8000)
    errors, requests, uploads = [], [], []
    page.on('pageerror', lambda err: errors.append(str(err)))

    def route(r):
        req = r.request
        wire = unquote(req.url + (req.post_data or ''))
        if any(fragment in wire for fragment in ('CREATE TABLE', 'outbox', 'contact_id', '寄件方', '打款方')):
            uploads.append(req.url)
            return r.abort()
        # Block the site's pre-existing page counter too. It must contain no schema text.
        if req.url.startswith('https://events.vercount.one/'):
            return r.abort()
        if req.method != 'GET' or '/api/' in req.url:
            uploads.append(req.url)
            return r.abort()
        if not req.url.startswith(base):
            return r.abort()
        if re.search(r'/roles-[\w-]+\.json', req.url):
            requests.append(req.url)
            if len(requests) == 1:
                if scenario == 'missing':
                    return r.fulfill(status=404, body='gone')
                if scenario == 'invalid':
                    return r.fulfill(content_type='application/json', body='{"version":1,"weights":{}}')
                if scenario == 'timeout':
                    return r.continue_(url=req.url + '?stall')
        return r.continue_()

    ctx.route('**/*', route)
    page.goto(base + 'er-diagram/')
    toggle = page.get_by_role('button', name='本地模型', exact=True)
    expect(toggle).to_have_attribute('aria-pressed', 'true')
    text = page.locator('.er-code')
    generate = page.get_by_role('button', name='生成 ER 图', exact=True)
    labels = page.locator('#er-relation-list .er-name input')
    offer = page.locator('.er-suggestions')
    assert not requests
    if scenario == 'off':
        toggle.click()
        page.reload()
        expect(toggle).to_have_attribute('aria-pressed', 'false')
    text.fill(SQL)
    start = time.monotonic()
    generate.click()
    if scenario in ('missing', 'invalid', 'timeout', 'off'):
        expect(labels.first).to_have_value('关联', timeout=4500)
        expect(offer).to_have_count(0)
        expect(page.locator('.canvas-content svg text').filter(has_text='关联').first).to_be_visible()
        fallback = page.get_by_text('关系模型暂不可用', exact=False)
        if scenario == 'off':
            assert not requests
            expect(fallback).to_have_count(0)
            toggle.click()
        else:
            expect(fallback).to_be_visible()
            if scenario == 'timeout':
                assert 1.3 < time.monotonic() - start < 4.5
        generate.click()
    expect(labels.first).to_have_value('发送')
    expect(offer).to_be_visible()
    expect(offer).to_contain_text('支付')
    expect(offer).to_contain_text('本地模型')
    expect(offer.locator('input')).not_to_be_checked()
    expect(labels).to_have_count(1)
    moved = scenario == 'ok' and browser.browser_type.name == 'chromium'
    if moved:
        page.get_by_role('button', name='字段环绕', exact=True).click()
        rect = page.locator('g[data-er-id="ent_outbox"] rect').bounding_box()
        x, y = rect['x'] + rect['width'] / 2, rect['y'] + rect['height'] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x - 22, y + 37, steps=6)
        page.mouse.up()
        expect(page.get_by_role('button', name='恢复自动布局')).to_be_enabled()
        expect(offer).to_be_visible()
    if scenario == 'ok':
        page.set_viewport_size({'width': 390, 'height': 844})
        page.get_by_role('button', name='编辑图表', exact=True).click()
        expect(text).to_be_visible()
        assert page.locator('.er-import').evaluate('e => e.scrollWidth <= e.clientWidth')
    offer.locator('input').check()
    page.get_by_role('button', name='添加已选关系（1）', exact=True).click()
    for name in ('发送', '支付'):
        expect(page.locator('.canvas-content svg text').filter(has_text=re.compile('^' + name + '$')).first).to_be_visible(timeout=30000)
    if moved:
        expect(page.get_by_role('button', name='恢复自动布局')).to_be_enabled()
        expect(page.locator('g[data-er-id="ent_outbox"] ellipse[stroke-dasharray]')).to_have_count(2)
    assert len(requests) == (1 if scenario in ('off', 'ok') else 2)
    assert not errors and not uploads, (errors, uploads)
    print('PASS', browser.browser_type.name, scenario, 'model requests', len(requests), flush=True)
    ctx.close()


def routing(browser):
    # A high-degree hub with two cycles. Both layouts must export the same ten links.
    sql = (DIST.parent / 'docs/fixtures/er-local-model.sql').read_text(encoding='utf-8')
    ctx = browser.new_context(viewport={'width': 1276, 'height': 889}, service_workers='block')
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) and r.request.method == 'GET' else r.abort())
    page = ctx.new_page()
    page.set_default_timeout(8000)
    page.goto(base + 'er-diagram/')
    toggle = page.get_by_role('button', name='本地模型', exact=True)
    page.locator('.er-code').fill(sql)
    page.get_by_role('button', name='生成 ER 图', exact=True).click()
    for n, bends in enumerate([4, 6, 4]):
        if n:
            toggle.click()
        lines = page.locator('.canvas-content svg path[stroke="#000"]')
        expect(lines).to_have_count(10)
        page.wait_for_function("""n => Array.from(document.querySelectorAll('.canvas-content svg path[stroke="#000"]'))
            .reduce((a,p) => a + p.getAttribute('d').split('L').length - 2, 0) === n""", arg=bends)
        paths = lines.evaluate_all("paths => paths.map(p => p.getAttribute('d'))")
        for d in paths:
            coords = [tuple(map(float, p.split())) for p in d[1:].split('L')]
            assert all(x == a or y == b for (x, y), (a, b) in zip(coords, coords[1:]))
        page.get_by_role('button', name='导出图片', exact=True).click()
        with page.expect_download() as out:
            page.get_by_role('button', name='下载全图 SVG', exact=True).click()
        svg = ET.parse(out.value.path())
        assert [p.get('d') for p in svg.findall('.//{*}path[@stroke="#000"]')] == paths
        page.keyboard.press('Escape')
    print('PASS grid model on/off/on, 4/6/4 bends, orthogonal SVG identical to preview', flush=True)
    # Interrupt the real search after its first validated result, before its
    # final reply. A partial result must be marked and remain exportable.
    page.evaluate("""() => {
        const NativeWorker = window.Worker
        window.Worker = class extends NativeWorker {
            set onmessage(handler) {
                super.onmessage = event => {
                    handler(event)
                    if (event.data.candidate) {
                        window.Worker = NativeWorker
                        handler({data: {error: 'Interrupted'}})
                    }
                }
            }
        }
    }""")
    page.locator('.er-code').fill(sql.replace('物业公司', '社区物业公司'))
    page.get_by_role('button', name='生成 ER 图', exact=True).click()
    expect(page.get_by_text('已保留通过几何检查的最佳候选布局', exact=False)).to_be_visible()
    expect(page.locator('.canvas-content svg text').filter(has_text='社区物业公司')).to_be_visible()
    expect(lines).to_have_count(10)
    partial = lines.evaluate_all("paths => paths.map(p => p.getAttribute('d'))")
    page.get_by_role('button', name='导出图片', exact=True).click()
    with page.expect_download() as out:
        page.get_by_role('button', name='下载全图 SVG', exact=True).click()
    assert [p.get('d') for p in ET.parse(out.value.path()).findall('.//{*}path[@stroke="#000"]')] == partial
    page.keyboard.press('Escape')
    print('PASS interrupted worker preserves validated preview and exported SVG', flush=True)
    # Force a fresh layout, bypassing both in-memory caches. The browser must
    # still be able to draw and export when the whole worker is unavailable.
    page.route('**/erLayout.worker-*.js', lambda r: r.abort())
    page.locator('.er-code').fill(sql.replace('物业公司', '园区物业公司'))
    page.get_by_role('button', name='生成 ER 图', exact=True).click()
    expect(page.get_by_text('自动布局未完成，已使用原有布局。', exact=True)).to_be_visible()
    expect(page.locator('.canvas-content svg polygon')).to_have_count(10)
    expect(page.locator('.canvas-content svg text').filter(has_text='园区物业公司')).to_be_visible()
    page.get_by_role('button', name='导出图片', exact=True).click()
    with page.expect_download() as out:
        page.get_by_role('button', name='下载全图 SVG', exact=True).click()
    assert len(ET.parse(out.value.path()).findall('.//{*}polygon')) == 10
    print('PASS worker blocked, fallback drawing and export retain all 10 relationships', flush=True)
    ctx.close()


if __name__ == '__main__':
    assert (DIST / 'er-diagram/index.html').exists(), 'run npm run build first'
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Static, directory=DIST)) as server, sync_playwright() as p:
        base = 'http://127.0.0.1:%d/' % server.server_port
        threading.Thread(target=server.serve_forever, daemon=True).start()
        for engine in [p.chromium, p.webkit, p.firefox]:
            browser = engine.launch()
            if engine == p.chromium:
                routing(browser)
            for case in (['ok', 'off', 'missing', 'invalid', 'timeout'] if engine == p.chromium else ['ok', 'missing']):
                exercise(browser, case)
            browser.close()
        server.shutdown()
