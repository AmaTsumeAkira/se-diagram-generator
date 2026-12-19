"""Exercise text import, warnings, review and re-export in an isolated production build."""
import argparse
import json
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
BASE = 'https://imports.test/'
CASES = {
    'usecase': {'quick': r'"Property Manager" "Report issue" "Open \"records\"" "查看 用户"' + '\n业主 提交报修'},
    'structure': {'quick': '"Repair Center"\n"Service Desk" "Open case" "Close ticket"'},
    'entity': {'quick': '"Repair Order" "Owner Name" "Order ID" "申请内容"'},
    'sequence': {'mermaid': 'sequenceDiagram\nactor U as 业主\nparticipant S as 平台\nU->>S: 申请\nalt 已受理\nS-->>U: 工单号\nelse 重复\nS-->>U: 已登记\nend'},
    'deployment': {'mermaid': 'graph TD\nsubgraph 内网\n服务[API] -->|SQL| 库[(MySQL)]\nend'},
    'class': {'mermaid': 'classDiagram\nclass A["Admin User"] {+String name; +run()}\nA "1" --> "*" T : owns'},
    'activity': {'mermaid': 'graph TD; A["A; B"] --> 结果[结束]'},
    'flowchart': {'mermaid': 'flowchart TD\nA[开始] --> B[申请]\nB --> C{正确?}\nC -- 否 --> B\nC -- 是 --> D[结束]'},
}


def expected_output():
    """Compare the actual exported file to the API, including IDs, edge labels and node data."""
    generate = """
        import { render } from './api/engine.ts'
        import { readFileSync } from 'node:fs'
        const cases = JSON.parse(readFileSync(0, 'utf8'))
        const expected = {}
        for (const [type, input] of Object.entries(cases)) {
          const {data, warnings} = await render({ type, ...input, format: 'json' })
          expected[type] = { file: JSON.parse(data.toString())[type], warnings }
        }
        process.stdout.write(JSON.stringify(expected))
    """
    result = subprocess.run(['node', '--import', 'tsx', '--input-type=module', '-e', generate], cwd=ROOT,
                            input=json.dumps(CASES), text=True, stdout=subprocess.PIPE, check=True)
    return json.loads(result.stdout)


def exercise(browser, dist, expected):
    ctx = browser.new_context(viewport={'width': 1350, 'height': 882}, locale='zh-CN', service_workers='block')

    def route(request):
        url = urlsplit(request.request.url)
        if url.netloc == 'imports.test':
            path = (dist / url.path.lstrip('/')).resolve()
            if path.is_dir():
                path /= 'index.html'
            if path.is_relative_to(dist) and path.is_file():
                return request.fulfill(path=path)
        return request.abort()

    ctx.route('**/*', route)
    page = ctx.new_page()
    page.set_default_timeout(12000)
    errors, messages = [], []
    accept = False

    def warn(dialog):
        messages.append(dialog.message)
        if accept:
            dialog.accept()
        else:
            dialog.dismiss()

    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', warn)
    page.goto(BASE)
    editor = page.locator('#editor')
    dialog = page.get_by_role('dialog')

    def activate(key):
        page.locator('#diagram-' + key).click()
        expect(page.locator('.editor-panel')).to_have_attribute('data-diagram', key)

    def upload(filename, content, warnings=(), valid=True):
        with page.expect_file_chooser() as event:
            page.locator('.import-action').click()
        event.value.set_files(dict(name=filename, buffer=content.encode(), mimeType='text/plain'))
        if valid:
            expect(dialog).to_be_visible()
            for warning in warnings:
                expect(dialog).to_contain_text(warning)
            dialog.locator('.dm-primary').click()
            expect(dialog).not_to_be_visible()

    def export():
        # Use a real pointer click. WebKit fires blur on the summary before click
        # when the menu closes too early, silently swallowing this action.
        page.locator('summary[aria-label="更多"]').click()
        page.get_by_role('button', name='导出全部数据', exact=True).click()

        def download(name):
            with page.expect_download() as event:
                page.get_by_role('button', name=name, exact=True).click()
            return event.value.path().read_text(encoding='utf-8')

        data = json.loads(download('下载 JSON'))
        markdown = download('下载快速格式 (.md)')
        page.keyboard.press('Escape')
        expect(dialog).not_to_be_visible()
        return data, markdown

    try:
        for key, case in CASES.items():
            activate(key)
            extension = '.mmd' if 'mermaid' in case else '.txt'
            upload(key + extension, next(iter(case.values())), expected[key]['warnings'])
        data, markdown = export()
        for key in CASES:
            assert data[key] == expected[key]['file'], key
        assert '"Property Manager"' in markdown
        upload('backup.md', markdown)
        page.reload()
        activate('usecase')
        assert export()[0] == data

        with page.expect_event('dialog'):
            upload('bad.md', '# 用例图\n"bad', valid=False)
        assert len(messages) == 1 and '引号' in messages[0], messages
        assert export()[0] == data

        activate('sequence')
        editor.get_by_text('导入 Mermaid', exact=True).click()
        text = CASES['sequence']['mermaid'].replace('申请', '测试提交')
        dialog.locator('textarea').fill(text)
        dialog.locator('.dm-primary').click()
        assert '第 5 行' in messages[-1], messages
        expect(dialog.locator('textarea')).to_have_value(text)
        accept = True
        dialog.locator('.dm-primary').click()
        expect(dialog).not_to_be_visible()
        editor.get_by_role('button', name='应用修改', exact=True).click()
        expect(page.locator('.canvas-content')).to_contain_text('测试提交')
        expect(page.locator('.canvas-content')).to_contain_text('[else 重复]')

        activate('usecase')
        editor.get_by_text('快速导入', exact=True).click()
        dialog.locator('textarea').fill('"Building Manager" "Update ticket"')
        dialog.locator('.dm-primary').click()
        editor.get_by_role('button', name='应用修改', exact=True).click()
        expect(page.locator('.canvas-content')).to_contain_text('Building Manager')
        expect(page.locator('.canvas-content')).to_contain_text('Update ticket')
        assert not errors, errors
    finally:
        ctx.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=Path, default=ROOT / 'dist')
    parser.add_argument('browsers', nargs='*', default=['chromium'])
    args = parser.parse_args()
    path = args.dist.resolve()
    assert (path / 'index.html').is_file(), 'Build the web app first.'
    expected = expected_output()
    with sync_playwright() as p:
        for name in args.browsers:
            browser = getattr(p, name).launch()
            try:
                exercise(browser, path, expected)
                print('PASS', name, 'eight browser/API text imports, Markdown roundtrip, warnings and cancellation', flush=True)
            finally:
                browser.close()
