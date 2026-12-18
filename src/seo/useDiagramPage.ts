import { useEffect, useState } from 'react'
import { pageMeta, pagePath, readPage, type Page } from './pages'

function syncHead(page: Page) {
  const { title, canonical, names, properties, json } = pageMeta(page)
  document.title = title
  document.head.querySelector('link[rel="canonical"]')?.setAttribute('href', canonical)
  for (const [key, content] of Object.entries(names))
    document.head.querySelector(`meta[name="${key}"]`)?.setAttribute('content', content)
  for (const [key, content] of Object.entries(properties))
    document.head.querySelector(`meta[property="${key}"]`)?.setAttribute('content', content)
  const schema = document.getElementById('page-schema')
  if (schema) schema.textContent = json
}

export function useDiagramPage() {
  const [{ page, base }, setRoute] = useState(() => readPage(location.pathname))
  useEffect(() => {
    const restore = () => setRoute(readPage(location.pathname))
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  useEffect(() => { syncHead(page) }, [page])

  const navigate = (next: Page) => {
    if (next !== page) {
      history.pushState(null, '', base + pagePath(next))
      setRoute({ page: next, base })
    } else if (location.hash === '#guide' || location.hash === '#workspace') {
      history.replaceState(history.state, '', location.pathname + location.search)
    }
    window.scrollTo(0, 0)
  }
  return { page, base, navigate, active: page === 'home' ? 'usecase' as const : page }
}
