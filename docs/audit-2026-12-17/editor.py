"""Run against npm run dev, with Python Playwright, Chromium and Pillow installed."""
import json
import os
import re
import xml.etree.ElementTree as ET
from zipfile import ZipFile
from pathlib import Path
from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

BASE = f"http://127.0.0.1:{int(os.getenv('DIAGRAM_TEST_PORT', '5173'))}/"
CUSTOM = 'https://example.invalid/custom'
OUT = Path('.tmp-audit-20261217')
KEY = 'diagram-editor-configs'
failures = []
checks = []


def check(code, ok, evidence):
    checks.append(code)
    if not ok:
        failures.append(code)
    print('PASS' if ok else 'FAIL', code, evidence)


def page(ctx):
    p = ctx.new_page()
    p.goto(BASE)
    p.get_by_role('tab').first.wait_for()
    return p


def tab(p, name):
    p.get_by_role('tab', name=name, exact=True).click()


def click(p, name):
    p.get_by_role('button', name=name, exact=True).click()


def saved(p):
    p.wait_for_timeout(550)  # Also allow the legacy mirror to follow an asynchronous save.
    return p.evaluate('key => JSON.parse(localStorage.getItem(key))', KEY) or {}


def new_session(browser):
    ctx = browser.new_context(viewport={'width': 1276, 'height': 889}, service_workers='block')
    ctx.set_default_timeout(8000)
    ctx.route('**/*', lambda r: r.continue_() if r.request.method == 'GET'
              and r.request.url.startswith(BASE) and '/api/' not in r.request.url else r.abort())
    return ctx


def png_width(p, name):
    p.wait_for_timeout(600)
    click(p, '导出图片')
    with p.expect_download() as dl:
        click(p, '下载全图 PNG')
    path = OUT / (name + '.png')
    dl.value.save_as(path)
    p.get_by_role('dialog').get_by_role('button', name='关闭', exact=True).click()
    with Image.open(path) as im:
        box = ImageChops.invert(im.convert('RGB')).getbbox()
    return box[2] - box[0] if box else 0


def run(browser):
    ctx = new_session(browser)
    p = page(ctx)
    requests = []

    def intercept(r):
        req = r.request
        requests.append((req.url, req.headers.get('authorization') == 'Bearer dummy-test',
                         'CREATE TABLE users' in (req.post_data or '')))
        r.fulfill(json={'choices': [{'message': {'content': '{}'}}]})

    # No real keys, no AI service, no external requests.
    p.route('**/api/ai/**', intercept)
    p.route(CUSTOM, intercept)
    p.evaluate("""url => {
      localStorage.setItem('diagram-ai-api-key','dummy-test')
      localStorage.setItem('diagram-ai-api-url',url)
    }""", CUSTOM)
    tab(p, '总体ER图')
    click(p, '填入示例 SQL')
    sample = p.locator('.er-code').input_value()
    click(p, '生成 ER 图')
    stored = saved(p).get('er', {}).get('nodes')
    check('U1', requests == [(CUSTOM, True, True)], requests)
    p.reload()
    tab(p, '总体ER图')
    # A cold worker can take longer than 500 ms. Wait for a rendered chart, then check its identity.
    p.locator('svg text').first.wait_for(timeout=32000)
    check('U2', stored != [] and p.locator('svg text').filter(has_text='员工主表').count() > 0,
          f'after empty AI response: stored nodes={stored}, labels after reload={p.locator("svg text").count()}')
    click(p, 'AI 解析与布局')
    p.reload()
    tab(p, '总体ER图')
    p.get_by_role('button', name='仅本地解析', exact=True).wait_for()
    requests.clear()
    # The original input is now restored; a template must not overwrite it.
    assert sample and p.locator('.er-code').input_value() == sample
    assert p.get_by_role('button', name='填入示例 SQL', exact=True).is_disabled()
    click(p, '生成 ER 图')
    p.locator('svg text').filter(has_text=re.compile('^订单$')).first.wait_for(timeout=32000)
    assert not requests, f'Local-only SQL attempted AI access: {requests}'
    print('PASS local-only mode survives reload with zero AI requests')
    ctx.close()

    ctx = new_session(browser)
    p = page(ctx)
    tab(p, '总体ER图')
    fields = p.locator('textarea').nth(1)
    fields.fill('')
    fields.press_sequentially('user_id INT PK')
    fields.press('Enter')
    fields.press_sequentially('email VARCHAR(64)')
    click(p, '应用修改')
    original = saved(p)['er']['nodes']
    result = original[0]['fields']
    check('U3', len(result) == 2 and result[0].get('pk') and result[1]['name'] == 'email', result)
    p.locator('textarea').first.fill('CREATE TABLE users(id INT PRIMARY KEY); CREATE TABLE orders(id INT;')
    click(p, '生成 ER 图')
    nodes = saved(p)['er']['nodes']
    check('U4', nodes == original, [n['id'] for n in nodes])
    p.locator('textarea').first.fill('CREATE TABLE employees(id INT PRIMARY KEY,manager_id INT REFERENCES employees(id));')
    click(p, '生成 ER 图')
    p.locator('svg text').filter(has_text='上级').first.wait_for()
    count = p.locator('input[placeholder*="关系名称"]').count()
    check('U5', count > 0, f'{count} relationship inputs for self-reference')
    ctx.close()

    ctx = new_session(browser)
    for label in ['version_a', 'version_b']:
        p = page(ctx)
        tab(p, '程序流程图')
        p.locator('.react-flow__node[data-id="login_input"]').dblclick()
        p.locator('.flow-edit').fill(label)
        p.locator('.flow-edit').press('Enter')
        assert saved(p)['flowchart']['nodes'][1]['label'] == label
        if label == 'version_a':
            older = p
    older.goto('about:blank')
    final = saved(p)['flowchart']['nodes'][1]['label']
    check('U6', final == 'version_b', 'stored after leaving older page: ' + final)
    ctx.close()

    ctx = new_session(browser)
    p = page(ctx)
    data = {'usecase': {'nodes': [{'id': 'a', 'type': 'actor'}, {'id': 'book', 'type': 'usecase'},
                                  {'id': 'orphan', 'type': 'usecase'}],
                        'edges': [{'source': 'a', 'target': 'book'}]}}
    with p.expect_file_chooser() as fc:
        click(p, '导入')
    fc.value.set_files({'name': 'sample.json', 'mimeType': 'application/json',
                        'buffer': json.dumps(data).encode()})
    click(p, '确定')
    before = len(saved(p)['usecase']['nodes'])
    click(p, '应用修改')
    after = len(saved(p)['usecase']['nodes'])
    p.locator('.canvas-content svg text').filter(has_text='orphan').first.wait_for()
    check('U7', before == after == 3, f'{before} -> {after}')
    ctx.close()

    OUT.mkdir(exist_ok=True)
    for name, key in [('用例图', 'usecase'), ('实体属性图', 'entity')]:
        ctx = new_session(browser)
        p = page(ctx)
        tab(p, name)
        p.locator('.canvas-content svg text').first.wait_for()
        before = png_width(p, key + '-base')
        # Drag from the empty right margin so we pan the view instead of moving a node.
        canvas = p.locator('.canvas-content').bounding_box()
        drawing = p.locator('.canvas-content svg:has(text)').first
        start = drawing.bounding_box()['x']
        x = canvas['x'] + canvas['width'] - 8
        y = canvas['y'] + canvas['height'] / 2
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x - 690, y, steps=18)
        p.mouse.up()
        assert drawing.bounding_box()['x'] < start - 600, key
        after = png_width(p, key + '-pan')
        check('U8-' + key, before > 0 and abs(after - before) < 5, f'{before} -> {after} nonwhite width')
        ctx.close()


def check_workspace(browser):
    ctx = new_session(browser)
    p = page(ctx)
    p.locator('.canvas-content svg text').first.wait_for()
    click(p, '折叠 管理员')
    click(p, '展开 管理员')
    draft = p.get_by_role('textbox', name='角色', exact=True).first
    draft.fill('未提交角色')
    click(p, '收起编辑面板')
    click(p, '专注模式')
    assert not p.get_by_role('tablist').is_visible()
    p.keyboard.press('Escape')
    click(p, '编辑图表')
    assert draft.input_value() == '未提交角色'
    click(p, '画布网格')
    assert p.locator('.workspace-canvas').get_attribute('data-grid') == 'false'
    click(p, '画布网格')
    click(p, '联系作者')
    p.get_by_role('dialog').get_by_role('img').wait_for()
    p.keyboard.press('Escape')
    p.set_viewport_size({'width': 390, 'height': 844})
    click(p, '编辑图表')
    click(p, '应用修改')
    p.locator('.canvas-content svg text').filter(has_text='未提交角色').wait_for()
    assert not p.locator('#editor').is_visible()
    tab(p, '总体ER图')
    click(p, '编辑图表')
    p.locator('textarea').first.fill('CREATE TABLE t (id INT PRIMARY KEY);')
    click(p, '查看图表')
    click(p, '编辑图表')
    assert p.locator('textarea').first.input_value().startswith('CREATE TABLE t')
    assert p.evaluate("document.body.scrollWidth <= window.innerWidth")
    click(p, '查看图表')
    tab(p, '部署图')
    p.get_by_test_id('canvas-controls').wait_for()
    check('workspace', p.get_by_role('tab', selected=True).inner_text() == '部署图',
          'focus mode, grid, preserved drafts, mobile editor and tab navigation')
    ctx.close()


def check_downloads(browser):
    # Isolate downloads so browser limits on repeated downloads cannot affect later diagrams.
    for i in range(9):
        ctx = new_session(browser)
        p = page(ctx)
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda m: errors.append(m.text) if '[React Flow]' in m.text else None)
        tabs = p.get_by_role('tab')
        assert tabs.count() == 9 and tabs.nth(2).inner_text() == '程序流程图'
        tabs.nth(i).click()
        name = tabs.nth(i).inner_text()
        p.locator('.canvas-content svg text').first.wait_for(timeout=32000)
        click(p, '导出图片')
        for kind in ['PNG', 'SVG', 'Drawio', 'Visio']:
            print('Exporting', name, kind)
            with p.expect_download(timeout=20000) as dl:
                click(p, '下载全图 ' + kind)
            file = dl.value.path()
            if kind == 'PNG':
                with Image.open(file) as im:
                    assert ImageChops.invert(im.convert('RGB')).getbbox(), name
            else:
                if kind == 'Visio':
                    with ZipFile(file) as archive:
                        data = archive.read('visio/pages/page1.xml')
                else:
                    data = file.read_bytes()
                ET.fromstring(data)
                assert b'NaN' not in data and b'Infinity' not in data, name
        p.get_by_role('dialog').get_by_role('button', name='关闭', exact=True).click()
        print('PASS browser PNG/SVG/draw.io/Visio', name)
        assert not errors, errors
        ctx.close()


def check_sql_word(browser):
    ctx = new_session(browser)
    p = page(ctx)
    # Even with AI enabled for ER diagrams, document generation must stay local.
    p.evaluate("localStorage.setItem('diagram-ai-api-key', 'dummy-test')")
    tab(p, '总体ER图')
    labels = p.locator('.canvas-content svg text')
    labels.first.wait_for(timeout=32000)
    original = saved(p).get('er'), sorted(labels.all_text_contents())
    editor = p.get_by_role('textbox', name='导入 SQL', exact=True)
    export = p.get_by_role('button', name='导出 Word 三线表', exact=True)
    assert export.is_disabled()
    downloads, requests = [], []
    p.on('download', lambda d: downloads.append(d.suggested_filename))
    p.on('request', lambda r: requests.append(r.url) if r.method != 'GET'
         or not r.url.startswith(BASE) or '/api/' in r.url else None)

    editor.fill('CREATE TABLE broken(id INT;')
    export.click()
    p.get_by_role('alert').wait_for()
    assert not downloads
    sql = ("CREATE TABLE customers (id INT PRIMARY KEY, nickname VARCHAR(50) COMMENT '姓名 & 昵称');"
           "CREATE TABLE invoices (invoice_no INT PRIMARY KEY, amount DECIMAL(10,2) COMMENT '金额');")
    with p.expect_file_chooser() as picker:
        click(p, '选择文件')
    picker.value.set_files({'name': '结构.sql', 'mimeType': 'text/plain', 'buffer': sql.encode()})
    p.wait_for_function("text => document.querySelector('.er-code').value === text", arg=sql)
    with p.expect_download(timeout=20000) as dl:
        export.click()
    assert dl.value.suggested_filename.endswith('.docx')
    with ZipFile(dl.value.path()) as doc:
        document = ET.fromstring(doc.read('word/document.xml'))
        tables = [''.join(t.itertext()) for t in document.findall('.//{*}tbl')]
        assert len(tables) == 2
        assert all(value in tables[0] for value in ('nickname', '姓名 & 昵称'))
        assert all(value in tables[1] for value in ('invoice_no', 'amount', '金额'))
    assert editor.input_value() == sql and not p.get_by_role('alert').count()
    assert (saved(p).get('er'), sorted(labels.all_text_contents())) == original
    assert len(downloads) == 1 and not requests, (downloads, requests)
    p.set_viewport_size({'width': 360, 'height': 800})
    click(p, '编辑图表')
    assert export.is_visible() and p.locator('.er-import').evaluate('el => el.scrollWidth <= el.clientWidth')
    assert p.evaluate("document.body.scrollWidth <= window.innerWidth")
    assert editor.input_value() == sql
    editor.fill('CREATE TABLE mobile (note TEXT DEFAULT NULL);')
    with p.expect_download() as mobile:
        export.click()
    with ZipFile(mobile.value.path()) as doc:
        document = ET.fromstring(doc.read('word/document.xml'))
        assert len(document.findall('.//{*}tbl')) == 1 and 'mobile' in ''.join(document.itertext())
    check('SQL-Word', len(downloads) == 2 and not requests,
          'local DOCX from file and paste, invalid SQL, two editable tables, unchanged ER and mobile download')
    ctx.close()


def check_sql_review(browser):
    ctx = new_session(browser)
    p = page(ctx)
    tab(p, '总体ER图')
    editor = p.get_by_role('textbox', name='导入 SQL', exact=True)
    sql = ('CREATE TABLE users(id INTEGER PRIMARY KEY);'
           'CREATE TABLE orders(id INTEGER PRIMARY KEY, user_id INTEGER);'
           'CREATE TABLE products(id INTEGER PRIMARY KEY);'
           'CREATE TABLE order_items(id INTEGER PRIMARY KEY, order_id INTEGER, product_id INTEGER);')
    editor.fill(sql)
    click(p, '生成 ER 图')
    offers = p.locator('.er-suggestions')
    offers.wait_for()
    options = offers.get_by_role('checkbox')
    assert options.count() == 3 and all(not item.is_checked() for item in options.all())
    assert '下单' in offers.inner_text()
    assert not saved(p)['er']['edges']
    options.first.check()
    click(p, '添加已选关系（1）')
    assert len(saved(p)['er']['edges']) == 2
    click(p, '撤销')
    assert not saved(p)['er']['edges']
    click(p, '生成 ER 图')
    click(p, '全选')
    click(p, '添加已选关系（3）')
    p.locator('.canvas-content svg polygon').nth(2).wait_for(timeout=32000)
    assert len(saved(p)['er']['edges']) == 6
    p.reload()
    tab(p, '总体ER图')
    p.locator('.canvas-content svg polygon').nth(2).wait_for(timeout=32000)
    assert '下单' in p.locator('.canvas-content svg text').all_text_contents()
    editor.fill(sql + 'ALTER TABLE orders ADD FOREIGN KEY(user_id) REFERENCES users(missing);')
    click(p, '生成 ER 图')
    p.locator('.er-message.er-warning').filter(has_text='users.missing').wait_for()
    assert options.count() == 2 and not saved(p)['er']['edges']
    p.locator('textarea').nth(1).fill('user_id INT PK')
    assert not offers.count(), 'Stale suggestions must not replace unsaved changes'
    editor.fill('CREATE TABLE interregional_settlement_reconciliation_records(id INTEGER PRIMARY KEY);')
    prompts = []
    p.once('dialog', lambda d: (prompts.append(d.message), d.dismiss()))
    click(p, '生成 ER 图')
    assert prompts and '未应用' in prompts[0]
    assert p.locator('textarea').nth(1).input_value() == 'user_id INT PK'
    p.once('dialog', lambda d: d.accept())
    click(p, '生成 ER 图')
    label = p.locator('.canvas-content svg text').filter(has_text='interregional')
    label.wait_for(timeout=32000)
    fits = label.evaluate('(el) => el.getComputedTextLength() < el.previousElementSibling.getBBox().width')
    check('SQL-review', fits, 'approval, undo, invalid references, stale proposals and long labels')
    editor.fill('CREATE TABLE courses(id INT PRIMARY KEY); CREATE TABLE students(id INT PRIMARY KEY);'
                'CREATE TABLE student_courses(course_id INT REFERENCES courses(id),'
                'student_id INT REFERENCES students(id), PRIMARY KEY(course_id, student_id));')
    click(p, '生成 ER 图')
    enrollment = p.locator('.canvas-content svg text').filter(has_text=re.compile('^选修$'))
    enrollment.wait_for(timeout=32000)
    state = saved(p)['er']
    assert len([n for n in state['nodes'] if n['type'] == 'erEntity']) == 3
    click(p, '合并 M:N: 开')
    p.locator('.canvas-content svg polygon').nth(1).wait_for(timeout=32000)
    assert {'学生课程', '提交', '对应'} <= set(p.locator('.canvas-content svg text').all_text_contents())
    click(p, '合并 M:N: 关')
    enrollment.wait_for(timeout=32000)
    assert p.locator('.canvas-content svg polygon').count() == 1
    check('SQL-naming', saved(p)['er'] == state, 'semantic M:N label, both physical FKs preserved')
    p.set_viewport_size({'width': 390, 'height': 844})
    click(p, '编辑图表')
    editor.fill(sql)
    click(p, '生成 ER 图')
    offers.wait_for()
    assert offers.evaluate('el => el.scrollWidth <= el.clientWidth')
    click(p, '全选')
    click(p, '添加已选关系（3）')
    p.locator('#editor').wait_for(state='hidden')
    p.locator('.canvas-content svg polygon').nth(2).wait_for(timeout=32000)
    check('SQL-mobile', len(saved(p)['er']['edges']) == 6, 'review stays visible until confirmation')
    ctx.close()


with sync_playwright() as pw:
    chromium = pw.chromium.launch()
    run(chromium)
    check_sql_word(chromium)
    check_sql_review(chromium)
    check_workspace(chromium)
    check_downloads(chromium)
    chromium.close()
print({'total': len(checks), 'failed': len(failures)})
raise SystemExit(1 if failures else 0)
