"""Check a static production build. Run python3 docs/audit-2026-12-17/seo.py [dist]."""
import json
import sys
import xml.etree.ElementTree as ET
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.robotparser import RobotFileParser

from PIL import Image
from playwright.sync_api import expect, sync_playwright

SITE = 'https://lct.fromakira.cn/'
MIRROR = '/se-diagram-generator'
PAGES = {
    '': 'usecase', 'use-case-diagram/': 'usecase', 'function-structure-diagram/': 'structure',
    'flowchart/': 'flowchart', 'entity-attribute-diagram/': 'entity', 'er-diagram/': 'er',
    'sequence-diagram/': 'sequence', 'class-diagram/': 'class', 'activity-diagram/': 'activity',
    'deployment-diagram/': 'deployment',
}


class StaticBuild(SimpleHTTPRequestHandler):
    # Both deployments use the same files. Missing pages must produce real 404s.
    def translate_path(self, path):
        return super().translate_path(path.removeprefix(MIRROR))

    def log_message(self, *args):
        pass


def check_discovery(root):
    expected = {path + 'index.html' for path in PAGES} | {'404.html', 'license/index.html'}
    assert {file.relative_to(root).as_posix() for file in root.rglob('*.html')} == expected
    error_page = (root / '404.html').read_text(encoding='utf-8')
    assert 'noindex' in error_page and '页面不存在' in error_page
    legal = (root / 'license/index.html').read_text(encoding='utf-8')
    assert 'noindex' in legal and '禁止未经授权的商业使用' in legal and '用户输入与导出物' in legal
    with Image.open(root / 'share.png') as image:
        assert image.format == 'PNG' and image.size == (1200, 630)
        image.verify()
    robots = RobotFileParser()
    robots.parse((root / 'robots.txt').read_text(encoding='utf-8').splitlines())
    assert SITE + 'sitemap.xml' in (robots.site_maps() or []), 'Missing production sitemap in robots.txt'
    tree = ET.parse(root / 'sitemap.xml')
    urls = [node.text for node in tree.findall('sm:url/sm:loc', {'sm': 'http://www.sitemaps.org/schemas/sitemap/0.9'})]
    assert sorted(urls) == sorted(SITE + path for path in PAGES), urls
    for url in urls:
        for bot in ('Googlebot', 'Bingbot', 'Baiduspider'):
            assert robots.can_fetch(bot, url), (bot, url)


def metadata(page, path):
    def single(selector, attribute=None):
        item = page.locator(selector)
        assert item.count() == 1, (page.url, selector, item.count())
        value = item.get_attribute(attribute) if attribute else item.text_content()
        assert value and value.strip(), (page.url, selector)
        return value.strip()

    assert single('link[rel="canonical"]', 'href') == single('meta[property="og:url"]', 'content') == SITE + path, page.url
    assert single('meta[property="og:image"]', 'content') == single('meta[name="twitter:image"]', 'content') == SITE + 'share.png'
    for meta in page.locator('meta[name="robots" i], meta[name="googlebot" i]').all():
        assert not {'noindex', 'none'} & set(meta.get_attribute('content').lower().replace(',', ' ').split()), page.url
    schema = json.loads(single('script[type="application/ld+json"]'))
    webpage, = (item for item in schema['@graph'] if item['@type'] == 'WebPage')
    assert webpage['url'] == SITE + path, page.url
    heading = single('h1')
    assert len(page.locator('#guide').text_content()) > len(heading), page.url
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Horizontal overflow at ' + page.url
    title, description = single('head title'), single('meta[name="description"]', 'content')
    assert (webpage['name'], webpage['description']) == (title, description), page.url
    return title, description, heading


def check_site(browser, base):
    errors = []

    def intercept(route):
        url = route.request.url
        if url.startswith(base):
            return route.continue_()
        if url.startswith('http://127.0.0.1:'):
            errors.append('Request escaped deployment path: ' + url)
        route.abort()

    def open_page(scripts):
        page = browser.new_page(java_script_enabled=scripts, viewport={'width': 390, 'height': 844},
                                locale='zh-CN', service_workers='block')
        page.route('**/*', intercept)
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.on('response', lambda r: errors.append((r.status, r.url)) if r.status >= 400 else None)
        page.set_default_timeout(10000)
        return page

    page = open_page(False)
    assert page.goto(base + 'license/').status == 200
    assert page.locator('a').last.evaluate('a => a.href') == base + 'third-party-licenses.txt'
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    content = {}
    for path in PAGES:
        response = page.goto(base + path)
        assert response.status == 200 and page.url == base + path, page.url
        content[path] = metadata(page, path)
        assert page.locator('link[rel="license"]').evaluate('a => a.href') == base + 'license/'
        expect(page.locator('#guide h1')).to_be_visible()
        hrefs = page.locator('#guide a[href]').evaluate_all('links => links.map(a => a.href.split("#")[0])')
        linked = {p for p in PAGES if base + p in hrefs}
        assert set(PAGES) - {path} <= linked, ('Unlinked pages', page.url, set(PAGES) - linked)
        if path:
            image = page.locator('#guide figure img')
            assert image.get_attribute('alt') and image.evaluate('img => img.naturalWidth > 0'), page.url
    for column in zip(*content.values()):
        assert len(set(column)) == len(PAGES), ('Duplicate page metadata', column)
    page.close()
    assert not errors, errors
    print('PASS static HTML, guide links and unique search metadata on all 10 pages', base)

    page = open_page(True)
    opener = page.get_by_role('button', name='绘图指南', exact=True)
    dialog = page.get_by_role('dialog', name='绘图指南', exact=True)
    guide = dialog.locator('#guide')

    def check_guide(path):
        expect(dialog).to_be_visible()
        expect(guide.locator('h1')).to_have_text(content[path][2])
        expect(guide.locator('h1')).to_be_in_viewport()
        assert guide.evaluate('el => el.scrollTop === 0 && el.scrollWidth <= el.clientWidth')
        assert page.evaluate('scrollY === 0 && document.documentElement.scrollHeight <= innerHeight')

    def check_editor(path):
        expect(page).to_have_url(base + path)
        expect(page.locator('#guide')).to_be_hidden()
        assert page.evaluate('scrollY === 0 && document.documentElement.scrollHeight <= innerHeight')
        expect(page.locator('a[role="tab"][aria-selected="true"]')).to_have_id('diagram-' + PAGES[path])
        expect(page).to_have_title(content[path][0])
        assert page.locator('link[rel="license"]').evaluate('a => a.href') == base + 'license/'
        # Wait for lazy chunks and, for ER diagrams, the layout worker.
        shape = '.react-flow__node' if PAGES[path] in ('usecase', 'entity') else 'svg text'
        page.locator('.canvas-content ' + shape).first.wait_for(timeout=32000)
        assert metadata(page, path) == content[path], ('Rendered page differs from static HTML', page.url)
        links = page.locator('a[role="tab"]').evaluate_all('tabs => tabs.map(a => a.href)')
        assert set(links) == {base + key for key in PAGES if key}, (page.url, links)

    page.goto(base + 'er-diagram/#guide')
    check_guide('er-diagram/')
    dialog.get_by_role('button', name='关闭').click()
    check_editor('er-diagram/')
    opener.click()
    check_guide('er-diagram/')
    guide.evaluate('el => { el.scrollTop = el.scrollHeight }')
    assert guide.evaluate('el => el.scrollTop > 0')
    expect(dialog.get_by_role('button', name='关闭')).to_be_in_viewport()
    page.mouse.move(190, 480)
    page.mouse.wheel(0, 1800)
    guide.locator('a[href$="/flowchart/#guide"]').click()
    check_guide('flowchart/')
    page.keyboard.press('?')
    expect(page.locator('dialog[open]')).to_have_count(1)
    page.keyboard.press('Escape')
    check_editor('er-diagram/')
    page.go_forward()
    check_guide('flowchart/')
    page.go_back()
    check_editor('er-diagram/')
    page.locator('#diagram-flowchart').click()
    check_editor('flowchart/')
    page.reload()
    check_editor('flowchart/')
    page.go_back()
    check_editor('er-diagram/')
    page.go_forward()
    check_editor('flowchart/')
    page.set_viewport_size({'width': 1280, 'height': 900})
    page.goto(base)
    check_editor('')
    role = page.get_by_role('textbox', name='角色', exact=True).first
    role.fill('未应用的角色')
    opener.click()
    check_guide('')
    guide.locator('a[href$="/er-diagram/#guide"]').click()
    check_guide('er-diagram/')
    page.set_viewport_size({'width': 765, 'height': 410})
    guide.evaluate('el => { el.scrollTop = el.scrollHeight }')
    assert guide.evaluate('el => el.scrollTop > 0')
    expect(dialog.get_by_role('button', name='关闭')).to_be_in_viewport()
    page.set_viewport_size({'width': 1280, 'height': 900})
    guide.get_by_role('link', name='全部指南').click()
    check_guide('')
    page.mouse.click(2, 2)
    check_editor('')
    assert role.input_value() == '未应用的角色'
    for path, key in PAGES.items():
        if path:
            page.locator('#diagram-' + key).click()
            check_editor(path)
    page.close()
    assert not errors, errors
    print('PASS direct loading, links, history, refresh and editor assets', base)


if __name__ == '__main__':
    directory = Path(sys.argv[1] if len(sys.argv) > 1 else 'dist').resolve()
    check_discovery(directory)
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(StaticBuild, directory=str(directory))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as pw:
            chromium = pw.chromium.launch()
            for prefix in ('', MIRROR):
                check_site(chromium, f'http://127.0.0.1:{server.server_port}{prefix}/')
            chromium.close()
        server.shutdown()
