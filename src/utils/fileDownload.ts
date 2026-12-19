/** Keep numbering and extensions outside the user-supplied filename stem. */
export function safeFilename(raw: string) {
  const cleaned = [...raw.normalize('NFC').replace(/[\\/:*?"<>|]/g, '-')]
    .filter(c => c.charCodeAt(0) >= 32).slice(0, 60).join('').trim().replace(/^[. ]+|[. ]+$/g, '')
  return !cleaned || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned) ? 'diagram' : cleaned
}

export function downloadFile(filename: string, data: Blob | string) {
  const anchor = document.createElement('a')
  const url = typeof data === 'string' ? data : URL.createObjectURL(data)
  anchor.download = filename
  anchor.href = url
  anchor.click()
  if (typeof data !== 'string') window.setTimeout(() => URL.revokeObjectURL(url), 3000)
}
