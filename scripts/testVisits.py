"""Serve the production files on two simulated origins. Never send a real analytics hit."""
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parent.parent / 'dist'
COUNTER = 'https://events.vercount.one/api/v2/log'
PRIMARY = 'https://lct.fromakira.cn/'
MIRROR = 'https://amatsumeakira.github.io/se-diagram-generator/'


def exercise(browser, base):
    context = browser.new_context(viewport={'width': 1276, 'height': 889}, service_workers='block')
    calls, errors, pending = [], [], []
    marker = 'vercount_uv_' + urlsplit(base).hostname.replace('.', '_')
    mode = 'ok'
    if base == MIRROR:
        # Verify continuity for returning visitors with the previous SDK's cookie.
        context.add_cookies([{'url': base, 'name': marker, 'value': '1'}])

    def respond(route, n):
        counters = {'site_pv': 1000000 + n, 'site_uv': 800000, 'page_pv': 400 + n}
        route.fulfill(json={'status': 'success', 'message': 'Data updated successfully', 'data': counters},
                      headers={'Access-Control-Allow-Origin': '*'})

    def handle(route):
        req = route.request
        if req.url == COUNTER and req.method == 'POST':
            calls.append(req.post_data_json)
            if any(key in req.headers for key in ('cookie', 'referer', 'authorization')):
                errors.append('unexpected counter headers')
            if mode == 'hold':
                pending.append(route)
                return
            if mode == 'invalid':
                return route.fulfill(json={'status': 'success', 'data': {'site_pv': 1, 'page_pv': -9, 'site_uv': 'bad'}},
                                     headers={'Access-Control-Allow-Origin': '*'})
            if mode == 'rejected':
                return route.fulfill(json={'status': 'error', 'data': {'site_pv': 1, 'page_pv': 1, 'site_uv': 1}},
                                     headers={'Access-Control-Allow-Origin': '*'})
            if mode == 'down':
                return route.fulfill(status=503, body='unavailable', headers={'Access-Control-Allow-Origin': '*'})
            if mode == 'offline':
                return route.abort()
            return respond(route, len(calls))
        if req.url.startswith(base) and req.method == 'GET':
            path = DIST / urlsplit(req.url[len(base):]).path
            if path.is_dir():
                path /= 'index.html'
            if path.is_file() and DIST in path.resolve().parents:
                return route.fulfill(path=path)
        errors.append((req.url, req.method))
        return route.abort()

    context.route('**/*', handle)
    page = context.new_page()
    page.set_default_timeout(8000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    footer = page.locator('.editor-footer')

    def check(n, path, new=False):
        expect(footer).to_contain_text('全站浏览量 ' + str(1000000 + n))
        expect(footer).to_contain_text('本页浏览 ' + str(400 + n))
        expect(footer).to_contain_text('独立访客 800000')
        assert calls[-1] == {'url': base + path, 'isNewUv': new}, calls

    page.goto(base + 'er-diagram/?token=PRIVATE#sql=PRIVATE')
    check(1, 'er-diagram/', base == PRIMARY)
    assert len(calls) == 1
    assert any(c['name'] == marker and c['value'] == '1' for c in context.cookies())
    assert footer.get_by_role('link', name='非商用许可').evaluate('a => a.href') == base + 'license/'
    page.locator('.er-code').fill('CREATE TABLE project_secret (id INT);')
    page.get_by_role('button', name='绘图指南', exact=True).click()
    page.keyboard.press('Escape')
    expect(page.locator('dialog[open]')).to_have_count(0)
    page.locator('#diagram-flowchart').click()
    check(2, 'flowchart/')
    mode = 'down'
    page.go_back()
    page.wait_for_url(base + 'er-diagram/**')
    expect(footer).to_contain_text('上次统计')
    check(1, 'er-diagram/')
    assert len(calls) == 3
    mode = 'ok'
    page.reload()
    check(4, 'er-diagram/')
    expect(footer).not_to_contain_text('上次统计')
    assert len(calls) == 4
    mode = 'invalid'
    with page.expect_response(COUNTER):
        page.locator('#diagram-class').click()
    expect(footer).to_be_visible()
    expect(footer).not_to_contain_text('本页浏览')
    assert len(calls) == 5 and '上次统计' not in footer.inner_text()
    mode = 'ok'
    page.locator('a.brand').click()
    check(6, '')
    # Same editor type on home and on the use-case URL still represents two page views.
    page.locator('#diagram-usecase').click()
    check(7, 'use-case-diagram/')
    mode = 'hold'
    with page.expect_request(COUNTER):
        page.locator('#diagram-er').click()
    expect(page.locator('.editor-panel')).to_have_attribute('data-diagram', 'er')
    assert pending
    mode = 'ok'
    page.locator('#diagram-flowchart').click()
    check(9, 'flowchart/')
    with page.expect_response(COUNTER):
        respond(pending.pop(), 8)
    page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    check(9, 'flowchart/')
    assert len(calls) == 9
    # A different page without cache must remain usable on network failure.
    mode = 'offline'
    page.locator('#diagram-entity').click()
    expect(footer).to_be_visible()
    expect(footer).not_to_contain_text('全站浏览量')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.locator('.app-actions summary').click()
    expect(page.locator('.app-actions a[href$="/license/"]')).to_be_visible()
    page.keyboard.press('Escape')
    page.get_by_role('button', name='编辑图表', exact=True).click()
    expect(footer.get_by_role('link', name='非商用许可')).to_be_visible()
    assert footer.evaluate('e => e.scrollWidth <= e.clientWidth')
    assert len(calls) == 10 and not errors, (calls, errors)
    if base == PRIMARY:
        # A rejected first hit must not consume the UV. After success, a page can
        # deduplicate tab changes even when persistent storage is disabled.
        page.add_init_script("""
            const blocked = () => { throw new DOMException('Disabled', 'SecurityError') }
            Object.defineProperty(window, 'localStorage', {get: blocked})
            Object.defineProperty(document, 'cookie', {get: blocked, set: blocked})
            Object.defineProperty(window, 'cookieStore', {get: blocked})
            Object.defineProperty(navigator, 'locks', {get: blocked})
        """)
        page.set_viewport_size({'width': 1276, 'height': 889})
        mode = 'rejected'
        with page.expect_response(COUNTER):
            page.goto(base)
        expect(footer).to_be_visible()
        expect(footer).not_to_contain_text('全站浏览量')
        assert calls[-1] == {'url': base, 'isNewUv': True}
        mode = 'ok'
        page.locator('#diagram-flowchart').click()
        check(12, 'flowchart/', True)
        page.locator('#diagram-er').click()
        check(13, 'er-diagram/')
        assert len(calls) == 13 and not errors, (calls, errors)

        # Hold the first response until the other tab has also loaded. Both page views
        # should count, but the second tab must observe the first one's UV marker.
        context.clear_cookies()
        first = context.new_page()
        second = context.new_page()
        mode = 'hold'
        with first.expect_request(COUNTER):
            first.goto(base + 'sequence-diagram/')
        expect(first.locator('.editor-footer')).to_be_visible()
        mode = 'ok'
        second.goto(base + 'activity-diagram/')
        expect(second.locator('.editor-footer')).to_be_visible()
        respond(pending.pop(), 14)
        expect(second.locator('.editor-footer')).to_contain_text('全站浏览量 1000015')
        assert calls[13:] == [
            {'url': base + 'sequence-diagram/', 'isNewUv': True},
            {'url': base + 'activity-diagram/', 'isNewUv': False},
        ], calls[13:]
        assert not errors
    context.close()
    print('PASS', browser.browser_type.name, base, 'PV, UV, cache, navigation, failures and license', flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        for engine in sys.argv[1:] or ['chromium']:
            instance = getattr(pw, engine).launch()
            for root in (PRIMARY, MIRROR):
                exercise(instance, root)
            instance.close()
