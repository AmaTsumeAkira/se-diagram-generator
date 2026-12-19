import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const read = (file: string) => readFileSync(file, 'utf8')
const lock = JSON.parse(read('package-lock.json')).packages as Record<string, {
  dev?: boolean; optional?: boolean; license?: string; version: string
}>
const declaration = 'SEE LICENSE IN LICENSE'
assert.equal(JSON.parse(read('package.json')).license, declaration)
assert.equal(lock[''].license, declaration)
assert.match(read('README.md'), /\]\(LICENSE\)/)

// Review new license identifiers before publishing. Dual licenses must match an explicit choice.
const reviewed = new Set(['0BSD', 'BSD-3-Clause', 'MIT', 'ISC', 'Apache-2.0', '(MIT AND Zlib)'])
let checked = 0
for (const [dir, entry] of Object.entries(lock)) {
  if (!dir) continue
  assert.doesNotMatch(dir, /node_modules\/@vercount\//)
  if (entry.dev) continue
  const path = dir + '/package.json'
  if (entry.optional && !existsSync(path)) continue // Native builds for other operating systems.
  const { name, version, license } = JSON.parse(read(path))
  assert.equal(version, entry.version, dir)
  const approved = reviewed.has(license) ||
    (name === 'jszip' && version === '3.10.1' && license === '(MIT OR GPL-3.0-or-later)') ||
    (name === 'elkjs' && version === '0.12.0' && license === 'EPL-2.0 OR GPL-3.0-or-later') ||
    (/^(?:@resvg\/resvg-js|lightningcss)(?:-|$)/.test(name) && license === 'MPL-2.0')
  assert.ok(approved, 'Review license and update notices for ' + name + '@' + version + ' (' + license + ')')
  checked++
}

const license = read('LICENSE')
const page = read('dist/license/index.html')
for (const term of ['禁止未经授权的商业使用', '商用自己的导出物', '不追溯改变历史版本', 'Third-party terms']) {
  assert.ok(license.includes(term) && page.includes(term), term)
}
assert.ok(page.includes('../third-party-licenses.txt'))
const notices = read('dist/third-party-licenses.txt')
for (const component of ['react', 'react-dom', '@xyflow/react', 'lucide-react', 'dagre', 'i18next',
  'jszip', 'pako', 'tailwindcss', 'elkjs']) {
  assert.ok(notices.includes('## ' + component + ' - '), 'Missing notice for ' + component)
}
assert.ok(notices.includes('JSZip is used under MIT') && notices.includes('elkjs is used under EPL-2.0'))
assert.ok(notices.includes('https://github.com/kieler/elkjs/tree/0.12.0'))
assert.doesNotMatch(notices, /@vercount\//)
console.log('PASS license page, notices and', checked, 'installed production dependency declarations')
