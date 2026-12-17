import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, Database, FileJson, FileText } from 'lucide-react'
import ModalFrame from './ModalFrame'
import type { Node, Edge } from '@xyflow/react'
import type { DiagramNodeData } from '../../types/diagram'
import { configsToJson } from '../../utils/configSerialize'

interface Props {
  configs: Record<string, { nodes: Node<DiagramNodeData>[]; edges: Edge[] }>
  onClose: () => void
}

function configToQuickText(nodes: Node<DiagramNodeData>[], edges: Edge[], type: string): string {
  if (type === 'structure') {
    const childrenMap = new Map<string, string[]>()
    const parentMap = new Map<string, string>()
    edges.forEach((e) => {
      const list = childrenMap.get(e.source) || []
      list.push(e.target); childrenMap.set(e.source, list)
      parentMap.set(e.target, e.source)
    })
    const rootId = nodes.find((n) => !parentMap.has(n.id))?.id
    if (!rootId) return ''
    const rootNode = nodes.find((n) => n.id === rootId)
    const lines = [rootNode?.data.label || '系统']
    const lv1 = childrenMap.get(rootId) || []
    lv1.forEach((modId) => {
      const modNode = nodes.find((n) => n.id === modId)
      const funcs = (childrenMap.get(modId) || []).map((fid) => nodes.find((n) => n.id === fid)?.data.label || '')
      lines.push([modNode?.data.label || '', ...funcs].join(' '))
    })
    return lines.join('\n')
  }

  // usecase / entity
  const sourceType = type === 'usecase' ? 'actor' : 'rectangle'
  const sources = nodes.filter((n) => n.type === sourceType)
  return sources.map((src) => {
    const targets = edges
      .filter((e) => e.source === src.id)
      .map((e) => nodes.find((n) => n.id === e.target)?.data.label || '')
    return [src.data.label, ...targets].join(' ')
  }).join('\n')
}

function QuickFormat({ label, text }: { label: string; text: string }) {
  const { t, i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [result, setResult] = useState<'copied' | 'manual' | null>(null)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setResult('copied')
    } catch {
      field.current?.focus()
      field.current?.select()
      setResult('manual')
    }
  }

  return (
    <section>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <label className="dm-label" htmlFor={id}>{label}</label>
        <button type="button" className="dm-text-button" onClick={copy} onBlur={() => setResult(null)}
          disabled={!text} aria-live="polite">
          {result === 'copied' ? (
            <><Check size={14} aria-hidden />{en ? 'Copied' : '已复制'}</>
          ) : (
            <><Copy size={14} aria-hidden />{t('dataExport.copy')}</>
          )}
        </button>
      </div>
      <textarea ref={field} id={id} rows={Math.min(5, Math.max(2, text.split('\n').length))} readOnly className="dm-input dm-quick-text"
        placeholder={t('quickImport.hint')} value={text} spellCheck={false} />
      {result === 'manual' && <p role="status" className="dm-caption mt-1.5">
        {en ? 'Text selected. Use your device’s Copy command.' : '已选中文本，请使用设备的复制功能。'}
      </p>}
    </section>
  )
}

export default function ExportDataModal({ configs, onClose }: Props) {
  const { t } = useTranslation()
  const sections = (['usecase', 'structure', 'entity'] as const).map(type => ({
    label: t(`app.${type}`),
    text: configToQuickText(configs[type]?.nodes ?? [], configs[type]?.edges ?? [], type),
  }))

  const download = (content: string, filename: string, type: string) => {
    const anchor = document.createElement('a')
    anchor.download = filename
    anchor.href = URL.createObjectURL(new Blob([content], { type }))
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000)
  }

  const downloadMarkdown = () => {
    const markdown = sections.map(({ label, text }) => `# ${label}\n${text}\n`).join('\n')
    download(markdown, 'diagram-quick-format.md', 'text/markdown')
  }

  return (
    <ModalFrame icon={Database} title={t('dataExport.title')} width={680} className="dm-data" onClose={onClose}
      bodyClassName="space-y-4" footer={
        <>
          <button type="button" className="dm-button" onClick={downloadMarkdown}>
            <FileText size={16} aria-hidden />{t('dataExport.downloadMd')}
          </button>
          <button type="button" className="dm-button dm-primary"
            onClick={() => download(configsToJson(configs), 'diagram-configs.json', 'application/json')}>
            <FileJson size={16} aria-hidden />{t('dataExport.downloadJson')}
          </button>
        </>
      }>
      {sections.map(section => <QuickFormat key={section.label} {...section} />)}
      <p className="dm-caption">{t('dataExport.hint')}</p>
    </ModalFrame>
  )
}
