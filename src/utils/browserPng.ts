import { fitPngScale } from './pngScale'

/** Render from document coordinates. The canvas pan and zoom must never enter a PNG. */
export async function svgToPng(svg: string, signal: AbortSignal, requested = 2) {
  signal.throwIfAborted()
  const image = new Image()
  const canvas = document.createElement('canvas')
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    image.src = url
    await image.decode()
    signal.throwIfAborted()
    const w = image.naturalWidth, h = image.naturalHeight
    if (!w || !h) throw new Error('Invalid SVG dimensions')
    // Use a smaller scale for large diagrams to avoid exceeding canvas limits.
    const scale = fitPngScale(w, h, requested)
    canvas.width = Math.max(1, Math.floor(w * scale))
    canvas.height = Math.max(1, Math.floor(h * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = canvas.toDataURL('image/png')
    if (png === 'data:,') throw new Error('PNG exceeds canvas capacity')
    return { url: png, scale }
  } finally {
    // Release the backing surface before starting the next file in a batch.
    canvas.width = canvas.height = 1
    URL.revokeObjectURL(url)
  }
}
