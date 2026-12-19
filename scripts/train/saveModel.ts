import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

/** Reproducibility checks must not reload a running Vite editor. */
export function saveModel(name: 'roles' | 'grid', content: string) {
  const dir = new URL('../../src/models/', import.meta.url)
  const file = new URL(name + '.json', dir)
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, content)
}
