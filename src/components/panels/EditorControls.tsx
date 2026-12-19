import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Database, Trash2, UserRound } from 'lucide-react'
import { useEditorInput } from '../../hooks/useEditorDraft'
import { DEFAULT_FONT_SIZE } from '../../utils/hierarchyEditor'

const CHINESE_FONT_SIZES = [
  { name: '一号', pt: 26, px: 35 },
  { name: '小一', pt: 24, px: 32 },
  { name: '二号', pt: 22, px: 29 },
  { name: '小二', pt: 18, px: 24 },
  { name: '三号', pt: 16, px: 21 },
  { name: '小三', pt: 15, px: 20 },
  { name: '四号', pt: 14, px: 19 },
  { name: '小四', pt: 12, px: 16 },
  { name: '五号', pt: 10.5, px: 14 },
  { name: '小五', pt: 9, px: 12 },
  { name: '六号', pt: 7.5, px: 10 },
  { name: '小六', pt: 6.5, px: 9 },
  { name: '七号', pt: 5.5, px: 7 },
  { name: '八号', pt: 5, px: 7 },
]

export function FontSettings({
  fontFamily, fontSize, onFontFamilyChange, onFontSizeChange, extra,
}: {
  fontFamily: string
  fontSize: number
  onFontFamilyChange: (value: string) => void
  onFontSizeChange: (value: number) => void
  extra?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className="font-settings">
      <label className="flex items-center gap-1">
        {t('editor.fontFamily')}
        <select value={fontFamily}
          className="w-24 px-1 py-0.5 border border-gray-300 rounded text-xs bg-white"
          onChange={(e) => onFontFamilyChange(e.target.value)}>
          <option value="SimSun">宋体</option>
          <option value="Microsoft YaHei">微软雅黑</option>
          <option value="KaiTi">楷体</option>
          <option value="SimHei">黑体</option>
        </select>
      </label>
      <label className="flex items-center gap-1">
        {t('editor.fontSize')}
        <select value={fontSize}
          className="w-24 px-1 py-0.5 border border-gray-300 rounded text-xs bg-white"
          onChange={(e) => onFontSizeChange(Number(e.target.value) || DEFAULT_FONT_SIZE)}>
          {CHINESE_FONT_SIZES.map((size) => (
            <option key={`${size.name}-${size.pt}`} value={size.px}>
              {size.name} {size.pt}磅
            </option>
          ))}
        </select>
      </label>
      {extra}
    </div>
  )
}

export function InlineEdit({
  field, value, onSave, onDelete, onTab, className = '',
}: {
  field: string; value: string; onSave: (val: string) => void; onDelete?: () => void; onTab?: () => void; className?: string
}) {
  const [text, setText] = useEditorInput('inline.' + field, value)
  const ref = useRef<HTMLInputElement>(null)
  const doneRef = useRef(false)
  useEffect(() => { ref.current?.select() }, [])

  const commit = () => {
    if (doneRef.current) return
    doneRef.current = true
    setText(value)
    const v = text.trim()
    if (v) onSave(v)
    else onDelete?.()
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter') { e.preventDefault(); commit() }
    if (e.key === 'Tab') { e.preventDefault(); commit(); onTab?.() }
    if (e.key === 'Escape') {
      e.stopPropagation()
      doneRef.current = true
      setText(value)
      if (!value && onDelete) onDelete()
      else onSave(value)
    }
  }

  return (
    <input ref={ref} value={text} onChange={(e) => setText(e.target.value)}
      onKeyDown={handleKeyDown} onBlur={commit}
      className={`text-sm border border-black rounded px-1 py-0.5 bg-white focus:outline-none ${className}`} />
  )
}

interface NodeCardProps {
  type: 'actor' | 'entity'
  label: string
  count: number
  onRename: (label: string) => void
  onRemove: () => void
  children: ReactNode
}

export function NodeCard({ type, label, count, onRename, onRemove, children }: NodeCardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const Icon = type === 'actor' ? UserRound : Database
  const remove = t(type === 'actor' ? 'editor.deleteRole' : 'editor.deleteEntity')
  const toggle = t(open ? 'toolbar.collapse' : 'toolbar.expand')
  return (
    <section className="node-card">
      <div className="node-card-head">
        <span className="node-symbol"><Icon size={15} strokeWidth={2} /></span>
        <input aria-label={t(type === 'actor' ? 'editor.actorLabel' : 'editor.entityLabel')}
          value={label} onChange={e => onRename(e.target.value)} />
        <span className="item-count">{count}</span>
        <button className="row-delete" onClick={onRemove} title={remove} aria-label={remove + ' ' + label}>
          <Trash2 size={15} />
        </button>
        <button onClick={() => setOpen(!open)} title={toggle} aria-expanded={open} aria-label={toggle + ' ' + label}>
          <ChevronDown size={16} className={open ? '' : '-rotate-90'} />
        </button>
      </div>
      <div className="node-card-body" hidden={!open}>{children}</div>
    </section>
  )
}
