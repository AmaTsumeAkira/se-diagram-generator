import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import ts from 'typescript'

export const sha256 = (data: string) => createHash('sha256').update(data).digest('hex')

/** Track relative training modules including transitive feature extraction and layout rules. */
export function trainingInputs() {
  const sources = new Map<string, string>()
  function visit(file: string) {
    if (sources.has(file)) return
    const source = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
    sources.set(file, sha256(source))
    for (const { fileName } of ts.preProcessFile(source).importedFiles) {
      if (!fileName.startsWith('.')) continue
      const child = posix.join(posix.dirname(file), fileName)
      visit(posix.extname(child) ? child : child + '.ts')
    }
  }
  visit('scripts/train/trainModels.ts')
  if (!sources.has('scripts/train/trainRoles.ts') || !sources.has('scripts/train/trainGrid.ts') || !sources.has('scripts/train/trainRoutes.ts')) {
    throw new Error('All training recipes must be included in the manifest')
  }
  return Object.fromEntries([...sources].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
}

/** Never save on verification, or reload a running editor for a byte-identical result. */
export function saveOrCheck(file: string, content: string, check: boolean) {
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return
  if (check) throw new Error(file + ' differs from the reproducible training output')
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.' + process.pid + '.tmp'
  writeFileSync(tmp, content)
  renameSync(tmp, file)
}
