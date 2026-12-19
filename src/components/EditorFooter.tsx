import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { safeGetItem, safeSetItem } from '../hooks/useDiagramPersistence'
import { parseVisitStats, recordVisit, type VisitStats } from '../utils/visitStats'

function cachedStats(key: string) {
  try {
    return parseVisitStats(JSON.parse(safeGetItem(key) ?? 'null'))
  } catch {
    return null
  }
}

/** Mounted per page, independent of editor remounts caused by import, undo or reset. */
export default function EditorFooter({ base, path }: { base: string; path: string }) {
  const { t } = useTranslation()
  const cacheKey = 'diagram-visits:' + path
  const [stats, setStats] = useState<VisitStats | null>(() => cachedStats(cacheKey))
  const [cached, setCached] = useState(false)
  useEffect(() => {
    let current = true
    // StrictMode tears down the first effect synchronously. Do not send an extra hit.
    queueMicrotask(async () => {
      if (!current) return
      const counts = await recordVisit(path)
      if (!current) return
      if (counts) {
        safeSetItem(cacheKey, JSON.stringify(counts))
        setStats(counts)
      } else {
        setCached(true)
      }
    })
    return () => { current = false }
  }, [path, cacheKey])

  return <footer className="editor-footer">
    {stats && <div>
      {cached && <span>{t('stats.cached')}</span>}
      <span>{t('stats.sitePv')} {stats.site_pv}</span>
      <span>{t('stats.pagePv')} {stats.page_pv}</span>
      <span>{t('stats.siteUv')} {stats.site_uv}</span>
    </div>}
    <div>
      <span>{t('footer.copyright')}</span>
      <a href={base + 'license/'} target="_blank" rel="noopener noreferrer">{t('footer.license')}</a>
      <a href="https://beian.miit.gov.cn" target="_blank" rel="noopener noreferrer">{t('footer.icp')}</a>
    </div>
  </footer>
}
