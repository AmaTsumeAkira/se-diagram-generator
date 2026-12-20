"""Production-browser tests for unsaved edits, document isolation and project delivery.

Only files from --dist may load. All other requests, including counters, stay offline.
"""
import argparse
import io
import json
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://workspace.test/'
LEGACY = 'diagram-editor-configs'
ROLE = '#editor input[aria-label="角色"]'
ROLE_TYPE = 'usecase'
FIELDS = {
    ROLE_TYPE: ROLE,
    'structure': '#editor input[type=number]',
    'flowchart': '.react-flow__node[data-id="login_input"]',
    'entity': '#editor input[aria-label="实体"]',
    'er': '#editor .er-name input',
    'activity': '#editor input[placeholder="条件"]',
    'deployment': '#editor input[placeholder*=技术栈]',
}
TABS = ['usecase', 'structure', 'flowchart', 'entity', 'er', 'sequence', 'class', 'activity', 'deployment']
SENTINEL = 'unsent-content-marker'


def context(browser, dist):
    ctx = browser.new_context(viewport={'width': 1360, 'height': 911}, locale='zh-CN', service_workers='block')
    ctx.set_default_timeout(10000)
    errors = []

    def handle(route):
        request = route.request
        if SENTINEL in unquote(request.url + (request.post_data or '')):
            errors.append('editor input in a network request')
            return route.abort()
        # WebKit exposes local blob reads to the request hook. Aborting those
        # would block SVG rasterisation even though no network request is made.
        if request.url.startswith('blob:' + BASE):
            return route.continue_()
        url = urlsplit(request.url)
        if url.netloc == 'workspace.test' and request.method == 'GET':
            path = (dist / url.path.lstrip('/')).resolve()
            if path.is_dir():
                path /= 'index.html'
            if path.is_relative_to(dist) and path.is_file():
                return route.fulfill(path=path)
        return route.abort()

    ctx.route('**/*', handle)
    ctx.on('page', lambda page: page.on('pageerror', lambda e: errors.append(str(e))))
    return ctx, errors


def start(ctx):
    page = ctx.new_page()
    page.goto(BASE)
    expect(page.locator(ROLE).first).to_be_visible()
    return page


def button(root, name):
    return root.get_by_role('button', name=name, exact=True)


def tab(page, key):
    page.locator('#diagram-' + key).click()
    expect(page.locator('.editor-panel')).to_have_attribute('data-diagram', key)
    page.locator('[data-testid=flow-palette]' if key == 'flowchart' else '.editor-apply').wait_for()


def menu(page, name):
    page.locator('summary[aria-label="更多"]').click()
    button(page.locator('.app-actions details'), name).click()


def download(page, name):
    with page.expect_download(timeout=45000) as event:
        button(page, name).click()
    return event.value.path().read_bytes()


def upload(page, name, payload):
    with page.expect_file_chooser() as event:
        page.locator('.import-action').click()
    event.value.set_files({'name': name, 'mimeType': 'application/octet-stream', 'buffer': payload})
    expect(page.get_by_role('dialog')).to_be_visible()


def apply(page):
    page.locator('.editor-apply').click()
    expect(page.locator('.draft-state')).to_have_count(0)


def wait_saved(page, label):
    page.wait_for_function('([key, label]) => localStorage.getItem(key)?.includes(label)', arg=[LEGACY, label])


def full_project(page):
    menu(page, '导出全部数据')
    result = download(page, '下载完整项目 JSON')
    page.keyboard.press('Escape')
    expect(page.get_by_role('dialog')).to_have_count(0)
    return result


def flow_canvas(ctx):
    page = start(ctx)
    tab(page, 'flowchart')
    nodes = page.locator('.flow-board .react-flow__node')
    edges = page.locator('.flow-board .react-flow__edge')
    expect(nodes).to_have_count(6)
    expect(edges).to_have_count(6)
    expect(page.locator('.flow-symbols button')).to_have_count(8)

    def center(locator):
        box = locator.bounding_box()
        return box['x'] + box['width'] / 2, box['y'] + box['height'] / 2

    def drag(item, x, y):
        page.mouse.move(*center(item))
        page.mouse.down()
        page.mouse.move(x, y, steps=8)
        page.mouse.up()

    # A short connector must make room for the inserted symbol at the drop point.
    line = page.locator('.react-flow__edge[data-id="login_e2"] .flow-edge')
    x, y = center(line)
    drag(page.locator('.flow-symbols [data-symbol=document]'), x, y)
    doc = page.locator('.flow-document')
    expect(nodes).to_have_count(7)
    expect(edges).to_have_count(7)
    assert all(abs(a - b) < 3 for a, b in zip(center(doc), (x, y)))
    drag(doc, x - 150, y)
    assert abs(center(doc)[0] - x + 150) < 3
    button(page, '撤销').click()
    assert abs(center(doc)[0] - x) < 3
    button(page, '重做').click()
    page.locator('[data-id="login_e4"] .flow-edge-label').dblclick()
    page.locator('.flow-edit').fill('验证失败')
    page.locator('.flow-edit').press('Enter')
    wait_saved(page, '验证失败')
    page.reload()
    expect(doc).to_be_visible()
    expect(edges).to_have_count(7)
    expect(page.locator('[data-id="login_e4"] .flow-edge-label')).to_have_text('验证失败')
    button(page, '导出图片').click()
    svg = download(page, '下载全图 SVG').decode()
    assert 'flow-document' in svg and '验证失败' in svg and 'flow-port' not in svg


def drafts_and_export(ctx):
    page = start(ctx)
    status = page.locator('.draft-state')
    canvas = page.locator('.canvas-content')
    before = page.locator(ROLE).first.input_value()
    markers = {key: '29' if key == 'structure' else '草稿_' + key for key in FIELDS}
    counts = {}
    for key in TABS:
        tab(page, key)
        expect(status).to_have_count(0)
        if key == 'flowchart':
            page.locator(FIELDS[key]).dblclick()
            page.locator('.flow-edit').fill(markers[key])
            page.locator('.flow-edit').press('Enter')
        elif key in FIELDS:
            item = page.locator(FIELDS[key]).first
            item.fill(markers[key])
            item.blur()
        else:
            items = page.locator('#editor .uml-node')
            counts[key] = items.count() + 1
            page.get_by_text('+ 添加参与者' if key == 'sequence' else '+ 添加类', exact=True).click()
            expect(items).to_have_count(counts[key])
        expect(status).to_have_count(0 if key == 'flowchart' else 1)
        if key in ['class', 'er']:
            page.locator('#editor textarea').first.fill(SENTINEL + '-' + key)
    page.reload()
    for key in reversed(TABS):
        tab(page, key)
        expect(status).to_have_count(0 if key == 'flowchart' else 1)
        if key == 'flowchart':
            expect(page.locator(FIELDS[key])).to_contain_text(markers[key])
        elif key in FIELDS:
            expect(page.locator(FIELDS[key]).first).to_have_value(markers[key])
        else:
            expect(page.locator('#editor .uml-node')).to_have_count(counts[key])
        if key in ['class', 'er']:
            expect(page.locator('#editor textarea').first).to_have_value(SENTINEL + '-' + key)
    button(page, '导出图片').click()
    button(page, '取消').click()
    expect(status).to_have_count(1)
    button(page, '导出图片').click()
    button(page, '导出已应用版本').click()
    previous = download(page, '下载全图 SVG').decode()
    assert before in previous and markers[ROLE_TYPE] not in previous
    page.keyboard.press('Escape')
    expect(status).to_have_count(1)
    button(page, '导出图片').click()
    button(page, '应用并导出').click()
    assert markers[ROLE_TYPE] in download(page, '下载全图 SVG').decode()
    page.keyboard.press('Escape')
    expect(status).to_have_count(0)
    expect(canvas).to_contain_text(markers[ROLE_TYPE])
    undo = page.locator('.history-actions button').first
    redo = page.locator('.history-actions button').last
    tab(page, 'deployment')
    expect(undo).to_be_disabled()
    tab(page, ROLE_TYPE)
    undo.click()
    expect(page.locator(ROLE).first).to_have_value(before)
    tab(page, 'deployment')
    expect(redo).to_be_disabled()
    apply(page)
    tab(page, ROLE_TYPE)
    redo.click()
    expect(canvas).to_contain_text(markers[ROLE_TYPE])
    tab(page, 'deployment')
    page.locator('.brand').focus()
    page.keyboard.press('Control+z')
    expect(page.locator(FIELDS['deployment']).first).not_to_have_value(markers['deployment'])
    page.keyboard.press('Control+Shift+z')
    expect(page.locator(FIELDS['deployment']).first).to_have_value(markers['deployment'])
    menu(page, '导出全部数据')
    expect(page.locator('dialog[open] li')).to_have_count(6)
    button(page, '应用并导出').click()
    entire = download(page, '下载完整项目 JSON')
    assert SENTINEL not in entire.decode()
    assert set(json.loads(download(page, '下载 JSON'))) == set(TABS)
    page.keyboard.press('Escape')
    page.reload()
    for key in TABS:
        tab(page, key)
        expect(status).to_have_count(0)
        if key == 'flowchart':
            expect(page.locator(FIELDS[key])).to_contain_text(markers[key])
        elif key in FIELDS:
            expect(page.locator(FIELDS[key]).first).to_have_value(markers[key])
        else:
            expect(page.locator('#editor .uml-node')).to_have_count(counts[key])
    # Source text is separate from a drawing. A reset or replacement still needs a warning.
    dismissals = []
    page.once('dialog', lambda d: (dismissals.append(d.message), d.dismiss()))
    menu(page, '重置全部图表')
    assert dismissals and '输入文本' in dismissals[0]
    upload(page, 'source.sql', b'CREATE TABLE report(id int primary key);')
    expect(page.get_by_role('dialog')).to_contain_text('输入文本')
    button(page, '取消').click()
    tab(page, 'er')
    expect(page.locator('.er-code')).to_have_value(SENTINEL + '-er')
    assert SENTINEL not in page.evaluate('JSON.stringify(localStorage)')
    page.close()


def edit_name(page, action, name=None):
    button(page, action).click()
    modal = page.locator('dialog[open]').last
    if name:
        modal.locator('input').fill(name)
    button(modal, '确定').click()
    expect(page.locator('dialog[open]')).to_have_count(1 if action.startswith(('重命名', '移到回收站', '新建项目')) else 0)


def projects(ctx):
    page = start(ctx)
    picker = page.locator('.project-picker')
    first = page.locator(ROLE).first
    original = first.input_value()
    first.fill('原图尚未提交')
    picker.click()
    expect(page.locator('.shelf-item')).to_have_count(9)
    edit_name(page, '复制 用例图', '第二份')
    expect(first).to_have_value(original)
    first.fill('只改第二份')
    apply(page)
    picker.click()
    edit_name(page, '重命名 第二份', '我的用例')
    page.locator('.shelf-open').filter(has_text='草稿').click()
    expect(first).to_have_value('原图尚未提交')
    expect(page.locator('.history-actions button').first).to_be_disabled()
    apply(page)
    picker.click()
    page.locator('.shelf-open').filter(has_text='我的用例').click()
    page.locator('.history-actions button').first.click()
    expect(first).to_have_value(original)
    page.locator('.history-actions button').last.click()
    expect(first).to_have_value('只改第二份')
    picker.click()
    edit_name(page, '移到回收站 我的用例')
    expect(page.locator('.shelf-item')).to_have_count(9)
    page.locator('.shelf-tabs button').nth(2).click()
    button(page, '恢复').click()
    expect(page.locator('.shelf-item')).to_have_count(10)
    button(page, '返回画布').click()
    expect(first).to_have_value('只改第二份')
    tab(page, 'sequence')
    for name in ['提交报修', '分配维修', '完成评价']:
        picker.click()
        current = page.locator('.shelf-item').first
        expect(current).to_have_attribute('data-current', 'true')
        edit_name(page, current.locator('[title="复制"]').get_attribute('aria-label'), name)
    page.reload()
    expect(picker).to_contain_text('完成评价')
    saved = full_project(page)
    project = json.loads(saved)
    assert len(project['drawings']) == 13
    assert {item['name'] for item in project['drawings'] if item['type'] == 'sequence'} >= {'提交报修', '分配维修', '完成评价'}
    picker.click()
    edit_name(page, '新建项目', '第二项目')
    expect(page.locator('#project-choice option:checked')).to_have_text('第二项目')
    button(page, '返回画布').click()
    upload(page, 'multi.json', saved)
    expect(page.get_by_role('dialog')).to_contain_text('导入为新项目')
    button(page, '确定').click()
    expect(picker).to_contain_text('完成评价')
    page.reload()
    expect(picker).to_contain_text('完成评价')
    imported = json.loads(full_project(page))
    assert imported['name'] == '默认项目 (2)', imported['name']
    key = lambda d: (d['type'], d['name'])
    assert sorted(imported['drawings'], key=key) == sorted(project['drawings'], key=key)
    tab(page, 'usecase')
    expect(first).to_have_value('只改第二份')
    empty = b'{"usecase":{"nodes":[],"edges":[]}}'
    upload(page, 'empty.json', empty)
    button(page, '确定').click()
    expect(first).to_have_count(0)
    picker.click()
    page.locator('.shelf-open b').filter(has_text=re.compile('^用例图$')).click()
    expect(first).to_have_value('原图尚未提交')
    menu(page, '恢复导入前的图表')
    expect(page.get_by_role('dialog')).to_contain_text('我的用例')
    button(page, '确定').click()
    expect(first).to_have_value('只改第二份')
    picker.click()
    page.locator('.shelf-tabs button').nth(1).click()
    expect(page.locator('.shelf-template')).to_have_count(15)
    page.get_by_label('筛选图种').select_option('er')
    page.locator('.shelf-template').filter(has_text='报修').click()
    expect(page.locator('.er-code')).to_have_value(re.compile(r'.*CREATE TABLE', re.S))
    button(page, '字段环绕').click()
    expect(page.locator('.canvas-content svg ellipse').first).to_be_visible()
    picker.click()
    page.locator('.shelf-open').filter(has_text='总体ER图').last.click()
    expect(button(page, '陈氏')).to_have_attribute('aria-pressed', 'true')
    page.reload()
    expect(button(page, '陈氏')).to_have_attribute('aria-pressed', 'true')
    page.close()


def simultaneous_edits(ctx):
    one, two = start(ctx), start(ctx)
    one.locator(ROLE).first.fill('已保存A')
    apply(one)
    wait_saved(one, '已保存A')
    tab(two, 'entity')
    two.locator(FIELDS['entity']).first.fill('保存另一类B')
    apply(two)
    wait_saved(two, '保存另一类B')
    tab(two, ROLE_TYPE)
    two.locator(ROLE).first.fill('冲突副本C')
    apply(two)
    with two.expect_download() as event:
        button(two, '下载冲突副本').click()
    text = event.value.path().read_text('utf-8')
    assert '冲突副本C' in text and set(json.loads(text)) == {ROLE_TYPE}
    one.reload()
    expect(one.locator(ROLE).first).to_have_value('已保存A')
    tab(one, 'entity')
    expect(one.locator(FIELDS['entity']).first).to_have_value('保存另一类B')
    # Reloading a draft from an earlier content revision requires explicit approval.
    two.reload()
    expect(two.locator(ROLE).first).to_have_value('已保存A')
    two.locator(ROLE).first.fill('旧版本草稿')
    expect(two.locator('.draft-state')).to_have_count(1)
    tab(one, ROLE_TYPE)
    one.locator(ROLE).first.fill('已保存D')
    apply(one)
    wait_saved(one, '已保存D')
    two.reload()
    expect(two.locator('.draft-state')).to_contain_text('较早版本')
    expect(two.locator(ROLE).first).to_have_value('旧版本草稿')
    prompts = []
    two.once('dialog', lambda d: (prompts.append(d.message), d.dismiss()))
    two.locator('.editor-apply').click()
    assert prompts and '其他标签页' in prompts[0]
    expect(two.locator('.canvas-content')).to_contain_text('已保存D')
    expect(two.locator('.draft-state')).to_have_count(1)
    two.once('dialog', lambda d: d.accept())
    button(two, '放弃草稿').click()
    expect(two.locator(ROLE).first).to_have_value('已保存D')
    one.close()
    two.close()


def storage(ctx):
    # Simulate a valid legacy file in a browser with no database at migration time.
    seed = start(ctx)
    raw = json.loads(full_project(seed))
    legacy = {drawing['type']: drawing['diagram'] for drawing in raw['drawings']}
    seed.close()
    # Reuse the same origin via a second isolated browser context in the caller.
    ctx.add_init_script("""
      if (location.hostname === 'workspace.test' && localStorage.getItem('db-blocked') === '1')
        Object.defineProperty(window,'indexedDB',{get(){ throw Error('storage disabled') }})
    """)
    page = ctx.new_page()
    page.goto(BASE + 'favicon.svg')
    # Change one existing drawing to verify we do not just load the defaults.
    actor = next(n for n in legacy['usecase']['nodes'] if n['type'] == 'actor')
    actor['label'] = '以前的用户'
    page.evaluate('''raw => {
      localStorage.setItem('diagram-editor-configs', raw)
      localStorage.setItem('db-blocked', '1')
    }''', json.dumps(legacy, ensure_ascii=False))
    page.goto(BASE)
    expect(page.locator(ROLE).first).to_have_value('以前的用户')
    expect(page.locator('#workspace')).to_contain_text('备用存储')
    page.locator(ROLE).first.fill('备用数据')
    apply(page)
    wait_saved(page, '备用数据')
    page.reload()
    expect(page.locator(ROLE).first).to_have_value('备用数据')
    page.evaluate("localStorage.removeItem('db-blocked')")
    page.reload()
    expect(page.locator('#workspace')).to_contain_text('已从备用存储恢复项目')
    expect(page.locator(ROLE).first).not_to_have_value('备用数据')
    page.locator('.project-picker').click()
    expect(page.locator('#project-choice option')).to_have_count(2)
    page.locator('#project-choice').select_option(label='默认项目 (2)')
    button(page, '返回画布').click()
    expect(page.locator(ROLE).first).to_have_value('备用数据')
    page.reload()
    expect(page.locator(ROLE).first).to_have_value('备用数据')
    assert page.evaluate("localStorage.getItem('se-diagram-workspace-fallback')") is None
    # A corrupt secondary snapshot must not hide a healthy database or be deleted.
    malformed = '{"backup":"truncated'
    page.evaluate("raw => localStorage.setItem('se-diagram-workspace-fallback',raw)", malformed)
    page.reload()
    expect(page.locator(ROLE).first).to_have_value('备用数据')
    expect(page.get_by_role('alert')).to_contain_text('备用存储内容无法完整读取')
    assert download(page, '下载原始数据').decode() == malformed
    page.evaluate("localStorage.removeItem('se-diagram-workspace-fallback')")
    # Break a sheet in the isolated test context. The remaining sheets must
    # still be exportable and the original broken row available for recovery.
    page.evaluate("""() => new Promise((resolve, reject) => {
      const db = indexedDB.open('se-diagram-workspace')
      db.onsuccess = () => {
        const tx = db.result.transaction('records', 'readwrite')
        tx.oncomplete = () => { db.result.close(); resolve() }
        tx.onabort = () => reject(tx.error)
        const store = tx.objectStore('records')
        const read = store.get('default-er')
        read.onsuccess = () => store.put({...read.result,config:'broken-record'})
      }
    })""")
    page.reload()
    expect(page.locator(ROLE).first).to_have_value('备用数据')
    expect(page.locator('#workspace')).to_contain_text('部分项目记录损坏')
    assert b'broken-record' in download(page, '下载原始数据')
    assert '备用数据' in full_project(page).decode()
    page.close()


def interrupted(ctx):
    page = start(ctx)
    # Force the next real read/compare/write transaction to abort just after Apply.
    fail_once = """() => {
      const transaction = IDBDatabase.prototype.transaction
      IDBDatabase.prototype.transaction = function(...args) {
        const tx = transaction.apply(this, args)
        if (this.name === 'se-diagram-workspace' && tx.mode === 'readwrite') {
          IDBDatabase.prototype.transaction = transaction
          tx.abort()
        }
        return tx
      }
    }"""
    page.evaluate(fail_once)
    page.locator(ROLE).first.fill('中断前的修改')
    apply(page)
    expect(page.get_by_role('alert')).to_contain_text('自动保存失败')
    assert page.evaluate("Object.keys(localStorage).some(k => k.startsWith('se-workspace-pending-'))")
    page.reload()
    expect(page.locator(ROLE).first).to_have_value('中断前的修改')
    expect(page.get_by_role('alert')).to_have_count(0)
    assert not page.evaluate("Object.keys(localStorage).some(k => k.startsWith('se-workspace-pending-'))")
    # Continuing to work after one transient error must not lose the newer revision.
    page.evaluate(fail_once)
    page.locator(ROLE).first.fill('第一次没有写入')
    apply(page)
    expect(page.get_by_role('alert')).to_contain_text('自动保存失败')
    page.locator(ROLE).first.fill('后续的版本')
    apply(page)
    wait_saved(page, '后续的版本')
    expect(page.get_by_role('alert')).to_have_count(0)
    page.reload()
    expect(page.locator(ROLE).first).to_have_value('后续的版本')
    # Keep an otherwise valid transaction busy, then leave without waiting for the callback.
    page.evaluate("""() => {
      const transaction = IDBDatabase.prototype.transaction
      IDBDatabase.prototype.transaction = function(...args) {
        const tx = transaction.apply(this, args)
        if (this.name === 'se-diagram-workspace' && tx.mode === 'readwrite') {
          const stop = Date.now() + 3000
          const store = tx.objectStore('records')
          function pending() {
            if (Date.now() < stop) store.get('default').onsuccess = pending
          }
          pending()
        }
        return tx
      }
    }""")
    page.locator(ROLE).first.fill('写入时刷新')
    apply(page)
    page.reload()
    expect(page.locator(ROLE).first).to_have_value('写入时刷新')
    expect(page.get_by_role('alert')).to_have_count(0)
    page.close()


def delayed_import(ctx):
    # The only AI response in this test is an in-page fixture. Release it explicitly
    # after renaming, changing input or switching drawings.
    ctx.add_init_script("""
      if (location.hostname === 'workspace.test') {
        localStorage.setItem('diagram-ai-api-key', 'test-only-placeholder')
        localStorage.setItem('diagram-ai-api-url', location.origin + '/fixture')
        const realFetch = window.fetch
        window.fetch = async (...args) => {
          if (args[0] !== location.origin + '/fixture') return realFetch(...args)
          const name = await new Promise(resolve => window.finishFixture = resolve)
          window.finishFixture = null
          const content = JSON.stringify({entities: [{id: 'result', label: name}], relationships: []})
          return new Response(JSON.stringify({choices: [{message: {content}}]}), {status: 200})
        }
      }
    """)
    page = start(ctx)
    tab(page, 'er')
    field = page.locator('#er-entity-list .er-name input').first
    source = page.locator('.er-code')
    source.fill('CREATE TABLE fixtures(id INT PRIMARY KEY);')
    generate = button(page, '生成 ER 图')
    generate.click()
    page.wait_for_function('() => !!window.finishFixture')
    picker = page.locator('.project-picker')
    picker.click()
    edit_name(page, '重命名 总体ER图', '项目内的新图名')
    button(page, '返回画布').click()
    page.evaluate("finishFixture('首次结果')")
    expect(field).to_have_value('首次结果')
    expect(picker).to_contain_text('项目内的新图名')
    generate.click()
    page.wait_for_function('() => !!window.finishFixture')
    field.fill('保留这次手改')
    expect(page.locator('.draft-state')).to_have_count(1)
    page.evaluate("finishFixture('晚到的结果')")
    expect(generate).to_be_enabled()
    expect(field).to_have_value('保留这次手改')
    page.once('dialog', lambda d: d.accept())
    generate.click()
    page.wait_for_function('() => !!window.finishFixture')
    tab(page, 'entity')
    page.evaluate("finishFixture('切换图纸后的结果')")
    tab(page, 'er')
    expect(field).to_have_value('保留这次手改')
    apply(page)
    data = full_project(page).decode()
    assert '保留这次手改' in data and '项目内的新图名' in data
    assert 'test-only-placeholder' not in data and 'CREATE TABLE' not in data
    assert 'test-only-placeholder' not in page.evaluate('JSON.stringify(sessionStorage)')
    page.close()


def no_storage(ctx):
    ctx.add_init_script("""for(const key of ['indexedDB', 'sessionStorage', 'localStorage'])
        Object.defineProperty(window, key, {get(){throw Error('storage disabled')}})""")
    page = start(ctx)
    page.locator(ROLE).first.fill('内存中的草稿')
    expect(page.locator('#workspace')).to_contain_text('无法保存当前标签页')
    tab(page, 'activity')
    tab(page, ROLE_TYPE)
    expect(page.locator(ROLE).first).to_have_value('内存中的草稿')
    apply(page)
    expect(page.locator('#workspace')).to_contain_text('自动保存失败')
    assert '内存中的草稿' in full_project(page).decode()
    page.close()


def legacy_migration(ctx):
    page = ctx.new_page()
    page.goto(BASE + 'favicon.svg')
    # The original editor also accepted a partial set of diagrams.
    original = {'usecase': {'nodes': [{'id': 'a', 'type': 'actor', 'label': '历史角色'}], 'edges': []}}
    page.evaluate("""text => {
      localStorage.setItem('diagram-editor-configs', text)
      localStorage.setItem('diagram-er-notation', 'attribute')
    }""", json.dumps(original))
    page.goto(BASE)
    expect(page.locator(ROLE).first).to_have_value('历史角色')
    data = json.loads(full_project(page))
    assert len(data['drawings']) == 9
    assert next(d for d in data['drawings'] if d['type'] == 'er')['notation'] == 'attribute'
    assert json.loads(page.evaluate("localStorage.getItem('diagram-editor-configs')")) == original
    page.reload()
    expect(page.locator(ROLE).first).to_have_value('历史角色')
    page.close()


def review_class_relations(ctx):
    page = start(ctx)
    tab(page, 'class')
    editor = page.locator('#editor')
    section = editor.locator('.class-relations')
    rows = section.locator('[data-class-relation]')
    first = rows.first
    status = page.locator('.draft-state')
    base = editor.locator('[data-class-id="class_0"]')
    abstract = base.get_by_role('checkbox')
    def edit_first():
        header = section.locator('button[aria-expanded]').first
        if header.get_attribute('aria-expanded') == 'false':
            header.click()
        summary = first.locator('button[aria-expanded]')
        if summary.get_attribute('aria-expanded') == 'false':
            summary.click()
    def field(name):
        return first.get_by_role('textbox' if name in ('关系说明', 'Relationship label') else 'combobox', name=name, exact=True)
    # Reversed inheritance must keep each multiplicity on the correct end.
    button(editor, '导入 Mermaid').click()
    modal = page.get_by_role('dialog')
    modal.locator('textarea').fill('''classDiagram
class Base {
 <<abstract>>
 +name: String
}
class Leaf
class Store
Base "1" <|-- "0..*" Leaf : derives''')
    button(modal, '导入').click()
    expect(abstract).to_be_checked()
    edit_first()
    expect(field('起始类')).to_have_value('class_1')
    expect(field('目标类')).to_have_value('class_0')
    expect(field('关系类型')).to_have_value('inheritance')
    expect(field('关系说明')).to_have_value('derives')
    expect(field('起点多重性')).to_have_value('0..*')
    expect(field('终点多重性')).to_have_value('1')
    button(first, '交换两端').click()
    expect(field('起始类')).to_have_value('class_0')
    expect(field('起点多重性')).to_have_value('1')
    expect(field('终点多重性')).to_have_value('0..*')
    field('起始类').select_option('class_2')
    field('目标类').select_option('class_0')
    field('关系类型').select_option('composition')
    field('起点多重性').fill('2..5')
    field('终点多重性').fill('1..*')
    field('关系说明').fill('包含明细')
    abstract.uncheck()
    tab(page, 'usecase')
    tab(page, 'class')
    page.reload()
    expect(status).to_have_count(1)
    expect(abstract).not_to_be_checked()
    edit_first()
    expect(field('关系说明')).to_have_value('包含明细')
    expect(field('起点多重性')).to_have_value('2..5')
    expect(field('目标类')).to_have_value('class_0')
    apply(page)
    canvas = page.locator('.canvas-content svg').first
    expect(canvas).to_contain_text('包含明细')
    expect(canvas).not_to_contain_text('«abstract»')
    expect(canvas.locator('line[marker-start="url(#filled-diamond)"]')).to_have_count(1)
    button(section, '添加关系').click()
    expect(rows).to_have_count(2)
    field('目标类').select_option('class_0')
    field('关系说明').fill('自引用')
    abstract.check()
    apply(page)
    expect(canvas).to_contain_text('自引用')
    expect(canvas.locator('text[font-style="italic"]')).to_contain_text('Base')
    menu(page, '导出全部数据')
    saved = json.loads(download(page, '下载 JSON'))['class']
    page.keyboard.press('Escape')
    assert saved['nodes'][0]['isAbstract']
    assert saved['nodes'][0]['attributes']==['+name: String']
    new, old = saved['edges']
    assert new['source']==new['target']=='class_0'
    assert new['data']['label']=='自引用'
    assert old['id']=='relation_0' and old['source']=='class_2' and old['target']=='class_0'
    assert old['data']=={'relationType':'composition','label':'包含明细','sourceMultiplicity':'2..5','targetMultiplicity':'1..*'}
    edit_first()
    button(first, '删除关系').click()
    apply(page)
    expect(rows).to_have_count(1)
    page.locator('.history-actions button').first.click()
    expect(rows).to_have_count(2)
    page.locator('.history-actions button').last.click()
    expect(rows).to_have_count(1)
    messages=[]
    page.once('dialog',lambda d:(messages.append(d.message),d.dismiss()))
    button(base, '删除类').click()
    assert messages and '1 条关系' in messages[0]
    expect(rows).to_have_count(1)
    expect(status).to_have_count(0)
    page.once('dialog',lambda d:d.accept())
    button(base, '删除类').click()
    expect(rows).to_have_count(0)
    apply(page)
    page.locator('.history-actions button').first.click()
    expect(rows).to_have_count(1)
    menu(page,'切换语言 EN')
    page.set_viewport_size({'width':320,'height':814})
    button(page,'Edit diagram').click()
    edit_first()
    expect(field('Relationship type')).to_have_value('composition')
    expect(field('Source multiplicity')).to_have_value('2..5')
    expect(button(section,'Add relationship')).to_be_visible()
    expect(base.get_by_label('Abstract')).to_be_checked()
    assert page.locator('.editor-scroll').evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
    field('Relationship label').fill('Revised')
    expect(status).to_have_count(1)
    field('Relationship label').fill('包含明细')
    expect(status).to_have_count(0)
    page.close()


def split_download(ctx):
    page = start(ctx)
    roles = page.locator(ROLE)
    assert roles.count() >= 2
    for i in range(2):
        roles.nth(i).fill('重复/名称')
    apply(page)
    button(page, '导出图片').click()
    button(page, '下载分图 ZIP').wait_for()
    with ZipFile(io.BytesIO(download(page, '下载分图 ZIP'))) as archive:
        names = archive.namelist()
        assert len(names) == roles.count() and len(set(names)) == len(names)
        assert names[0:2] == ['01-重复-名称.png', '02-重复-名称.png']
        assert all(archive.read(n).startswith(b'\x89PNG') for n in names)
    with page.expect_download() as item:
        page.locator('.dm-preview-parts button').first.click()
    assert item.value.suggested_filename == '重复-名称.png'
    page.keyboard.press('Escape')
    # A missing part cannot prevent exporting a good full image.
    page.evaluate("""() => {
      const decode = Image.prototype.decode
      let i = 0
      Image.prototype.decode = function() {
        if (++i !== 2) return decode.call(this)
        Image.prototype.decode = decode
        return Promise.reject(new Error('part unavailable'))
      }
    }""")
    button(page, '导出图片').click()
    expect(page.locator('dialog[open] [role=alert]')).to_be_visible()
    assert download(page, '下载全图 PNG').startswith(b'\x89PNG')
    page.close()


def entity_vectors(ctx):
    page = start(ctx)
    tab(page, 'entity')
    page.locator('#editor').get_by_text('快速导入', exact=True).click()
    modal = page.get_by_role('dialog')
    modal.locator('textarea').fill('图书 图书编号 书名\n读者 读者编号 姓名')
    modal.locator('.dm-primary').click()
    apply(page)
    button(page, '导出图片').click()
    svg = download(page, '下载分图 · 图书 · SVG')
    diagram = ElementTree.fromstring(svg)
    assert len(diagram.findall('{*}ellipse')) == 2
    assert '图书编号' in list(diagram.itertext()) and diagram.find('.//{*}image') is None
    with ZipFile(io.BytesIO(download(page, '下载分图 SVG ZIP'))) as parts:
        assert all(n.endswith('.svg') for n in parts.namelist())
        assert parts.read(next(n for n in parts.namelist() if n.endswith('-图书.svg'))) == svg
    assert download(page, '下载分图 · 图书 · PNG').startswith(b'\x89PNG')
    page.keyboard.press('Escape')

    tab(page, 'er')
    page.locator('.er-code').fill("CREATE TABLE users (id INT PRIMARY KEY, name TEXT COMMENT '姓名');"
                                  "CREATE TABLE orders (id INT PRIMARY KEY, user_id INT REFERENCES users(id));")
    with ZipFile(io.BytesIO(download(page, '数据库设计 Word'))) as doc:
        types = ElementTree.fromstring(doc.read('[Content_Types].xml'))
        assert types.find('{*}Default[@Extension="svg"]').get('ContentType') == 'image/svg+xml'
        rels = ElementTree.fromstring(doc.read('word/_rels/document.xml.rels'))
        targets = {r.get('Id'): 'word/' + r.get('Target') for r in rels}
        embed = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed'
        blips = ElementTree.fromstring(doc.read('word/document.xml')).findall('.//{*}blip')
        assert len(blips) == 3
        for i, blip in enumerate(blips):
            assert doc.read(targets[blip.get(embed)]).startswith(b'\x89PNG')
            extension = blip.find('.//{http://schemas.microsoft.com/office/drawing/2016/SVG/main}svgBlip')
            data = doc.read(targets[extension.get(embed)])
            assert b'paint-order' not in data and b'data-er-' not in data
            fig = ElementTree.fromstring(data)
            assert fig.find('.//{*}image') is None
            if i == 0:
                assert {'1', 'N'} <= set(fig.itertext())
            else:
                assert len(fig.findall('{*}ellipse')) == 2
    page.close()


def bundle(ctx):
    page = start(ctx)
    picker = page.locator('.project-picker')
    picker.click()
    page.locator('.shelf-tabs button').nth(1).click()
    page.locator('.shelf-example').click()
    expect(picker).to_contain_text('公寓报修管理系统')
    picker.click()
    button(page, '批量导出').click()
    options = page.locator('.bundle-options')
    expect(options.locator('.bundle-list input:checked')).to_have_count(9)
    expect(page.get_by_label('附带 SQL 原文')).not_to_be_checked()
    expect(page.get_by_label('生成 Word 三线表')).not_to_be_checked()
    page.get_by_label('Visio').check()
    page.get_by_label('draw.io').check()
    page.get_by_label('生成 Word 三线表').check()
    page.get_by_label('起始编号').fill('11')
    page.get_by_label('压缩包名称').fill('../repair')
    data = download(page, '下载 ZIP')
    with ZipFile(io.BytesIO(data)) as archive:
        assert archive.testzip() is None
        names = [name for name in archive.namelist() if not name.endswith('/')]
        assert len(names) == 38 and len(set(names)) == 38
        assert not any(name.endswith('.sql') or '..' in name or name.startswith('/') for name in names)
        for ext in ['png', 'svg', 'drawio', 'vsdx']:
            files = sorted(n for n in names if n.endswith('.' + ext))
            assert [int(n.split('/')[1][:2]) for n in files] == list(range(11, 20))
            for name in files:
                raw = archive.read(name)
                if ext == 'png':
                    assert raw[:8] == b'\x89PNG\r\n\x1a\n' and len(raw) > 2000
                elif ext == 'vsdx':
                    with ZipFile(io.BytesIO(raw)) as drawing:
                        assert drawing.testzip() is None
                        ElementTree.fromstring(drawing.read('visio/pages/page1.xml'))
                else:
                    tree = ElementTree.fromstring(raw)
                    assert tree.tag.split('}')[-1] in ('svg', 'mxfile', 'mxGraphModel')
        word = archive.read(next(n for n in names if n.endswith('.docx')))
        with ZipFile(io.BytesIO(word)) as doc:
            xml = ElementTree.fromstring(doc.read('word/document.xml'))
            assert len(xml.findall('.//{*}tbl')) == 6 and len(xml.findall('.//{*}tr')) == 33
        exported = archive.read(next(n for n in names if n.endswith('.json')))
        content = json.loads(exported)
        assert len(content['drawings']) == 9 and content['format'] == 'se-diagram-project'
        assert all(d['diagram']['nodes'] for d in content['drawings'])
        assert 'CREATE TABLE' not in exported.decode()

    menu(page, '批量导出')
    button(page, '取消全选').click()
    expect(button(page, '下载 ZIP')).to_be_disabled()
    options.locator('.bundle-list label').filter(has_text='总体ER图').click()
    page.get_by_label('PNG', exact=True).uncheck()
    page.get_by_label('附带 SQL 原文').check()
    with ZipFile(io.BytesIO(download(page, '下载 ZIP'))) as archive:
        names = [n for n in archive.namelist() if not n.endswith('/')]
        assert len(names) == 3
        sql = archive.read(next(n for n in names if n.endswith('.sql')))
        assert sql == (ROOT / 'src/data/repair.sql').read_bytes()
        project = json.loads(archive.read(next(n for n in names if n.endswith('.json'))))
        assert [d['type'] for d in project['drawings']] == ['er']
    # A failed raster must neither suppress other files nor reuse partial output on retry.
    menu(page, '批量导出')
    button(page, '取消全选').click()
    options.locator('.bundle-list label').first.click()
    page.evaluate('''() => {
      const decode = Image.prototype.decode
      Image.prototype.decode = function() {
        Image.prototype.decode = decode
        return Promise.reject(new Error('simulated decode failure'))
      }
    }''')
    button(page, '下载 ZIP').click()
    expect(page.locator('.bundle-warning')).to_contain_text('png/')
    with ZipFile(io.BytesIO(download(page, '下载已生成文件'))) as archive:
        assert any(n.endswith('.svg') for n in archive.namelist())
        assert 'notes.txt' in archive.namelist() and not any(n.endswith('.png') for n in archive.namelist())
    with ZipFile(io.BytesIO(download(page, '重新打包'))) as archive:
        assert any(n.endswith('.png') for n in archive.namelist())
        assert 'notes.txt' not in archive.namelist()
    for width in [390, 320]:
        page.set_viewport_size({'width': width, 'height': 814})
        picker.click()
        page.locator('.shelf-tabs button').nth(1).click()
        expect(page.locator('.shelf-example')).to_be_visible()
        assert page.locator('dialog[open]').evaluate('(d) => d.scrollWidth <= d.clientWidth+1 && d.offsetWidth <= innerWidth')
        button(page, '返回画布').click()
    page.close()


def review_names(ctx):
    from testLocalModels import SQL
    page = start(ctx)
    tab(page, 'er')
    page.locator('.er-code').fill(SQL)
    button(page, '生成 ER 图').click()
    reviewed = page.locator('#er-relation-list [data-model-label] .er-name input')
    expect(reviewed).to_have_count(1)
    expect(reviewed).to_have_value('发送')
    page.locator('.er-review').click()
    expect(reviewed).to_be_focused()
    tab(page, 'class')
    tab(page, 'er')
    expect(reviewed).to_have_value('发送')
    page.reload()
    expect(reviewed).to_have_value('发送')
    button(page, '改用规则「关联」').click()
    expect(page.locator('.draft-state')).to_have_count(1)
    expect(reviewed).to_have_count(0)
    apply(page)
    expect(page.locator('.canvas-content svg text').filter(has_text='关联').first).to_be_visible(timeout=32000)
    page.locator('.history-actions button').first.click()
    expect(reviewed).to_have_value('发送')
    reviewed.fill('寄送')
    apply(page)
    page.reload()
    expect(page.locator('#er-relation-list .er-name input').first).to_have_value('寄送')
    expect(page.locator('.er-review')).to_have_count(0)
    upload(page, 'new.sql', SQL.encode())
    button(page, '替换并放弃草稿').click()
    expect(reviewed).to_have_value('发送')
    data = full_project(page).decode()
    assert 'CREATE TABLE' not in data and 'modelReview' not in data
    page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=Path, default=ROOT / 'dist')
    parser.add_argument('browsers', nargs='*', default=['chromium'])
    args = parser.parse_args()
    dist = args.dist.resolve()
    assert (dist / 'index.html').is_file(), 'Build the app first'
    with sync_playwright() as playwright:
        for engine in args.browsers:
            browser = getattr(playwright, engine).launch()
            try:
                for case in [legacy_migration, drafts_and_export, flow_canvas, projects, simultaneous_edits, storage,
                             interrupted, no_storage, delayed_import, review_names, review_class_relations, split_download,
                             entity_vectors, bundle]:
                    ctx, errors = context(browser, dist)
                    try:
                        case(ctx)
                        assert not errors, errors
                        print('PASS', engine, case.__name__, flush=True)
                    finally:
                        ctx.close()
            finally:
                browser.close()
