import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { saveOrCheck, sha256, trainingInputs } from './archive.ts'

const check = process.argv[2] === '--check'
if (process.argv.length !== (check ? 3 : 2)) throw new Error('Expected no arguments or --check')

function git(...args: string[]) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null // Source archives need not have a .git directory.
  }
}

const started = new Date()
const inputs = trainingInputs()
const { roles } = await import('./trainRoles.ts')
const { grid } = await import('./trainGrid.ts')
const { routes } = await import('./trainRoutes.ts')
const models = { roles, grid, routes }
const outputs = Object.entries(models).map(([name, { content, training }]) => ({
  file: 'src/models/' + name + '.json', sha256: sha256(content), bytes: Buffer.byteLength(content), training,
}))
const manifest = { format: 1, inputs, outputs }
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

if (!check) {
  const status = git('status', '--porcelain', '--', ...Object.keys(inputs), 'package-lock.json')
  const run = {
    started: started.toISOString(), completed: new Date().toISOString(),
    node: process.version, platform: process.platform, arch: process.arch,
    commit: git('rev-parse', 'HEAD'), modifiedInputs: status === null ? null : !!status,
    lockSha256: sha256(readFileSync('package-lock.json', 'utf8')), manifest,
  }
  for (const { content } of Object.values(models)) {
    saveOrCheck('.model-training/weights/' + sha256(content) + '.json', content, false)
  }
  saveOrCheck('.model-training/runs/' + run.started.replaceAll(':', '-') + '.json', json(run), false)
}
for (const [name, { content }] of Object.entries(models)) {
  saveOrCheck('src/models/' + name + '.json', content, check)
}
saveOrCheck('docs/models/manifest.json', json(manifest), check)
console.log(check ? 'Verified' : 'Trained', outputs)
