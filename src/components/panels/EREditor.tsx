import { readPreferences, clearPreferences, savePreferences, learnChanges, personalized } from '../../utils/erPreferences'
import { downloadFile } from '../../utils/fileDownload'
import { useEditorDraft, useEditorInput } from '../../hooks/useEditorDraft'
import { useDraftReplacement } from './useDraftReplacement'
import ApplyBar from './ApplyBar'
import SqlSuggestions from './SqlSuggestions'
import type { InferredRelationship } from '../../utils/sqlInference'
import type { RolePredictor } from '../../utils/sqlRoleModel'
import { loadLocalRoles } from '../../utils/loadLocalRoles'
import { ErViewContext } from '../diagrams/erViewContext'
import { autoPlace, relConfig } from '../../utils/canvasActions'
import { useContext, useState, useRef, useEffect, useMemo, lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertCircle, GitCompareArrows, CheckCircle2, ChevronDown, Cpu, Database, Diamond, FileCode2, FileDown,
  FileInput, FolderOpen, Focus, GitMerge, Info, LoaderCircle, Network, Plus, ShieldCheck,
  Sparkles, Table2, Trash2, WandSparkles,
} from 'lucide-react'
import './er-editor.css'
import { uid } from '../../utils/uid'
import { erSystemJson } from '../../data/mockData'
import { getApiKey, isAiSqlEnabled, saveAiSqlEnabled } from '../../utils/aiSettings'
import { suggestCenter } from '../../utils/erLayout'
import { fieldsToText } from '../../utils/erFields'
import { labelKey, type LabelReview, configToERState, erToJson, finalizeErDraft, layoutErState, syncAttributeMoves, type ERState } from '../../utils/erEditor'
import { attributeStructure } from '../../utils/erAttributeMove'

import type { ReportSettings } from '../../utils/databaseDocx'
import type { UpdateInput } from './SqlUpdateModal'
const SqlUpdateModal = lazy(() => import('./SqlUpdateModal'))

interface Props {
  state?: ERState
  attributeMode?: boolean
  onApply: (json: string, options?: { keepEditorOpen: boolean }) => boolean
  mergeMn?: boolean
  localModel?: boolean
  onLocalModelChange?: (enabled: boolean) => void
  onMergeMnChange?: (enabled: boolean) => void
}

function centerFor(state: ERState | undefined, preferred: string) {
  return preferred !== 'auto' && state?.entities.some(entity => entity.id === preferred) ? preferred : 'auto'
}

export default function EREditor({ state: initial, onApply, mergeMn, onMergeMnChange, localModel, onLocalModelChange }: Props) {
  const { t, i18n } = useTranslation()
  const erView = useContext(ErViewContext)
  const [showEntities, setShowEntities] = useState(true)
  const [showRelations, setShowRelations] = useState(true)
  const [state, setState] = useState<ERState>(initial || { entities: [], relationships: [] })
  const [sqlText, setSqlText] = useEditorInput('er.sql', '')
  const [labelReview, setLabelReview] = useEditorInput<LabelReview>('er.modelReview', {})
  const modelLabels = state.relationships.filter(rel => typeof labelReview[labelKey(rel)] === 'string').length
  const [word, setWord] = useState<
    | { status: 'working' }
    | { status: 'error'; message: string }
    | { status: 'done'; tables: number; columns: number; warnings: string[] }
  >()
  const [remember,setRemember] = useState(()=>readPreferences().enabled)
  const [reportSettings,setReportSettings] = useState<ReportSettings>({chapter:4,font:'宋体',margin:22})
  const [wordProgress,setWordProgress] = useState('')
  const enReport = i18n.language.startsWith('en')
  const wordJob = useRef<AbortController | null>(null)
  const sqlPicker = useRef<HTMLInputElement>(null)
  const sqlReader = useRef<FileReader | null>(null)
  const [readingSql, setReadingSql] = useState(false)
  useEffect(() => () => {
    wordJob.current?.abort()
    sqlReader.current?.abort()
  }, [])
  const [updateInput, setUpdateInput] = useState<UpdateInput>()
  const [parseError, setParseError] = useState('')
  const [isParsing, setIsParsing] = useState(false)
  const [aiEnabled, setAiEnabled] = useState(isAiSqlEnabled)
  const hasKey = !!getApiKey()
  const useAi = aiEnabled && hasKey
  const [preferredCenter, setCenterId] = useEditorInput('er.center', 'auto')
  const centerId = centerFor(state, preferredCenter)
  const [parsePreview, setParsePreview] = useState<{
    tables: number; relations: number; source: string; warnings: string[]
    predictor?: RolePredictor; fallback: boolean
    suggestions: InferredRelationship[]; selected: Set<string>; snapshot?: string
  } | null>(null)

  const confirmReplacement = useDraftReplacement()
  const serialize = () => erToJson(state)
  useEditorDraft({ state, centerId }, serialize, { state: initial, centerId: centerFor(initial, preferredCenter) })

  // App 已去掉 key={er-...-configVersion} 的重挂载，改为受控同步：
  // 外部配置变化（应用修改 / 撤销 / 导入）时刷新实体与关系，
  // 但本地 UI 状态（SQL 文本 / 合并 M:N / AI 布局 / 中心实体 / 解析提示）保持不变，
  // 否则点一次「应用修改」就把用户刚粘的 SQL 和布局选项清空了。
  const initialRef = useRef(initial)
  useEffect(() => {
    if (initialRef.current === initial) return
    const previous = initialRef.current
    initialRef.current = initial
    // DocumentEditor has already merged pending fields and position-only edits.
    // Generating the same SQL twice may also explicitly replace an edited form.
    setState(initial || { entities: [], relationships: [] })
    if (initial && previous && attributeStructure(previous) === attributeStructure(initial)) {
      setParsePreview(p => p?.snapshot && p.snapshot === erToJson(previous)
        ? { ...p, snapshot: erToJson(initial) } : p)
    }
  }, [initial])

  // 切换图表或撤销后，旧的异步 SQL 结果不能覆盖新配置。
  const parseController = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    parseController.current = controller
    return () => controller.abort()
  }, [initial, sqlText, state, useAi, localModel, centerId])

  const changeSql = (text: string) => {
    sqlReader.current?.abort()
    setReadingSql(false)
    wordJob.current?.abort()
    setWord(undefined)
    setSqlText(text)
    setParseError('')
    setParsePreview(null)
  }

  const exportWord = async (report=false) => {
    wordJob.current?.abort()
    setWordProgress('')
    const job = new AbortController()
    wordJob.current = job
    setWord({ status: 'working' })
    try {
      const { buildSqlDocx, DOCX_MIME } = await import('../../utils/sqlDocx')
      if (job.signal.aborted) return
      const file = report ? await (await import('../../utils/databaseDocx')).databaseDocx({
        sql:sqlText,en:enReport,current:state,settings:reportSettings,model:!!localModel,fold:!!mergeMn,signal:job.signal,
        progress:text=>{if(!job.signal.aborted) setWordProgress(text)},
      }) : await buildSqlDocx(sqlText, enReport?'en':'zh')
      if (job.signal.aborted) return
      const blob = new Blob([new Uint8Array(file.bytes)], { type: DOCX_MIME })
      downloadFile(file.filename, blob)
      setWord({ status: 'done', tables: file.tableCount, columns: file.columnCount, warnings: file.warnings })
    } catch (err) {
      if (!job.signal.aborted) setWord({ status: 'error', message: err instanceof Error ? err.message : t('editor.sqlWordError') })
    }
  }

  const handleParseSql = async (approved: string[] = [], update = false) => {
    const signal = parseController.current?.signal
    if (!signal || signal.aborted) return
    if (!update && !approved.length && !confirmReplacement()) return
    setParseError('')
    setParsePreview(null)
    setIsParsing(true)

    try {
      let warnings: string[] = []
      let suggestions: InferredRelationship[] = []
      let predictor: RolePredictor | undefined
      let labels: LabelReview = {}
      let next: ERState
      if (useAi && !update) {
        const { generateERFromAI } = await import('../../utils/aiService')
        if (signal.aborted) return
        const apiKey = getApiKey()
        if (!apiKey) throw new Error(t('editor.erAiNoKey'))
        next = await generateERFromAI(sqlText, apiKey, true, signal)
      } else {
        const [{ parseSql }, { inferRelationships, applyInferredRelationships }, { sqlWithReview }] = await Promise.all([
          import('../../utils/sqlParser'), import('../../utils/sqlInference'), import('../../utils/sqlLabelReview'),
        ])
        if (signal.aborted) return
        const result = parseSql(sqlText)
        if (result.errors.length || !result.tables.length) {
          throw new Error(result.errors.join('\n') || t('editor.sqlParseError'))
        }
        warnings = result.warnings
        // Confirm using the same model (including a fallback) as the reviewed snapshot.
        if (localModel) predictor = approved.length ? parsePreview?.predictor : await loadLocalRoles(signal)
        if (signal.aborted) return
        if (update) {
          setUpdateInput({ current: state, input: result, predictor })
          return
        }
        if (!approved.length) suggestions = inferRelationships(result, predictor)
        const { eligiblePriorLinks, mergeSchema } = await import('../../utils/sqlUpdate')
        if (signal.aborted) return
        const existing = approved.length ? eligiblePriorLinks(result, state, inferRelationships(result, predictor)) : []
        const model = approved.length ? applyInferredRelationships(result, [...approved, ...existing], predictor) : result
        const generated = sqlWithReview(model, predictor)
        labels = generated.review
        next = configToERState(generated.config)
        if (!approved.length && remember && localModel) next=personalized(next)
        if (approved.length) next = syncAttributeMoves(mergeSchema(state, next,
          { positions: true, names: true, accepted: true, manual: true }), state)
      }
      if (signal.aborted) return
      if (!next.entities.length) throw new Error(t('editor.sqlParseError'))
      const fixedCenter = centerId !== 'auto' && next.entities.some(e => e.id === centerId)
      if (fixedCenter) next = layoutErState(next, centerId)
      const snapshot = erToJson(next)
      // A phone shows either the canvas or the editor. Keep review actions visible.
      if (!onApply(snapshot, { keepEditorOpen: !!suggestions.length || !!warnings.length })) return
      setLabelReview(labels)
      if (!fixedCenter) setCenterId('auto')
      setParsePreview({ tables: next.entities.length, relations: next.relationships.length,
        predictor, fallback: !!localModel && !useAi && !predictor,
        source: useAi ? 'AI' : 'Local', warnings, suggestions, selected: new Set(), snapshot: suggestions.length ? snapshot : undefined })
    } catch (err) {
      if (!signal.aborted) setParseError(err instanceof Error ? err.message : t('editor.sqlParseError'))
    } finally {
      setIsParsing(false)
    }
  }

  /** 系统建议的中心实体（下拉里直接显示，避免"算法猜了但用户不知道"） */
  const autoCenter = useMemo(
    () => suggestCenter(
      state.entities.map((e) => ({ id: e.id, label: e.label })),
      state.relationships.map((r) => ({ source: r.source, target: r.target })),
    ),
    [state.entities, state.relationships],
  )

  const handleAutoArrange = () => {
    if (!state.entities.length) return
    const next = autoPlace(relConfig(state), erView.mode)
    if (onApply(erToJson(configToERState(next)))) setCenterId('auto')
  }

  const readSqlFile = (file?: File) => {
    if (!file) return
    sqlReader.current?.abort()
    wordJob.current?.abort()
    setWord(undefined)
    setReadingSql(true)
    const reader = new FileReader()
    sqlReader.current = reader
    reader.onload = () => changeSql(String(reader.result))
    reader.onerror = () => {
      setReadingSql(false)
      setParseError(t('editor.sqlReadError'))
    }
    reader.readAsText(file)
  }

  const addEntity = () => {
    setState(s => ({
      ...s,
      entities: [...s.entities, { id: `ent_${uid()}`, label: t('editor.newErEntity') }],
    }))
  }

  const removeEntity = (entId: string) => {
    if (entId === centerId) setCenterId('auto')
    setState(s => ({
      ...s,
      entities: s.entities.filter(e => e.id !== entId),
      relationships: s.relationships.filter(r => r.source !== entId && r.target !== entId),
    }))
  }

  const renameEntity = (entId: string, label: string) => {
    setState(s => ({
      ...s,
      entities: s.entities.map(e => e.id === entId ? { ...e, label, junctionRelation: undefined } : e),
    }))
  }

  const updateEntity = (entId: string, updates: Partial<ERState['entities'][0]>) => {
    setState(s => ({
      ...s,
      entities: s.entities.map(e => e.id === entId ? { ...e, ...updates } : e),
    }))
  }

  const addRelation = () => {
    const src = state.entities[0]?.id || ''
    const tgt = state.entities[1]?.id || state.entities[0]?.id || ''
    setState(s => ({
      ...s,
      relationships: [...s.relationships, {
        id: uid(),
        label: t('editor.erRelationLabel'),
        source: src,
        target: tgt,
        sourceCard: '1',
        targetCard: 'N',
      }],
    }))
  }

  const removeRelation = (relId: string) => {
    setState(s => ({
      ...s,
      relationships: s.relationships.filter(r => r.id !== relId),
    }))
  }

  const updateRelation = (relId: string, updates: Partial<ERState['relationships'][0]>) => {
    setState(s => ({
      ...s,
      relationships: s.relationships.map(r => r.id === relId ? { ...r, ...updates } : r),
    }))
  }

  const dropHint = i18n.resolvedLanguage === 'en' ? 'Or drop a .sql file here' : '或拖入 .sql 文件'
  const example = t('editor.sqlExample').split('\n').slice(1, 5).join('\n')
  const parseHint = t(useAi ? 'editor.aiLayoutHint' : 'editor.localSqlHint')
  const mergeLabel = t(mergeMn ? 'editor.mergeMnOn' : 'editor.mergeMnOff')
  // A confirmation may never overwrite a field draft or edits made since the SQL preview.
  const review = parsePreview?.suggestions.length && !useAi &&
    state.entities.every(e => e.fieldsText === undefined) && parsePreview.snapshot === erToJson(state) ? parsePreview : null
  const apply = () => {
    if (review?.selected.size) return handleParseSql([...review.selected])
    try {
      const applied=onApply(finalizeErDraft(serialize(), centerId))
      if (applied && initial && remember && localModel) learnChanges(initial,state,false)
    }
    catch { setParseError(t('import.jsonError')) }
  }

  return (
    <div className="er-editor">
      <section className="er-card er-import">
        <div className="er-row">
          <h3><FileCode2 size={16} />{t('editor.importSql')}</h3>
          <button
            disabled={!hasKey}
            aria-pressed={useAi}
            onClick={() => {
              setAiEnabled(!useAi)
              saveAiSqlEnabled(!useAi)
              setParsePreview(null)
            }}
            className="er-mode"
            title={parseHint}
          >
            {useAi ? <Sparkles size={13} /> : <ShieldCheck size={13} />}
            {t(useAi ? 'editor.aiLayoutOn' : 'editor.aiLayoutOff')}
            {hasKey && <span aria-hidden="true" className="er-switch" />}
          </button>
        </div>
        <textarea
          className="er-code"
          aria-label={t('editor.importSql')}
          placeholder={`${t('editor.sqlImportPlaceholder')}\n${dropHint}\n\n${example}`}
          spellCheck={false}
          value={sqlText}
          onChange={(e) => changeSql(e.target.value)}
          onDrop={e => { e.preventDefault(); readSqlFile(e.dataTransfer.files[0]) }}
          onDragOver={e => e.preventDefault()}
        />
        <div className="er-examples">
          <input hidden type="file" ref={sqlPicker} accept=".sql,.ddl,.txt" onChange={e => {
            readSqlFile(e.target.files?.[0])
            e.target.value = ''
          }} />
          <button disabled={isParsing} onClick={() => sqlPicker.current?.click()}>
            <FolderOpen size={14} />{t('editor.chooseSql')}
          </button>
          <button disabled={isParsing || !!sqlText.trim()} onClick={() => changeSql(t('editor.sqlExample'))}>
            <FileInput size={14} />{t('editor.fillSql')}
          </button>
          <button disabled={isParsing} onClick={() => {
            if (!window.confirm(t('editor.loadErConfirm'))) return
            setCenterId('auto')
            setParsePreview(null)
            setParseError('')
            onApply(erSystemJson)
          }}>
            <Database size={14} />{t('editor.loadEr')}
          </button>
        </div>
        {useAi ? <p className="er-message er-warning"><Info size={14} />{parseHint}</p> :
          onLocalModelChange && <button type="button" className="er-local-model" aria-pressed={localModel}
            aria-label={t('editor.localModel')} title={t('editor.localModelHint')} disabled={isParsing}
            onClick={() => { onLocalModelChange(!localModel); setParsePreview(null) }}>
            <Cpu size={15} />
            <span>{t('editor.localModel')}</span>
            <small>{t(localModel ? 'editor.localModelOn' : 'editor.localModelOff')}</small>
            <span aria-hidden="true" className="er-switch" />
          </button>}
        <div className="er-sql-actions">
          <button
            onClick={() => handleParseSql()}
            disabled={!sqlText.trim() || isParsing || readingSql}
            className="er-generate text-white"
          >
            {isParsing ? <LoaderCircle size={15} className="motion-safe:animate-spin" /> : <Network size={15} />}
            {isParsing ? t(useAi ? 'editor.sqlAiParsing' : 'editor.sqlLocalParsing') : t('editor.sqlGenerate')}
          </button>
          <button
            onClick={()=>exportWord()}
            disabled={!sqlText.trim() || word?.status === 'working' || readingSql}
            title={t('editor.sqlWordHint')}
            className="er-word"
          >
            {word?.status === 'working' ? <LoaderCircle size={15} className="motion-safe:animate-spin" /> : <FileDown size={15} />}
            {t(word?.status === 'working' ? 'editor.sqlWordWorking' : 'editor.sqlWord')}
          </button>
        </div>
        <div className="er-sql-more">
          <button disabled={!sqlText.trim() || !state.entities.length || isParsing || readingSql}
            title={i18n.language === 'en' ? 'Compare the full DDL locally' : '在本地比对完整 SQL，预览后更新'}
            onClick={() => handleParseSql([], true)}>
            <GitCompareArrows size={15}/>{i18n.language === 'en' ? 'Update from SQL' : '增量更新'}</button>
          <button disabled={!sqlText.trim() || word?.status==='working' || readingSql || isParsing}
            onClick={()=>exportWord(true)} title={enReport?'ER overview, attributes, relationships and table dictionary':'总体 ER 图、各实体属性图、关系列表和三线表'}>
            <FileDown size={15}/>{enReport?'Design DOCX':'数据库设计 Word'}</button>
        </div>
        {!useAi && localModel && <details className="report-settings prefs">
          <summary>{enReport?'Local preferences':'本机偏好记忆'}{remember?(enReport?' · On':' · 已开启'):''}</summary>
          <label><input type="checkbox" checked={remember} onChange={e=>{
            const enabled=e.target.checked
            if (savePreferences({...readPreferences(),enabled})) setRemember(enabled)
            else setParseError(enReport?'Unable to store preferences':'浏览器无法保存偏好')
          }}/>{enReport?'Remember manual names and layout':'记住手改关系名称和布局'}</label>
          <p>{enReport?'Stores identifiers, labels and positions on this browser only. Reused for matching SQL.':'仅在本浏览器保存表名、外键字段、手改名称和最近一张匹配图的布局。重新生成相同结构时复用。'}</p>
          <button type="button" className="studio-btn" onClick={()=>{
            if (clearPreferences()) setRemember(false)
            else setParseError(enReport?'Unable to clear preferences':'浏览器无法清空偏好')
          }}>{enReport?'Clear and disable':'清空并关闭'}</button>
        </details>}
        <details className="report-settings">
          <summary>{enReport?'Design document settings':'设计文档排版'}</summary>
          <div className="studio-form">
            <div className="pair">
              <label>{enReport?'Chapter':'起始章号'}<input type="number" min={1} max={99} value={reportSettings.chapter}
                onChange={e=>setReportSettings({...reportSettings,chapter:Number(e.target.value)})}/></label>
              <label>{enReport?'Margins (mm)':'页边距 (mm)'}<input type="number" min={12} max={35} value={reportSettings.margin}
                onChange={e=>setReportSettings({...reportSettings,margin:Number(e.target.value)})}/></label>
            </div>
            <label>{enReport?'CJK body font':'中文正文字体'}<select value={reportSettings.font}
              onChange={e=>setReportSettings({...reportSettings,font:e.target.value as ReportSettings['font']})}>
              {['宋体','仿宋','微软雅黑'].map(font=><option key={font}>{font}</option>)}
            </select></label>
            <p>{enReport?'A4 · Uses the full SQL and matching approved relationships. Diagrams include SVG with a PNG fallback.':'按完整 SQL 生成 A4 文档，沿用匹配的手改名称和已确认关系。总图和实体属性图嵌入 SVG，不支持时显示 PNG。'}</p>
          </div>
        </details>
        {word?.status==='working' && <div className="er-sql-more"><span role="status">{wordProgress}</span>
          <button onClick={()=>{wordJob.current?.abort();setWord(undefined)}}>{enReport?'Cancel export':'取消导出'}</button></div>}
        {updateInput && <Suspense fallback={null}><SqlUpdateModal source={updateInput}
          close={() => setUpdateInput(undefined)} apply={result => {
            if (updateInput.current !== state) { setUpdateInput(undefined); setParseError(t('workspace.staleDraft')); return }
            const snapshot = erToJson(result.next)
            if (!onApply(snapshot, { keepEditorOpen: result.candidates.length > 0 })) return
            setCenterId('auto')
            setLabelReview(result.review)
            setParsePreview({ tables: result.next.entities.length, relations: result.next.relationships.length,
              predictor: updateInput.predictor, fallback: !!localModel && !updateInput.predictor, source: 'Local',
              warnings: updateInput.input.warnings, suggestions: result.candidates, selected: new Set(), snapshot })
            setUpdateInput(undefined)
          }}/></Suspense>}
        {word?.status === 'error' && (
          <div role="alert" className="er-message er-error"><AlertCircle size={15} />{word.message}</div>
        )}
        {word?.status === 'done' && (
          <div role="status" className="er-message er-success">
            <CheckCircle2 size={15} />{t('editor.sqlWordDone', { tables: word.tables, columns: word.columns })}
          </div>
        )}
        {word?.status === 'done' && word.warnings.length > 0 && (
          <div role="status" className="er-message er-warning"><AlertCircle size={15} />{word.warnings.join('\n')}</div>
        )}
        {parseError && (
          <div role="alert" className="er-message er-error"><AlertCircle size={15} />{parseError}</div>
        )}
        {parsePreview && (
          <div role="status" className="er-message er-success" title={parsePreview.source}>
            <CheckCircle2 size={15} />
            {t('editor.sqlPreview')} · {parsePreview.tables} {t('editor.sqlTables')} · {parsePreview.relations} {t('editor.sqlRelations')}
          </div>
        )}
        {modelLabels > 0 && <button type="button" className="er-message er-review" onClick={() => {
          setShowRelations(true)
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#er-relation-list [data-model-label] .er-name input')?.focus())
        }}>
          <Cpu size={14} />{t('editor.localLabels', { count: modelLabels })}
          <span>{t('editor.reviewLabels')}</span>
        </button>}
        {parsePreview?.fallback && <div role="status" className="er-message er-warning">
          <Info size={14} />{t('editor.localModelFallback')}
        </div>}
        {!!parsePreview?.warnings.length && (
          <div role="status" className="er-message er-warning"><AlertCircle size={15} />{parsePreview.warnings.join('\n')}</div>
        )}
        {review && (
          <SqlSuggestions items={review.suggestions} selected={review.selected} disabled={isParsing}
            onSelect={selected => setParsePreview({ ...review, selected })}
            onDismiss={() => setParsePreview({ ...review, suggestions: [], snapshot: undefined })} />
        )}
      </section>

      <section className="er-card er-options">
        <div className="er-row">
          <label className="er-label" htmlFor="er-layout-center"><Focus size={15} />{t('editor.layoutCenter')}</label>
          <button onClick={handleAutoArrange} disabled={!state.entities.length || isParsing}
            title={t('editor.autoArrangeHint')} className="er-action">
            <WandSparkles size={14} />{t('editor.autoArrange')}
          </button>
        </div>
        <select
          id="er-layout-center"
          disabled={state.entities.length < 2}
          value={centerId}
          onChange={(e) => {
            const center = e.target.value
            setCenterId(center)
            // Defer the final placement until Apply, after any label or link edits.
            setState(s => layoutErState(s, 'auto'))
          }}
        >
          <option value="auto">
            {t('editor.layoutCenterAuto', { name: autoCenter?.label ?? t('editor.layoutCenterAutoFallback') })}
          </option>
          {state.entities.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
        </select>
        {onMergeMnChange && <button
          aria-pressed={mergeMn}
          aria-label={mergeLabel}
          onClick={() => onMergeMnChange(!mergeMn)}
          className="er-merge"
          title={t('editor.mergeMnHint')}
        >
          <GitMerge size={15} />
          {mergeLabel.replace(/:\s+[^:]+$/, '')}
          <Info size={13} className="text-slate-400" />
          <span aria-hidden="true" className="er-switch" />
        </button>}
      </section>

      <section>
        <div className="er-row er-section-heading">
          <button aria-expanded={showEntities} aria-controls="er-entity-list" onClick={() => setShowEntities(!showEntities)}>
            <ChevronDown size={15} />{t('editor.erEntityLabel')}<span>{state.entities.length}</span>
          </button>
          <button className="er-action" aria-label={t('editor.addErEntity')} onClick={() => { setShowEntities(true); addEntity() }}>
            <Plus size={14} />{t('editor.addErEntity').replace(/^\+\s*/, '')}
          </button>
        </div>
        <div id="er-entity-list" hidden={!showEntities} className="er-card-list">
          {state.entities.map(ent => (
            <div key={ent.id} className="er-card">
              <div className="er-row er-name">
                <Table2 size={15} />
                <input
                  aria-label={t('editor.erEntityLabel')}
                  value={ent.label}
                  onChange={(e) => renameEntity(ent.id, e.target.value)}
                />
                <button onClick={() => removeEntity(ent.id)} className="er-delete" title={t('editor.deleteErEntity')}>
                  <Trash2 size={14} />
                </button>
              </div>
              <input
                aria-label={t('editor.erGroupPlaceholder')}
                placeholder={t('editor.erGroupPlaceholder')}
                value={ent.group || ''}
                onChange={(e) => updateEntity(ent.id, { group: e.target.value || undefined })}
              />
              <textarea
                aria-label={t('editor.erFieldsPlaceholder')}
                rows={Math.min(7, Math.max(2, (ent.fieldsText?.split('\n').length ?? ent.fields?.length ?? 0) + 1))}
                placeholder={t('editor.erFieldsPlaceholder')}
                value={ent.fieldsText ?? fieldsToText(ent.fields)}
                spellCheck={false}
                onChange={(e) => updateEntity(ent.id, { fieldsText: e.target.value === fieldsToText(ent.fields) ? undefined : e.target.value })}
              />
            </div>
          ))}
        </div>
      </section>

      {state.entities.length > 0 && (
        <section>
          <div className="er-row er-section-heading">
            <button aria-expanded={showRelations} aria-controls="er-relation-list" onClick={() => setShowRelations(!showRelations)}>
              <ChevronDown size={15} />{t('editor.erRelationLabel')}<span>{state.relationships.length}</span>
            </button>
            <button className="er-action" aria-label={t('editor.addErRelation')} onClick={() => { setShowRelations(true); addRelation() }}>
              <Plus size={14} />{t('editor.addErRelation').replace(/^\+\s*/, '')}
            </button>
          </div>
          <div id="er-relation-list" hidden={!showRelations} className="er-card-list">
            {state.relationships.map(rel => (
              <div key={rel.id} className="er-card" data-model-label={labelReview[labelKey(rel)] || undefined}>
                <div className="er-row er-name">
                  <Diamond size={15} />
                  <input
                    aria-label={t('editor.erRelationName')}
                    value={rel.label}
                    placeholder={t('editor.erRelationName')}
                    onChange={(e) => updateRelation(rel.id, { label: e.target.value })}
                  />
                  <button onClick={() => removeRelation(rel.id)} className="er-delete" title={t('editor.deleteErRelation')}>
                    <Trash2 size={14} />
                  </button>
                </div>
                {typeof labelReview[labelKey(rel)] === 'string' && <div className="er-row er-label-review">
                  <span>{t('editor.suggestedName')}</span>
                  <button type="button" onClick={() => updateRelation(rel.id, { label: labelReview[labelKey(rel)] })}>
                    {t('editor.useRuleName', { name: labelReview[labelKey(rel)] })}
                  </button>
                </div>}
                <div className="er-relation-grid">
                  {(rel.source === rel.target || rel.sourceRole || rel.targetRole) && (
                    <>
                      <label>{t('editor.erSourceRole')}
                        <input value={rel.sourceRole || ''} onChange={(e) => updateRelation(rel.id, { sourceRole: e.target.value })} />
                      </label>
                      <label>{t('editor.erTargetRole')}
                        <input value={rel.targetRole || ''} onChange={(e) => updateRelation(rel.id, { targetRole: e.target.value })} />
                      </label>
                    </>
                  )}
                  <label>{t('editor.erSource')}
                    <select value={rel.source} onChange={(e) => updateRelation(rel.id, { source: e.target.value })}>
                      {state.entities.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
                    </select>
                  </label>
                  <label>{t('editor.erTarget')}
                    <select value={rel.target} onChange={(e) => updateRelation(rel.id, { target: e.target.value })}>
                      {state.entities.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
                    </select>
                  </label>
                  <label>{t('editor.erSourceCard')}
                    <select value={rel.sourceCard} onChange={(e) => updateRelation(rel.id, { sourceCard: e.target.value })}>
                      {['1', 'N', 'M', '0..1', '0..N'].map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </label>
                  <label>{t('editor.erTargetCard')}
                    <select value={rel.targetCard} onChange={(e) => updateRelation(rel.id, { targetCard: e.target.value })}>
                      {['1', 'N', 'M', '0..1', '0..N'].map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </label>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <ApplyBar disabled={isParsing}
        label={review?.selected.size ? t('editor.inferredAdd', { count: review.selected.size }) : undefined}
        onApply={apply} />
    </div>
  )
}
