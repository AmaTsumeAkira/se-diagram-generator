export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'n' + crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  }
  return 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}
