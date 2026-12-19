import roleUrl from '../models/roles.json?url'
import type { RolePredictor } from './sqlRoleModel'

let cached: RolePredictor | undefined

/** Cache successes only. A missing model must never block local SQL or invoke a remote AI service. */
export async function loadLocalRoles(signal: AbortSignal): Promise<RolePredictor | undefined> {
  if (signal.aborted || cached) return cached
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, 1500)
  try {
    const result = await Promise.race([
      new Promise<undefined>(resolve => controller.signal.addEventListener('abort', () => resolve(undefined), { once: true })),
      (async () => {
        const [{ rolePredictor }, response] = await Promise.all([
          import('./sqlRoleModel'),
          fetch(roleUrl, { signal: controller.signal, mode: 'same-origin', redirect: 'error', credentials: 'omit' }),
        ])
        if (!response.ok || controller.signal.aborted) return
        const body = await response.text()
        if (controller.signal.aborted || body.length > 256_000) return
        return rolePredictor(JSON.parse(body))
      })(),
    ])
    if (result && !controller.signal.aborted) cached = result
    return cached
  } catch {
    return
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    controller.abort()
  }
}
