import { useState, type MouseEvent } from 'react'
import { ArrowUp, ArrowUpRight, Check, Copy } from 'lucide-react'
import { diagramGuides } from '../data/diagramGuides'
import { TAB_KEYS } from '../utils/configSerialize'
import { brand, homeDescription, pagePath, type Page } from './pages'

interface Props {
  page: Page
  base: string
  navigate?: (page: Page) => void
}

/** This same component is rendered into the HTML files and below the live workspace. */
export default function Guide({ page, base, navigate }: Props) {
  const guide = page === 'home' ? null : diagramGuides[page]
  const [copy, setCopy] = useState<'ready' | 'copied' | 'manual'>('ready')
  const follow = (e: MouseEvent<HTMLAnchorElement>, key: Page) => {
    if (!navigate || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    navigate(key)
    document.getElementById('workspace')?.focus({ preventScroll: true })
  }
  const copyExample = async () => {
    if (!guide) return
    try {
      await navigator.clipboard.writeText(guide.example)
      setCopy('copied')
    } catch {
      setCopy('manual')
    }
  }

  return <section id="guide" lang="zh-CN" tabIndex={-1} aria-labelledby="guide-title">
    <div className="guide-wrap">
      <div className="guide-head">
        <a href={base} onClick={e => follow(e, 'home')}>
          <img src={base + 'favicon.svg'} width="28" height="28" alt="" />{brand}
        </a>
        {navigate && <a className="guide-return" href="#workspace" onClick={e => follow(e, page)}>
          返回编辑器 <ArrowUp size={16} aria-hidden />
        </a>}
      </div>
      <h1 id="guide-title">{guide?.heading ?? '在线绘制软件工程图'}</h1>
      <p className="guide-summary">{guide?.description ?? homeDescription}</p>
      {!navigate && <noscript><p>阅读教程和查看示例无需 JavaScript。启用 JavaScript 后即可在本页编辑和导出图表。</p></noscript>}
      {guide && <>
        <div className="guide-columns">
          <div>
            <h2>绘制步骤</h2>
            <ol>{guide.steps.map(step => <li key={step}>{step}</li>)}</ol>
            <p className="guide-tip">{guide.tip}</p>
          </div>
          <figure>
            <a href={base + 'examples/' + guide.slug + '.svg'} target="_blank" rel="noopener">
              <img src={base + 'examples/' + guide.slug + '.svg'} alt={guide.exampleLabel + ' · 生成效果'} loading="lazy" />
              <span className="guide-caption">查看示例原图 <ArrowUpRight size={15} aria-hidden /></span>
            </a>
          </figure>
        </div>
        <div className="guide-code">
          <div><h2>{guide.exampleLabel}</h2>
            {navigate && <button type="button" onClick={copyExample} aria-live="polite">
              {copy === 'copied' ? <Check size={15} /> : <Copy size={15} />}
              {copy === 'copied' ? '已复制' : copy === 'manual' ? '请选中文本复制' : '复制示例'}
            </button>}
          </div>
          <pre><code>{guide.example}</code></pre>
        </div>
      </>}
      <nav aria-label="绘图指南">
        <h2>{guide ? '其他图表' : '选择图表并查看示例'}</h2>
        <div className={guide ? 'guide-related' : 'guide-list'}>
          {TAB_KEYS.filter(key => key !== page).map(key => {
            const item = diagramGuides[key]
            return <a href={base + pagePath(key)} key={key} onClick={e => follow(e, key)}>
              <span>{item.heading} <ArrowUpRight size={15} aria-hidden /></span>
              {!guide && <p>{item.description}</p>}
            </a>
          })}
        </div>
      </nav>
    </div>
  </section>
}
