import { downloadFile } from '../../utils/fileDownload'
import { Archive, Download, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TAB_KEYS } from '../../utils/configSerialize'
import { bundle, formats, type Format } from '../../workspace/bundle'
import { projectJson } from '../../workspace/documents'
import type { Workspace } from '../../workspace/useWorkspace'
import ModalFrame from './ModalFrame'
import './projects.css'

interface Props {
  workspace: Workspace
  mergeMn: boolean
  useModel: boolean
  onClose: () => void
}
const formatLabels = { png: 'PNG', svg: 'SVG', drawio: 'draw.io', vsdx: 'Visio' }

function toggle<T>(values: T[], item: T) {
  return values.includes(item) ? values.filter(v => v !== item) : [...values, item]
}
export default function BundleModal({ workspace, mergeMn, useModel, onClose }: Props) {
  const { t, i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const { items, drafts, project, open } = workspace
  const available = items.filter(d => d.config.nodes.length)
    .sort((a, b) => TAB_KEYS.indexOf(a.type) - TAB_KEYS.indexOf(b.type))
  const [ids, setIds] = useState(() => available.map(d => d.id))
  const [selected, setSelected] = useState<Format[]>(['svg', 'png'])
  const [name, setName] = useState(project.name)
  const [first, setFirst] = useState('1')
  const [font, setFont] = useState('')
  const [scale, setScale] = useState(2)
  const [word, setWord] = useState(false)
  const [sql, setSql] = useState(false)
  const [json, setJson] = useState(true)
  const [status, setStatus] = useState('')
  const [error, setError] = useState(false)
  const [partial, setPartial] = useState<Awaited<ReturnType<typeof bundle>>>()
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const chosen = available.filter(d => ids.includes(d.id))
  const entries = chosen.map(drawing => {
    const text = drawing.type === 'er' && drafts.input(drawing.id, 'er.sql')
    return { drawing, sql: typeof text === 'string' && text.trim() ? text : undefined }
  })
  const sources = entries.filter(e => e.sql)
  const ready = chosen.length > 0 && !!name.trim() && /^\d{1,5}$/.test(first)
    && !!(selected.length || json || (sources.length && (sql || word)))
  async function download() {
    if (!ready || status) return
    const job = new AbortController()
    controller.current = job
    setError(false)
    setPartial(undefined)
    setStatus(en ? 'Preparing files…' : '准备文件…')
    try {
      const result = await bundle({
        entries, name, mergeMn, useModel, formats: selected,
        first: Number(first), font, scale, originalSql: sql, word,
        project: json ? projectJson(project, chosen, open) : undefined, en,
      }, job.signal, text => { if (!job.signal.aborted) setStatus(text) })
      job.signal.throwIfAborted()
      if (result.errors.length || result.warnings.length) setPartial(result)
      else { downloadFile(result.name, result.blob); onClose() }
    } catch {
      if (!job.signal.aborted) setError(true)
    } finally {
      if (!job.signal.aborted) setStatus('')
    }
  }
  function cancel() {
    controller.current?.abort()
    setStatus('')
  }
  return <ModalFrame icon={Archive} title={en ? 'Batch export' : '批量导出'} width={800} className="project-dialog bundle-dialog"
    subtitle={project.name} onClose={onClose} footer={<>
      {status ? <>
        <span className="dm-caption mr-auto" role="status"><LoaderCircle className="mr-1 inline animate-spin" size={14}/>{status}</span>
        <button className="dm-button" onClick={cancel}>{en ? 'Stop' : '停止生成'}</button>
      </> : <>
        <span className="dm-caption mr-auto">{en ? 'Selected drawings' : '已选图纸'} {chosen.length} / {available.length}</span>
        {partial && <button className="dm-button" onClick={() => downloadFile(partial.name, partial.blob)}>{en ? 'Download available files' : '下载已生成文件'}</button>}
        <button className="dm-button" onClick={onClose}>{t('import.cancel')}</button>
        <button className="dm-button dm-primary" onClick={download} disabled={!ready}><Download size={15}/>
          {partial || error ? en ? 'Retry ZIP' : '重新打包' : en ? 'Download ZIP' : '下载 ZIP'}
        </button>
      </>}
    </>}>
    {(error || partial) && <div className="bundle-warning" role="alert">
      {error && (en ? 'Could not create ZIP. Select fewer drawings and retry.' : '无法打包，请减少图纸数量后重试。')}
      {partial?.errors.map(msg => <p key={msg}>{en ? 'Export failed' : '导出失败'} · {msg}</p>)}
      {partial?.warnings.map((msg, index) => <p key={index}>{msg}</p>)}
    </div>}
    <fieldset disabled={!!status} onChange={() => { setPartial(undefined); setError(false) }} className="bundle-options">
      <section>
        <div className="flex items-center justify-between">
          <b className="dm-label">{en ? 'Drawings' : '选择图纸'}</b>
          <button className="dm-text-button" onClick={() => {
            setIds(ids.length === available.length ? [] : available.map(d => d.id)); setPartial(undefined); setError(false)
          }}>{ids.length === available.length ? en ? 'Clear selection' : '取消全选' : en ? 'Select all' : '全选'}</button>
        </div>
        {items.length !== available.length && <p className="dm-caption">{en ? 'Empty drawings are omitted.' : '自动跳过空白图纸。'}</p>}
        <div className="bundle-list">
          {available.map(d => <label className="bundle-check" key={d.id}>
            <input type="checkbox" checked={ids.includes(d.id)} onChange={() => setIds(toggle(ids, d.id))} />
            <span className="flex-1 min-w-0 truncate" title={d.name}>{d.name}</span>
            <small>{d.name === t('app.' + d.type)
              ? d.config.nodes.length + (en ? ' nodes' : ' 个节点') : t('app.' + d.type)}</small>
          </label>)}
        </div>
      </section>
      <section className="space-y-3">
        <div className="grid grid-cols-[minmax(0,1fr)_92px] gap-2">
          <label className="dm-label">{en ? 'Archive name' : '压缩包名称'}
            <input className="dm-input mt-1" value={name} maxLength={80} onChange={e => setName(e.target.value)} />
          </label>
          <label className="dm-label">{en ? 'Start no.' : '起始编号'}
            <input className="dm-input mt-1" type="number" min="0" max="99999" value={first} onChange={e => setFirst(e.target.value)} />
          </label>
        </div>
        <div>
          <b className="dm-label">{en ? 'Formats' : '导出格式'}</b>
          <div className="bundle-formats">
            {formats.map(f => <label key={f} className="bundle-check">
              <input type="checkbox" checked={selected.includes(f)} onChange={() => setSelected(toggle(selected, f))} />{formatLabels[f]}
            </label>)}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="dm-label">{en ? 'PNG scale' : 'PNG 倍率'}
            <select className="dm-input mt-1" value={scale} disabled={!selected.includes('png')} onChange={e => setScale(Number(e.target.value))}>
              {[1,2,3,4].map(n => <option value={n} key={n}>{n}×</option>)}
            </select>
          </label>
          <label className="dm-label">{en ? 'Font' : '图片字体'}
            <select className="dm-input mt-1" value={font} onChange={e => setFont(e.target.value)}>
              <option value="">{en ? 'As drawn' : '沿用原图'}</option>
              <option value="SimSun">{en ? 'SimSun' : '宋体'}</option>
              <option value="SimHei">{en ? 'SimHei' : '黑体'}</option>
              <option value="Microsoft YaHei">{en ? 'Microsoft YaHei' : '微软雅黑'}</option>
            </select>
          </label>
        </div>
        <p className="dm-caption">{en ? 'Font overrides apply only to diagrams with customizable fonts. Large PNGs are scaled to fit.' : '字体仅对支持自定义字体的图生效。超大 PNG 自动降低倍率。'}</p>
        <label className="bundle-check"><input type="checkbox" checked={json} onChange={() => setJson(!json)} />{en ? 'Project JSON for selected drawings' : '附带所选图纸的项目 JSON'}</label>
        {!!sources.length && <div className="bundle-source">
          <b className="dm-label">{en ? 'SQL in this tab' : '本标签页的 SQL'} · {sources.length}</b>
          <p className="dm-caption">{en ? 'Uses the current SQL input for selected ER drawings. It may differ from manual edits.' :
            '使用所选 ER 图输入框中的 SQL，可能与手动修改后的画布不同。'}</p>
          <label className="bundle-check"><input type="checkbox" checked={word} onChange={() => setWord(!word)} />{en ? 'Word data dictionary' : '生成 Word 三线表'}</label>
          <label className="bundle-check"><input type="checkbox" checked={sql} onChange={() => setSql(!sql)} />{en ? 'Include original SQL' : '附带 SQL 原文'}</label>
        </div>}
      </section>
    </fieldset>
  </ModalFrame>
}
