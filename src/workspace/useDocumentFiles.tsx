import { useEffect, useState, useRef } from 'react'
import { Download, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { safeSetItem, safeGetItem, LS_KEY } from './legacy'
import { parseConfigPatch, serializeDiagram, TAB_KEYS } from '../utils/configSerialize'
import type { LabelReview } from '../utils/erEditor'
import type { Workspace } from './useWorkspace'
import type { DiagramConfig, DiagramType } from '../types/diagram'
import { initialConfigs } from '../data/initialConfigs'
import { HOME, type Drawing } from './documents'
import { importFile, type ImportReview } from './importFile'
import ModalFrame from '../components/panels/ModalFrame'

type Output = 'image' | 'data' | 'zip'
interface Replacement { target: Drawing; config: DiagramConfig }
type Review = Exclude<ImportReview, {kind:'replace'}> | {
  kind: 'replace'; replacements: Replacement[]; warnings: string[]; sql?: string; labels?: LabelReview
}

function originalSheets(workspace: Workspace, json: string) {
  const file = JSON.parse(json)
  if (!Array.isArray(file?.originals)) {
    // Legacy backups only belong to the nine original drawings.
    const patch = parseConfigPatch(json)
    if (!patch) throw Error()
    file.originals = TAB_KEYS.filter(key => patch[key]).map(type => ({ id: HOME + '-' + type, type, diagram: file[type] }))
  }
  return file.originals.map(({ id, type, diagram }: { id: string; type: DiagramType; diagram: unknown }): Replacement => {
    const target = workspace.items.find(d => d.id === id && d.type === type)
    const config = parseConfigPatch(JSON.stringify({ [type]: diagram }))?.[type]
    if (!target || !config) throw Error()
    return { target, config }
  }) as Replacement[]
}

export function useDocumentFiles(workspace: Workspace, navigate: (t: DiagramType) => void, model: boolean) {
  const { t, i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const { current, dirty, open, project, drafts } = workspace
  const [exporting, setExport] = useState<Output | null>(null)
  const [question, setQuestion] = useState<Output | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const loading = useRef<AbortController | null>(null)
  const backupKey = LS_KEY + '-before-import' + (project.id === HOME ? '' : '-' + project.id)

  useEffect(() => () => { loading.current?.abort() }, [current.id, current.contentId])

  function pickFile() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,.txt,.md,.sql,.mmd,.mermaid'
    loading.current?.abort()
    const job = new AbortController()
    loading.current = job
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file || job.signal.aborted) return
      try {
        const result = await importFile(file, current.type, i18n.language, model, job.signal)
        if (job.signal.aborted) return
        if (result.kind === 'project') setReview(result)
        else {
          const replacements = TAB_KEYS.flatMap(type => result.configs[type] ? [{ target: open[type], config: result.configs[type] }] : [])
          setReview({ kind: 'replace', replacements, warnings: result.warnings, sql: result.sql, labels: result.labels })
        }
      } catch (error) {
        if (!job.signal.aborted) alert(error instanceof Error ? error.message : t('import.readError'))
      }
    }
    input.click()
  }

  function restore() {
    try {
      const replacements = originalSheets(workspace, safeGetItem(backupKey) || '')
      if (!replacements.length) throw Error()
      setReview({kind: 'replace', replacements, warnings: [] })
    } catch {
      alert(en ? 'Cannot find the original drawings. Restore them from Trash first.' : '找不到原图纸，请先从回收站恢复相应图纸。')
    }
  }
  const pending = review?.kind === 'replace' ? review.replacements.filter(r => drafts.get(r.target.id) || drafts.hasInput(r.target.id)) : []
  function confirm() {
    if (!review) return
    if (review.kind === 'project') workspace.addProject(review.project)
    else {
      const { replacements, sql } = review
      if (replacements.some(({target}) => !workspace.items.includes(target))) {
        alert(en ? 'Drawings have changed. Reopen the import preview.' : '图纸已变化，请重新导入并确认。')
        setReview(null)
        return
      }
      const originals = replacements.map(({target}) => ({
        id: target.id, type: target.type, diagram: serializeDiagram(target.config),
      }))
      if (!safeSetItem(backupKey, JSON.stringify({ originals })) && !window.confirm(t('import.backupFailed'))) return
      for (const { target } of replacements) {
        workspace.discard(target)
        drafts.clear(target.id)
        if (target.type === 'er' && sql) {
          drafts.setInput(target.id, 'er.sql', sql)
          drafts.setInput(target.id, 'er.modelReview', review.labels)
        }
        workspace.focus(target)
      }
      workspace.commit(new Map(replacements.map(({ target, config }) => [target.id, config])))
      if (replacements.length === 1) navigate(replacements[0].target.type)
    }
    setReview(null)
  }

  function requestExport(output: Output) {
    if (output === 'image' ? drafts.get(current.id) : dirty.length) setQuestion(output)
    else setExport(output)
  }
  const affected = question === 'image' ? [current] : dirty
  function finishExport(apply: boolean) {
    if (apply) {
      try {
        if (affected.some(d => drafts.get(d.id)?.base !== d.contentId) &&
            !confirmStale(en)) return
        workspace.applyDrafts(affected)
      } catch {
        alert(en ? 'Check incomplete edits first. No changes were applied.' : '请先检查未完成的修改。本次没有更改画布。')
        return
      }
    }
    setQuestion(null)
    setExport(question)
  }

  function reset() {
    const extras = Object.values(open).filter(d => drafts.get(d.id) || drafts.hasInput(d.id))
    const warning = extras.length ? '\n' + (en ? 'Discard drafts and text inputs for ' : '将丢弃下列图纸的草稿和输入文本：') + extras.map(d => d.name).join('、') : ''
    if (!window.confirm(t('reset.confirm') + warning)) return
    for (const d of Object.values(open)) {
      workspace.discard(d)
      drafts.clear(d.id)
    }
    workspace.applyPatch(initialConfigs)
  }

  const dialogs = <>
    {question && <ModalFrame title={en ? 'Unapplied changes' : '有未应用的修改'} icon={Download} width={530}
      onClose={() => setQuestion(null)} footer={<>
        <button className="dm-button" onClick={() => setQuestion(null)}>{t('import.cancel')}</button>
        <button className="dm-button" onClick={() => finishExport(false)}>{en ? 'Export applied version' : '导出已应用版本'}</button>
        <button className="dm-button dm-primary" onClick={() => finishExport(true)}>{en ? 'Apply and export' : '应用并导出'}</button>
      </>}>
      <p>{en ? 'Apply edits to these drawings before exporting? Exporting the previous version keeps your drafts.' :
        '要先把下列修改应用到画布吗？选择已应用版本会保留草稿。'}</p>
      <ul className="mt-3 list-disc pl-5 text-sm font-medium">{affected.map(d => <li key={d.id}>{d.name} · {t('app.' + d.type)}</li>)}</ul>
    </ModalFrame>}
    {review && <ModalFrame title={review.kind === 'project' ? (en ? 'Import as a new project' : '导入为新项目') : t('import.confirmTitle')}
      icon={Upload} width={520} onClose={() => setReview(null)} footer={<>
        <button className="dm-button" onClick={() => setReview(null)}>{t('import.cancel')}</button>
        <button className="dm-button dm-primary" onClick={confirm}>{pending.length ? (en ? 'Replace and discard drafts' : '替换并放弃草稿') : t('import.confirm')}</button>
      </>}>
      {review.kind === 'project' ? <>
        <h3 className="font-semibold">{review.project.name}</h3>
        <p className="dm-caption">{en ? 'Existing projects are kept.' : '将创建新项目，已有图纸会保留。'}</p>
        <ul className="mt-3">{review.project.drawings.map((d, i) => <li key={i}>{d.name} · {t('app.' + d.type)}</li>)}</ul>
      </> : <>
        <ul className="divide-y divide-slate-100">
          {review.replacements.map(({ target, config }) =>
            <li key={target.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>{target.name}{target.name !== t('app.' + target.type) ? ' · ' + t('app.' + target.type) : ''}</span>
              <span className="shrink-0 font-medium text-indigo-600">{target.config.nodes.length} → {config.nodes.length}</span>
            </li>)}
        </ul>
        {review.sql && <p className="dm-caption">{en ? 'Parsed locally. Use the ER editor to review optional inferred relationships.' :
          'SQL 已在本地解析。可在 ER 编辑器重新生成并复核候选关系。'}</p>}
        {!!pending.length && <p role="alert" className="my-2 text-amber-800">{en ? 'Drafts and text inputs will be lost for ' : '以下图纸的草稿和输入文本将丢失：'}{pending.map(r => r.target.name).join('、')}</p>}
        {!!review.warnings.length && <ul role="alert" className="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-800">
          {review.warnings.map((warning,i) => <li key={i}>{warning}</li>)}
        </ul>}
      </>}
    </ModalFrame>}
  </>
  return { dialogs, exporting, requestExport, closeExport: () => setExport(null), pickFile, reset, restore, hasBackup: !!safeGetItem(backupKey) }
}

export function confirmStale(en: boolean) {
  return window.confirm(en ? 'The saved drawing has changed in another tab. Replace it with your earlier draft?' :
    '其他标签页更新过此图，确定用先前的草稿替换新版本吗？')
}
