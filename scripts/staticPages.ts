import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Plugin } from 'vite'
import Guide from '../src/seo/Guide'
import { diagramGuides } from '../src/data/diagramGuides'
import { brand, pageMeta, pages, pagePath, readPage, site, type Page } from '../src/seo/pages'
import { TAB_KEYS } from '../src/utils/configSerialize'
import { buildDiagramExamples } from './diagramExamples'
import { licensePage, thirdPartyLicenses } from './siteLicense'

function renderPage(template: string, page: Page) {
  const base = page === 'home' ? './' : '../'
  const { title, names, properties, image, canonical, json } = pageMeta(page)
  const head = [
    createElement('title', null, title),
    createElement('link', { rel: 'canonical', href: canonical }),
    createElement('link', { rel: 'license', href: base + 'license/' }),
    ...Object.entries({ ...names, 'twitter:card': 'summary_large_image', 'twitter:image': image })
      .map(([name, content]) => createElement('meta', { name, content })),
    ...Object.entries({
      ...properties, 'og:site_name': brand, 'og:locale': 'zh_CN', 'og:type': 'website',
      'og:image': image, 'og:image:width': '1200', 'og:image:height': '630',
      'og:image:alt': '软件工程图生成器与程序流程图示例',
    }).map(([property, content]) => createElement('meta', { property, content })),
  ].map(tag => renderToStaticMarkup(tag)).join('\n    ')
  const guide = renderToStaticMarkup(createElement(Guide, { page, base }))
  return template
    .replace('</head>', () => head + '\n    <script type="application/ld+json" id="page-schema">' + json + '</script>\n  </head>')
    .replace('<!--diagram-guide-->', () => guide)
}

function buildAssets() {
  const sitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...pages.map(page => '  <url><loc>' + site + pagePath(page) + '</loc></url>'),
    '</urlset>\n',
  ].join('\n')
  const files = new Map([['sitemap.xml', sitemap]])
  const examples = buildDiagramExamples()
  for (const key of TAB_KEYS) files.set('examples/' + diagramGuides[key].slug + '.svg', examples[key])
  return files
}

/** Keep one hashed application bundle. Every route also works on a plain static file host. */
export function staticPages(): Plugin {
  return {
    name: 'diagram-static-pages',
    configureServer(server) {
      const assets = buildAssets()
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0].slice(1) ?? ''
        if (path === 'license/' || path === 'license/index.html') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.end(licensePage(true))
          return
        }
        const asset = assets.get(path)
        if (!asset) return next()
        res.setHeader('Content-Type', path.endsWith('.svg') ? 'image/svg+xml' : 'application/xml; charset=utf-8')
        res.end(asset)
      })
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (!ctx.server) return
        const path = (ctx.originalUrl ?? ctx.path).split('?')[0]
        return renderPage(html, readPage(path).page)
      },
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        function template(name: string) {
          const entry = bundle[name]
          if (entry?.type !== 'asset' || typeof entry.source !== 'string' || !entry.source.includes('<!--diagram-guide-->'))
            throw new Error('Missing diagram template in ' + name)
          return { entry, html: entry.source }
        }
        // Vite resolves relative assets at each depth. Publish the nested template only at real URLs.
        const root = template('index.html')
        const nested = template('src/diagram.html')
        root.entry.source = renderPage(root.html, 'home')
        delete bundle['src/diagram.html']
        const notices = bundle['third-party-licenses.txt']
        if (notices?.type !== 'asset' || typeof notices.source !== 'string') throw new Error('Missing Vite licenses')
        notices.source = thirdPartyLicenses(notices.source)
        this.emitFile({ type: 'asset', fileName: 'license/index.html', source: licensePage(false) })
        for (const key of TAB_KEYS) {
          this.emitFile({ type: 'asset', fileName: pagePath(key) + 'index.html', source: renderPage(nested.html, key) })
        }
        for (const [fileName, source] of buildAssets()) this.emitFile({ type: 'asset', fileName, source })
      },
    },
  }
}
