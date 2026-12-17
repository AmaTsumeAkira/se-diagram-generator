import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'vite'

// Keep the developer's tabs, Vite cache and local storage separate from the test session.
const dev = await createServer({
  cacheDir: 'node_modules/.vite-test', server: { host: '127.0.0.1', port: 5185, open: false },
})
try {
  await dev.listen()
  const address = dev.httpServer?.address()
  if (!address || typeof address === 'string') throw new Error('Test server did not start')
  const child = spawn('python3', ['-u', 'docs/audit-2026-12-17/editor.py'], {
    stdio: 'inherit', env: { ...process.env, DIAGRAM_TEST_PORT: String(address.port) },
  })
  const [code] = await once(child, 'exit')
  process.exitCode = code ?? 1
} finally {
  await dev.close()
}
