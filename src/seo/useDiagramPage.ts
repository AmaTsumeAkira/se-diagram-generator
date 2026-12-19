import { useEffect, useState } from 'react'
import { pageMeta, pagePath, pages, readPage, type Page } from './pages'

function syncHead(page: Page, base: string) {
  const { title, canonical, names, properties, json } = pageMeta(page)
  document.title = title
  document.head.querySelector('link[rel="canonical"]')?.setAttribute('href', canonical)
  document.head.querySelector('link[rel="license"]')?.setAttribute('href', base + 'license/')
  for (const [key, content] of Object.entries(names))
    document.head.querySelector(`meta[name="${key}"]`)?.setAttribute('content', content)
  for (const [key, content] of Object.entries(properties))
    document.head.querySelector(`meta[property="${key}"]`)?.setAttribute('content', content)
  const schema = document.getElementById('page-schema')
  if (schema) schema.textContent = json
}

function currentRoute() {
  const route = readPage(location.pathname)
  const topic = pages.find(key => key === history.state?.guideTopic) ?? route.page
  return { ...route, guide: location.hash === '#guide' ? topic : null }
}

export function useDiagramPage() {
  const [{ page, base, guide }, setRoute] = useState(currentRoute)
  useEffect(() => {
    const restore = () => setRoute(currentRoute())
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  useEffect(() => { syncHead(page, base) }, [page, base])

  const navigate = (next: Page) => {
    if (next !== page) {
      history.pushState(null, '', base + pagePath(next))
      setRoute({ page: next, base, guide: null })
    } else if (location.hash === '#workspace') {
      history.replaceState(history.state, '', location.pathname + location.search)
    }
    window.scrollTo(0, 0)
  }
  // One history entry per opening. Reading another topic never changes the editor.
  const showGuide = (topic: Page) => {
    if (!guide) history.pushState({ openedGuide: true, guideTopic: topic }, '', '#guide')
    else history.replaceState({ ...history.state, guideTopic: topic }, '')
    setRoute({ page, base, guide: topic })
  }
  const closeGuide = () => {
    if (history.state?.openedGuide) {
      history.back()
    } else {
      // A directly opened #guide link has no underlying editor entry to go back to.
      history.replaceState(null, '', location.pathname + location.search)
      setRoute(currentRoute())
    }
  }
  return { page, base, navigate, guide, showGuide, closeGuide, active: page === 'home' ? 'usecase' as const : page }
}
