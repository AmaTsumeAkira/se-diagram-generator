/** HTTP interoperability with Vercount. Only send the public page address and a first-visit flag. */
export interface VisitStats {
  site_pv: number
  page_pv: number
  site_uv: number
}

function isCount(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
}

export function parseVisitStats(value: unknown): VisitStats | null {
  if (!value || typeof value !== 'object') return null
  // The live v2 endpoint wraps counters in {status: "success", data}.
  // Our per-page cache contains just the three counters.
  if ('status' in value && value.status !== 'success') return null
  const counters = 'data' in value ? value.data : value
  if (!counters || typeof counters !== 'object') return null
  const { site_pv, page_pv, site_uv } = counters as Partial<VisitStats>
  return isCount(site_pv) && isCount(page_pv) && isCount(site_uv) ? { site_pv, page_pv, site_uv } : null
}

// Keep the marker used by existing visitors. No user ID or browser fingerprint.
let countedHere = false
const markerSeconds = 365 * 24 * 60 * 60
function knownVisitor(name: string) {
  if (countedHere) return true
  try {
    return document.cookie.split(';').some(entry => entry.trim() === name + '=1')
  } catch {
    return false
  }
}

async function postVisit(path: string, marker: string) {
  const isNewUv = !knownVisitor(marker)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch('https://events.vercount.one/api/v2/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: location.origin + path, isNewUv }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    if (!response.ok) return null
    const stats = parseVisitStats(await response.json())
    if (stats && isNewUv) {
      countedHere = true
      try {
        // Wait for the browser's shared cookie store before releasing the cross-tab lock.
        // document.cookie can return before a second renderer observes the write.
        if (location.protocol === 'https:' && typeof cookieStore !== 'undefined') {
          await cookieStore.set({ name: marker, value: '1', path: '/', sameSite: 'lax',
            expires: Date.now() + markerSeconds * 1000 })
        } else {
          document.cookie = marker + '=1; Path=/; Max-Age=' + markerSeconds + '; SameSite=Lax' +
            (location.protocol === 'https:' ? '; Secure' : '')
        }
      } catch { /* Cookies can be disabled. Keep this page session deduplicated. */ }
    }
    return stats
  } catch {
    // Never retry a POST automatically. A timed-out hit may already have been counted.
    return null
  } finally {
    clearTimeout(timer)
  }
}

let firstVisit: Promise<VisitStats | null> | undefined
export async function recordVisit(path: string): Promise<VisitStats | null> {
  if (!/^https?:$/.test(location.protocol)) return null
  const marker = 'vercount_uv_' + location.hostname.replaceAll('.', '_')
  const send = () => postVisit(path, marker)
  if (knownVisitor(marker)) return send()
  // Only serialize first visits. Recheck the cookie after another tab or page has finished.
  try {
    if (navigator.locks) return await navigator.locks.request(marker, send)
  } catch { /* Private browsing may block Web Locks. */ }
  const result = (firstVisit ?? Promise.resolve()).then(send)
  firstVisit = result
  return result
}
