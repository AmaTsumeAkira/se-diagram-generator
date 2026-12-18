"""Smoke-test a deployment with curl. Run python3 docs/audit-2026-12-17/check_http_404.py [base-url]."""
import argparse
import re
import secrets
import subprocess
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from urllib.parse import urlsplit


class Metadata(HTMLParser):
    canonical = None
    noindex = False

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == 'link' and values.get('rel') == 'canonical':
            self.canonical = values.get('href')
        if tag == 'meta' and (values.get('name') or '').lower() == 'robots':
            self.noindex |= 'noindex' in (values.get('content') or '').lower().replace(',', ' ').split()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='https://lct.fromakira.cn/')
    base = parser.parse_args().base.rstrip('/') + '/'
    address = urlsplit(base)
    if address.scheme not in ('http', 'https') or not address.hostname or address.query or address.fragment:
        parser.error('Expected an HTTP(S) base URL without query or fragment')
    print('Checking', base)
    failed = False

    def check(path, statuses, method='GET', canonical=None, error_page=False):
        nonlocal failed
        # Do not follow redirects. Redirecting a missing URL to / or /404.html must fail.
        cmd = ['curl', '--disable', '--silent', '--show-error', '--max-time', '10',
               '--write-out', '\n%{http_code}']
        if method == 'HEAD':
            cmd.append('--head')
        if canonical or error_page:
            cmd.extend(['--header', 'Accept: text/html'])
        result = subprocess.run([*cmd, base + path], stdout=subprocess.PIPE)
        body, _, status = result.stdout.rpartition(b'\n')
        code = int(status or 0)
        errors = []
        if result.returncode or code not in statuses:
            errors.append('expected HTTP ' + ' or '.join(map(str, statuses)))
        if method == 'GET' and (canonical or error_page):
            html = body.decode('utf-8', errors='replace')
            meta = Metadata()
            meta.feed(html)
            if canonical and (meta.canonical != canonical or meta.noindex):
                errors.append('expected indexable page with canonical ' + canonical)
            if error_page and (not meta.noindex or '页面不存在' not in html):
                errors.append('expected custom noindex error page')
        print('FAIL' if errors else 'PASS', method, '/' + path, code, *errors)
        failed |= bool(errors)
        return body

    try:
        tree = ET.fromstring(check('sitemap.xml', (200,)))
        urls = [(loc.text or '').strip() for loc in tree.findall('{*}url/{*}loc')]
        home = next(url for url in urls if urlsplit(url).path in ('/', address.path))
        # Use the sitemap's canonical URLs but only send requests to the chosen deployment.
        paths = [url[len(home):] for url in urls if url.startswith(home)]
        diagrams = [path for path in paths if re.fullmatch('[a-z0-9-]+/', path)]
        if not diagrams:
            raise StopIteration
    except (ET.ParseError, StopIteration):
        raise SystemExit('FAIL sitemap.xml must contain the homepage and a diagram URL')

    check('', (200,), canonical=home)
    for diagram in diagrams:
        check(diagram, (200,), canonical=home + diagram)
    check(diagrams[0], (200,), method='HEAD')
    check('404.html', (200, 404), error_page=True)
    missing = 'seo-check-' + secrets.token_hex(6)
    for path in (missing, missing + '/', missing + '/child/', diagrams[0] + missing + '?test=404'):
        check(path, (404,), error_page=True)
    check('assets/' + missing + '.js', (404,))
    check(missing, (404,), method='HEAD')
    return int(failed)


if __name__ == '__main__':
    raise SystemExit(main())
