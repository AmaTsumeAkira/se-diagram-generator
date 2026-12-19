import { downloadFile } from '../../utils/fileDownload'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, Database, FileJson, FileText } from 'lucide-react'
import ModalFrame from './ModalFrame'
import type { Node, Edge } from '@xyflow/react'
import type { DiagramNodeData } from '../../types/diagram'
import { quickExport } from '../../utils/editorInput'
import { configsToJson } from '../../utils/configSerialize'

interface Props {
  configs: Record<string, { nodes: Node<DiagramNodeData>[]; edges: Edge[] }>
  projectFile: () => string
  onClose: () => void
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

export default function ExportDataModal({ configs, projectFile, onClose }: Props) {
  const { t, i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const sections = (['usecase', 'structure', 'entity'] as const).map(type => ({
    label: t(`app.${type}`),
    ...quickExport(configs[type], type, i18n.language),
  }))

  const download = (content: string, filename: string, type: string) => {
    downloadFile(filename, new Blob([content], { type }))
  }

  const downloadMarkdown = () => {
    const markdown = sections.filter(section => section.text).map(({ label, text }) => `# ${label}\n${text}\n`).join('\n')
    download(markdown, 'diagram-quick-format.md', 'text/markdown')
  }

  return (
    <ModalFrame icon={Database} title={t('dataExport.title')} width={680} className="dm-data" onClose={onClose}
      bodyClassName="space-y-4" footer={
        <>
          <button type="button" className="dm-button" onClick={downloadMarkdown} disabled={!sections.some(section => section.text)}>
            <FileText size={16} aria-hidden />{t('dataExport.downloadMd')}
          </button>
          <button type="button" className="dm-button"
            onClick={() => download(configsToJson(configs), 'diagram-configs.json', 'application/json')}>
            <FileJson size={16} aria-hidden />{t('dataExport.downloadJson')}
          </button>
          <button className="dm-button dm-primary" onClick={() => download(projectFile(), 'diagram-project.json', 'application/json')}>
            <FileJson size={16} aria-hidden />{en ? 'Full project JSON' : '下载完整项目 JSON'}
          </button>
        </>
      }>
      <p className="dm-caption">{en
        ? 'Quick Markdown includes only these three diagram types. Double quotes keep names with spaces together. Save JSON to retain all diagrams, relationships and formatting.'
        : '快速 Markdown 仅包含下方三类图的文字。带空格的名称用双引号保留。完整图表、关系和样式请下载 JSON。'}</p>
      <p className="dm-caption">{en ? 'JSON saves one open drawing of each type. Full project JSON includes every drawing and its name.' :
        '下载 JSON 保留各类型当前打开的图。完整项目 JSON 保存项目名称和全部图纸，含同类型多张图。'}</p>
      {sections.map(section => section.warning ? (
        <p key={section.label} role="status" className="text-sm text-amber-800">
          <strong>{section.label}</strong> {section.warning}
          {en ? ' Omitted from Markdown. Save JSON to keep this diagram.' : '此图不会写入 Markdown，请下载 JSON 保存。'}
        </p>
      ) : <QuickFormat key={section.label} {...section} />)}
    </ModalFrame>
  )
}
