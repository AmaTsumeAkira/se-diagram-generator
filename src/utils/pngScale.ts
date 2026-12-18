const MAX_SIDE = 16_384
const MAX_PIXELS = 32_000_000

/** A rasterizer can round either dimension up. Keep both integer limits intact. */
export function fitPngScale(width: number, height: number, requested = 2): number {
  if (![width, height, requested].every(n => Number.isFinite(n) && n > 0)) return 0
  const fits = (zoom: number) => {
    const w = Math.ceil(width * zoom), h = Math.ceil(height * zoom)
    return w <= MAX_SIDE && h <= MAX_SIDE && w * h <= MAX_PIXELS
  }
  let high = Math.min(requested, MAX_SIDE / Math.max(width, height))
  if (fits(high)) return high
  let low = 0
  for (let i = 0; i < 32; i++) {
    const mid = (low + high) / 2
    if (fits(mid)) low = mid
    else high = mid
  }
  return low
}
