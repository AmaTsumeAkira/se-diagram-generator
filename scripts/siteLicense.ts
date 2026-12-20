import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const read = (file: string) => readFileSync(file, 'utf8').trim()

/** One source of truth for the repository, both static deployments and the dev server. */
export function licensePage(dev: boolean) {
  const [heading, subtitle, copyright, ...sections] = read('LICENSE').split('\n')
  const notices = dev ? '/THIRD_PARTY_NOTICES.md' : '../third-party-licenses.txt'
  const body = renderToStaticMarkup(createElement('main', null,
    createElement('a', { href: '../' }, '← 软件工程图生成器'),
    createElement('h1', null, heading),
    createElement('div', { lang: 'en' }, subtitle),
    createElement('p', null, copyright),
    createElement('aside', null, '未经书面授权，禁止商用本软件、训练样例和模型。你可以商用自己绘制的图和导出的文档。'),
    ...sections.filter(Boolean).map(line => createElement(
      /^[一二三四五六]、|^English summary/.test(line) ? 'h2' : 'p',
      { key: line, lang: /^[a-z]/i.test(line) ? 'en' : undefined },
      line === 'https://lct.fromakira.cn/' ? createElement('a', { href: line }, line) : line,
    )),
    createElement('hr'),
    createElement('a', { href: notices }, '第三方许可与源码 · Third-party notices'),
  ))
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,follow"><title>非商用许可 · 软件工程图生成器</title>
<style>
body{margin:0;color:#162d2c;font:16px/1.8 system-ui,sans-serif}
main{max-width:46rem;margin:auto;padding:clamp(20px,5vw,64px) 22px;overflow-wrap:anywhere}
a{color:#0f766e;text-underline-offset:4px}h1,h2{line-height:1.4}
h1{font-size:clamp(22px,4vw,30px);margin:1em 0 .4em;text-wrap:balance}h2{font-size:20px;margin-top:2em}
h1+div,h1+div+p{font-size:14px;color:#526968}hr{border:0;border-top:1px solid #d6e2df;margin:2em 0 1em}
aside{background:#eff9f6;padding:12px 16px;border-left:3px solid #0f766e}
@media (prefers-color-scheme:dark){
body{background:#101918;color:#edf6f4}a{color:#64deca}h1+div,h1+div+p{color:#a0b6b2}
aside{background:#193f39;border-color:#64deca}hr{border-color:#304341}
}
</style></head><body>${body}</body></html>\n`
}

/** CSS, the separate ELK worker and JSZip's prebuilt browser bundle are opaque to Vite's main chunk scan. */
export function thirdPartyLicenses(viteText: string) {
  const additional = [
    ['elkjs', 'LICENSE.md'], ['tailwindcss', 'LICENSE'], ['rolldown', 'LICENSE'],
    ['vite', 'LICENSE.md'], ['jszip/node_modules/pako', 'LICENSE', 'lib/zlib/README'],
    ['setimmediate', 'LICENSE.txt'], ['lie', 'license.md'], ['immediate', 'LICENSE.txt'],
  ].map(([dir, ...files]) => {
    const root = 'node_modules/' + dir + '/'
    const pkg = JSON.parse(read(root + 'package.json'))
    const text = files.map(file => read(root + file)).join('\n\n')
    const notice = dir === 'vite' ? text.split('# Licenses of bundled dependencies')[0].trim() : text
    return '## ' + pkg.name + ' - ' + pkg.version + ' (' + pkg.license + ')\n\n' + notice
  })
  return [
    '第三方组件沿用各自的许可。Third-party components retain their own licenses.',
    'JSZip is used under MIT. The upstream file also lists the alternative GPL terms.',
    'elkjs is used under EPL-2.0. Copyright (c) 2017 Kiel University and others. Unmodified upstream sources:',
    'https://github.com/kieler/elkjs/tree/0.12.0\nhttps://github.com/eclipse/elk/tree/v0.12.0',
    viteText.trim(), ...additional, '',
  ].join('\n\n')
}
