import { useState, useRef, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { uid } from '../../utils/uid'
import { erSystemJson } from '../../data/mockData'
import { getApiKey, isAiSqlEnabled, saveAiSqlEnabled } from '../../utils/aiSettings'
import { suggestCenter } from '../../utils/erLayout'
import { fieldsToText } from '../../utils/erFields'
import { configToERState, erToJson, layoutErState, type ERState } from '../../utils/erEditor'
import { parseDiagram } from '../../utils/configSerialize'

interface Props {
  state?: ERState
  onApply: (json: string) => boolean
  mergeMn?: boolean
  onMergeMnChange?: (enabled: boolean) => void
}

export default function EREditor({ state: initial, onApply, mergeMn, onMergeMnChange }: Props) {
  const { t } = useTranslation()
  const [state, setState] = useState<ERState>(initial || { entities: [], relationships: [] })
  const [sqlText, setSqlText] = useState('')
  const [parseError, setParseError] = useState('')
  const [isParsing, setIsParsing] = useState(false)
  const [aiEnabled, setAiEnabled] = useState(isAiSqlEnabled)
  const hasKey = !!getApiKey()
  const useAi = aiEnabled && hasKey
  const [centerId, setCenterId] = useState('auto')
  const [parsePreview, setParsePreview] = useState<{ tables: number; relations: number; source: string; warnings: string[] } | null>(null)

  // App 已去掉 key={er-...-configVersion} 的重挂载，改为受控同步：
  // 外部配置变化（应用修改 / 撤销 / 导入）时刷新实体与关系，
  // 但本地 UI 状态（SQL 文本 / 合并 M:N / AI 布局 / 中心实体 / 解析提示）保持不变，
  // 否则点一次「应用修改」就把用户刚粘的 SQL 和布局选项清空了。
  const initialRef = useRef(initial)
  useEffect(() => {
    if (initialRef.current === initial) return
    initialRef.current = initial
    setState(initial || { entities: [], relationships: [] })
  }, [initial])

  // 切换图表或撤销后，旧的异步 SQL 结果不能覆盖新配置。
  const parseController = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    parseController.current = controller
    return () => controller.abort()
  }, [initial, sqlText, state, useAi])

  const handleParseSql = async () => {
    const signal = parseController.current?.signal
    if (!signal || signal.aborted) return
    setParseError('')
    setParsePreview(null)
    setIsParsing(true)

    try {
      let warnings: string[] = []
      let next: ERState
      if (useAi) {
        const { generateERFromAI } = await import('../../utils/aiService')
        if (signal.aborted) return
        const apiKey = getApiKey()
        if (!apiKey) throw new Error(t('editor.erAiNoKey'))
        next = await generateERFromAI(sqlText, apiKey, true, signal)
      } else {
        const { parseSql, sqlToERConfig } = await import('../../utils/sqlParser')
        if (signal.aborted) return
        const result = parseSql(sqlText)
        if (result.errors.length || !result.tables.length) {
          throw new Error(result.errors.join('\n') || t('editor.sqlParseError'))
        }
        warnings = result.warnings
        const { nodes, edges } = sqlToERConfig(result, { mergeManyToMany: false })
        next = configToERState(parseDiagram(JSON.stringify({ nodes, edges })))
      }
      if (signal.aborted) return
      if (!next.entities.length) throw new Error(t('editor.sqlParseError'))
      const fixedCenter = centerId !== 'auto' && next.entities.some(e => e.id === centerId)
      if (fixedCenter) next = layoutErState(next, centerId)
      if (!onApply(erToJson(next))) return
      if (!fixedCenter) setCenterId('auto')
      setParsePreview({ tables: next.entities.length, relations: next.relationships.length, source: useAi ? 'AI' : 'Local', warnings })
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
    const next = layoutErState(state, 'auto')
    if (onApply(erToJson(next))) setCenterId('auto')
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    const file = e.dataTransfer.files?.[0]
    if (file) {
      const reader = new FileReader()
      reader.onload = (ev) => {
        if (ev.target?.result) {
          setSqlText(ev.target.result as string)
        }
      }
      reader.readAsText(file)
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
  }

  const addEntity = () => {
    setState(s => ({
      ...s,
      entities: [...s.entities, { id: `ent_${uid()}`, label: t('editor.newErEntity') }],
    }))
  }

  const removeEntity = (entId: string) => {
    setState(s => ({
      ...s,
      entities: s.entities.filter(e => e.id !== entId),
      relationships: s.relationships.filter(r => r.source !== entId && r.target !== entId),
    }))
  }

  const renameEntity = (entId: string, label: string) => {
    setState(s => ({
      ...s,
      entities: s.entities.map(e => e.id === entId ? { ...e, label } : e),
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

  return (
    <div className="space-y-4">
      {/* SQL Input */}
      <div className="border border-gray-200 rounded-lg bg-white p-3">
        <div className="flex items-center gap-3 mb-2 text-xs text-gray-600">
          <h3 className="mr-auto font-semibold">{t('editor.importSql')}</h3>
          <button disabled={isParsing || !!sqlText.trim()} className="hover:underline disabled:opacity-40"
            onClick={() => setSqlText(t('editor.sqlExample'))}>{t('editor.fillSql')}</button>
          <button disabled={isParsing} className="hover:underline" onClick={() => {
            if (!window.confirm(t('editor.loadErConfirm'))) return
            setCenterId('auto')
            setParsePreview(null)
            setParseError('')
            onApply(erSystemJson)
          }}>{t('editor.loadEr')}</button>
        </div>
        <textarea
          className="w-full h-40 text-xs font-mono border border-gray-300 rounded p-2 mb-2 focus:outline-none focus:ring-1 focus:ring-black resize-y"
          placeholder={t('editor.sqlExample').replace(/\\n/g, '\n') + '\n\n(支持将 .sql 文件拖拽到此处)'}
          value={sqlText}
          onChange={(e) => setSqlText(e.target.value)}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
        />
        {parseError && (
          <div role="alert" className="text-xs text-red-500 mb-2 bg-red-50 rounded p-2 whitespace-pre-wrap">{parseError}</div>
        )}
        {parsePreview && (
          <div className="text-xs text-green-600 mb-2 bg-green-50 rounded p-2">
            {t('editor.sqlPreview')} ({parsePreview.source}): {parsePreview.tables} {t('editor.sqlTables')}, {parsePreview.relations} {t('editor.sqlRelations')}
          </div>
        )}
        {!!parsePreview?.warnings.length && (
          <div role="status" className="text-xs text-amber-800 mb-2 bg-amber-50 rounded p-2 whitespace-pre-wrap">
            {parsePreview.warnings.join('\n')}
          </div>
        )}
        <div className="flex items-center gap-2 mb-2">
          <button
            disabled={!hasKey}
            aria-pressed={useAi}
            onClick={() => {
              setAiEnabled(!useAi)
              saveAiSqlEnabled(!useAi)
            }}
            className={`px-3 py-1 text-xs rounded border font-medium transition-colors ${useAi ? 'bg-black text-white border-black' : 'bg-white text-gray-600 border-gray-300 hover:border-gray-500'}`}
            title={t('editor.aiLayoutHint')}
          >
            {useAi ? t('editor.aiLayoutOn') : t('editor.aiLayoutOff')}
          </button>
          {onMergeMnChange && <button
            aria-pressed={mergeMn}
            onClick={() => onMergeMnChange(!mergeMn)}
            className={`px-3 py-1 text-xs rounded border font-medium transition-colors ${mergeMn ? 'bg-black text-white border-black' : 'bg-white text-gray-600 border-gray-300 hover:border-gray-500'}`}
            title={t('editor.mergeMnHint')}
          >
            {mergeMn ? t('editor.mergeMnOn') : t('editor.mergeMnOff')}
          </button>}
        </div>
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] text-gray-400 flex-1">
            {useAi ? t('editor.aiLayoutHint') : t('editor.localSqlHint')} · {t('editor.mergeMnHint')}
          </span>
        </div>
        <div className="flex items-center gap-2 mb-2">
          <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-gray-600">
            <span className="shrink-0">{t('editor.layoutCenter')}</span>
            <select
              className="min-w-0 flex-1 px-1 py-1 border border-gray-300 rounded bg-white disabled:opacity-50"
              disabled={state.entities.length < 2}
              value={centerId}
              onChange={(e) => {
                const center = e.target.value
                setCenterId(center)
                setState(s => layoutErState(s, center))
              }}
            >
              <option value="auto">
                {t('editor.layoutCenterAuto', {
                  name: autoCenter?.label ?? t('editor.layoutCenterAutoFallback'),
                })}
              </option>
              {state.entities.map((e) => (
                <option key={e.id} value={e.id}>{e.label}</option>
              ))}
            </select>
          </label>
          <button
            onClick={handleAutoArrange}
            disabled={!state.entities.length || isParsing}
            title={t('editor.autoArrangeHint')}
            className="shrink-0 px-2 py-1 text-xs font-medium rounded border border-gray-300 bg-white hover:border-gray-500 disabled:opacity-40"
          >
            {t('editor.autoArrange')}
          </button>
        </div>
        <button
          onClick={handleParseSql}
          disabled={!sqlText.trim() || isParsing}
          className="w-full py-2 bg-black text-white text-sm font-medium rounded hover:bg-gray-800 disabled:opacity-30"
        >
          {isParsing ? t(useAi ? 'editor.sqlAiParsing' : 'editor.sqlLocalParsing') : t('editor.sqlGenerate')}
        </button>
      </div>

      {/* Entity List */}
      <div>
        <button onClick={addEntity} className="w-full py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500 mb-3">
          {t('editor.addErEntity')}
        </button>
        <div className="space-y-2">
          {state.entities.map((ent) => (
            <div key={ent.id} className="px-3 py-2 border border-gray-200 rounded-lg bg-white">
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-400 shrink-0">▪</span>
                <input
                  className="flex-1 text-sm bg-transparent focus:outline-none font-medium"
                  value={ent.label}
                  onChange={(e) => renameEntity(ent.id, e.target.value)}
                />
                <button
                  onClick={() => removeEntity(ent.id)}
                  className="text-gray-400 hover:text-red-500 text-sm"
                  title={t('editor.deleteErEntity')}
                >×</button>
              </div>
              <input
                className="w-full mt-1 px-1 py-0.5 text-xs border border-gray-300 rounded"
                placeholder={t('editor.erGroupPlaceholder')}
                value={ent.group || ''}
                onChange={(e) => updateEntity(ent.id, { group: e.target.value || undefined })}
              />
              <textarea
                className="w-full mt-1 px-1 py-1 text-xs border border-gray-300 rounded font-mono resize-y"
                rows={Math.min(7, Math.max(2, (ent.fieldsText?.split('\n').length ?? ent.fields?.length ?? 0) + 1))}
                placeholder={t('editor.erFieldsPlaceholder')}
                value={ent.fieldsText ?? fieldsToText(ent.fields)}
                onChange={(e) => updateEntity(ent.id, { fieldsText: e.target.value })}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Relationship List */}
      {state.entities.length > 0 && (
        <div>
          <button onClick={addRelation} className="w-full py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500 mb-3">
            {t('editor.addErRelation')}
          </button>
          <div className="space-y-2">
            {state.relationships.map((rel) => (
              <div key={rel.id} className="border border-gray-200 rounded-lg bg-white p-3">
                <div className="flex items-center gap-2 mb-2">
                  <span className="text-xs text-gray-400 shrink-0">◇</span>
                  <input
                    className="flex-1 text-sm bg-transparent focus:outline-none font-medium"
                    value={rel.label}
                    placeholder={t('editor.erRelationName')}
                    onChange={(e) => updateRelation(rel.id, { label: e.target.value })}
                  />
                  <button
                    onClick={() => removeRelation(rel.id)}
                    className="text-gray-400 hover:text-red-500 text-sm"
                    title={t('editor.deleteErRelation')}
                  >×</button>
                </div>
                {(rel.source === rel.target || rel.sourceRole || rel.targetRole) && (
                  <div className="grid grid-cols-2 gap-2 text-xs mb-2">
                    <label className="text-gray-500">{t('editor.erSourceRole')}
                      <input className="w-full px-2 py-1 border border-gray-300 rounded mt-1" value={rel.sourceRole || ''} onChange={(e) => updateRelation(rel.id, { sourceRole: e.target.value })} />
                    </label>
                    <label className="text-gray-500">{t('editor.erTargetRole')}
                      <input className="w-full px-2 py-1 border border-gray-300 rounded mt-1" value={rel.targetRole || ''} onChange={(e) => updateRelation(rel.id, { targetRole: e.target.value })} />
                    </label>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="text-gray-400 block mb-1">{t('editor.erSource')}</label>
                    <select
                      className="w-full px-1 py-1 border border-gray-300 rounded text-xs bg-white"
                      value={rel.source}
                      onChange={(e) => updateRelation(rel.id, { source: e.target.value })}
                    >
                      {state.entities.map(e => (
                        <option key={e.id} value={e.id}>{e.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-gray-400 block mb-1">{t('editor.erTarget')}</label>
                    <select
                      className="w-full px-1 py-1 border border-gray-300 rounded text-xs bg-white"
                      value={rel.target}
                      onChange={(e) => updateRelation(rel.id, { target: e.target.value })}
                    >
                      {state.entities.map(e => (
                        <option key={e.id} value={e.id}>{e.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-gray-400 block mb-1">{t('editor.erSourceCard')}</label>
                    <select
                      className="w-full px-1 py-1 border border-gray-300 rounded text-xs bg-white"
                      value={rel.sourceCard}
                      onChange={(e) => updateRelation(rel.id, { sourceCard: e.target.value })}
                    >
                      <option value="1">1</option>
                      <option value="N">N</option>
                      <option value="M">M</option>
                      <option value="0..1">0..1</option>
                      <option value="0..N">0..N</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-gray-400 block mb-1">{t('editor.erTargetCard')}</label>
                    <select
                      className="w-full px-1 py-1 border border-gray-300 rounded text-xs bg-white"
                      value={rel.targetCard}
                      onChange={(e) => updateRelation(rel.id, { targetCard: e.target.value })}
                    >
                      <option value="1">1</option>
                      <option value="N">N</option>
                      <option value="M">M</option>
                      <option value="0..1">0..1</option>
                      <option value="0..N">0..N</option>
                    </select>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Apply Button：不再受 entities.length > 0 门禁，空实体（全删）也要能提交 */}
      <button
        onClick={() => onApply(erToJson(state))}
        className="w-full py-2 bg-black text-white text-sm font-medium rounded hover:bg-gray-800"
      >
        {t('editor.apply')}
      </button>
    </div>
  )
}
