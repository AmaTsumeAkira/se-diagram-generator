import { diagramGuides } from '../data/diagramGuides'
import type { DiagramType } from '../types/diagram'
import { TAB_KEYS } from '../utils/configSerialize'

export const site = 'https://lct.fromakira.cn/'
export const brand = '软件工程图生成器'
export const homeDescription = '免费在线绘制用例图、功能结构图、程序流程图、实体属性图、ER 图、时序图、类图、活动图和部署图。支持 SQL 建表语句和 Mermaid 导入，可导出 PNG、SVG、draw.io 和 Visio 文件。'
export type Page = DiagramType | 'home'
export const pages: Page[] = ['home', ...TAB_KEYS]

export function pagePath(page: Page) {
  return page === 'home' ? '' : diagramGuides[page].slug + '/'
}

/** Derive the mount point once, including for a direct visit to a GitHub Pages subdirectory. */
export function readPage(pathname: string): { page: Page; base: string } {
  const path = pathname.replace(/\/index\.html$/, '/').replace(/\/?$/, '/')
  const page = TAB_KEYS.find(key => path.endsWith('/' + pagePath(key))) ?? 'home'
  return { page, base: path.slice(0, path.length - pagePath(page).length) }
}

export function pageMeta(page: Page) {
  const guide = page === 'home' ? null : diagramGuides[page]
  const title = guide ? guide.title + ' | ' + brand : '软件工程图生成器 | 在线绘制 UML、程序流程图与 SQL 转 ER 图'
  const description = guide?.description ?? homeDescription
  const canonical = site + pagePath(page)
  const image = site + 'share.png'
  const names = { description, 'twitter:title': title, 'twitter:description': description }
  const properties = { 'og:title': title, 'og:description': description, 'og:url': canonical }
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': site + '#site', url: site, name: brand, alternateName: 'SE Diagram Generator', inLanguage: 'zh-CN' },
      {
        '@type': 'WebApplication', '@id': site + '#app', name: brand, url: site, description: homeDescription,
        applicationCategory: 'DesignApplication', operatingSystem: 'Web', inLanguage: ['zh-CN', 'en'],
        offers: { '@type': 'Offer', price: 0, priceCurrency: 'CNY' },
        author: { '@type': 'Person', name: 'AmaTsumeAkira' }, image,
      },
      {
        '@type': 'WebPage', '@id': canonical + '#page', url: canonical, name: title, description, inLanguage: 'zh-CN',
        isPartOf: { '@id': site + '#site' }, mainEntity: { '@id': site + '#app' },
        ...(guide ? {
          image: site + 'examples/' + guide.slug + '.svg',
          breadcrumb: {
            '@type': 'BreadcrumbList', itemListElement: [
              { '@type': 'ListItem', position: 1, name: brand, item: site },
              { '@type': 'ListItem', position: 2, name: guide.heading, item: canonical },
            ],
          },
        } : { image }),
      },
    ],
  }
  return { title, canonical, names, properties, image, json: JSON.stringify(schema).replaceAll('<', '\\u003c') }
}
