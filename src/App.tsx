import { useErElkLayout } from './hooks/useErElkLayout'
import { Undo2, Redo2, Download, Settings2, Keyboard, Grid2X2, Languages, RotateCcw, Check, ChevronDown } from 'lucide-react'
import { lazy, Suspense, useState, useCallback, useMemo, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ReactFlowProvider } from '@xyflow/react'
import { UseCaseDiagram, EntityAttributeDiagram } from './components/diagrams/GroupDiagram'
import NodeEditor from './components/panels/NodeEditor'
import ExportDataModal from './components/panels/ExportDataModal'
import SettingsModal from './components/panels/SettingsModal'
import PromoPopup from './components/PromoPopup'
import { useUndoRedo } from './hooks/useUndoRedo'
import { listDiagramConflicts, loadSession, LS_KEY, safeGetItem, safeSetItem, useDiagramPersistence } from './hooks/useDiagramPersistence'
import type { DiagramType, ConfigMap, ERNotation } from './types/diagram'
import { configToTreeState, configToEntityState } from './utils/hierarchyEditor'
import { configToSequenceState, configToClassState, configToActivityState, configToDeploymentState, configToFlowState } from './utils/umlEditor'
import { parseEditorDiagram, parseQuickFormat, mdSectionMap, quickFormatTypes } from './utils/editorInput'
import { initialConfigs } from './data/initialConfigs'
import { configsToJson, parseDiagram, parseConfigPatch, TAB_KEYS } from './utils/configSerialize'
import { chenProjection, configToERState, erToJson } from './utils/erEditor'
import { configToUseCaseState } from './utils/useCaseEditor'
import i18n from './i18n'

const StructureDiagram = lazy(() => import('./components/diagrams/StructureDiagram'))
const ERDiagram = lazy(() => import('./components/diagrams/ERDiagram'))
const SequenceDiagram = lazy(() => import('./components/diagrams/SequenceDiagram'))
const ClassDiagram = lazy(() => import('./components/diagrams/ClassDiagram'))
const ActivityDiagram = lazy(() => import('./components/diagrams/ActivityDiagram'))
const DeploymentDiagram = lazy(() => import('./components/diagrams/DeploymentDiagram'))
const FlowchartDiagram = lazy(() => import('./components/diagrams/FlowchartDiagram'))
const ExportModal = lazy(() => import('./components/panels/ExportModal'))

const BACKUP_KEY = LS_KEY + '-before-import'

const tabKeys = TAB_KEYS
const menuItem = 'flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-blue-500 [&>svg]:shrink-0 [&>svg]:text-gray-500'

function downloadJson(text: string, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

// ====== App ======

function App() {
  const { t } = useTranslation()
  const [active, setActive] = useState<DiagramType>('usecase')
  const [selectedFlowStep, setSelectedFlowStep] = useState<string | null>(null)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const toggleLang = () => { const next = i18n.language === 'zh' ? 'en' : 'zh'; i18n.changeLanguage(next); safeSetItem('lang', next) }

  const [session] = useState(() => loadSession(initialConfigs))
  const { present: configs, version: configVersion, push: pushConfigs, undo, redo, canUndo, canRedo } = useUndoRedo<ConfigMap>(session.configs)

  const { issue: saveIssue, conflictKey } = useDiagramPersistence(session, configs, configVersion)
  const [conflictKeys, setConflictKeys] = useState(listDiagramConflicts)

  // ? key → toggle shortcut panel
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      const editable = tag === 'INPUT' || tag === 'TEXTAREA' || !!target?.isContentEditable
      if (e.key === '?' && !editable) {
        e.preventDefault()
        setShowShortcuts((s) => !s)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const handleApply = useCallback(
    (json: string) => {
      try {
        pushConfigs({ ...configs, [active]: parseEditorDiagram(active, json) })
        return true
      } catch {
        alert(t('import.jsonError'))
        return false
      }
    },
    [active, configs, pushConfigs, t]
  )

  // ====== Derive editor states from configs ======
  const ucState = useMemo(() => configToUseCaseState(configs.usecase), [configs.usecase])
  const treeState = useMemo(() => configToTreeState(configs.structure), [configs.structure])
  const entityState = useMemo(() => configToEntityState(configs.entity), [configs.entity])
  const erState = useMemo(() => configToERState(configs.er), [configs.er])
  const seqState = useMemo(() => configToSequenceState(configs.sequence), [configs.sequence])
  const classState = useMemo(() => configToClassState(configs.class), [configs.class])
  const activityState = useMemo(() => configToActivityState(configs.activity), [configs.activity])
  const deploymentState = useMemo(() => configToDeploymentState(configs.deployment), [configs.deployment])
  const flowState = useMemo(() => configToFlowState(configs.flowchart), [configs.flowchart])
  const flowSelection = flowState.nodes.some((node) => node.id === selectedFlowStep) ? selectedFlowStep : flowState.nodes.find((node) => node.nodeType === 'process')?.id || flowState.nodes[0]?.id || null

  // ====== Modal state ======
  const [showExport, setShowExport] = useState(false)
  const [showDataExport, setShowDataExport] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [hasBackup, setHasBackup] = useState(() => !!safeGetItem(BACKUP_KEY))
  const [pendingImport, setPendingImport] = useState<Partial<ConfigMap> | null>(null)
  // ER 图表示法（chen=陈氏 / entity=实体直连 / attribute=字段环绕 / table=表格型）
  const [erNotation, setErNotation] = useState<ERNotation>(() => {
    try {
      const saved = localStorage.getItem('diagram-er-notation')
      if (saved === 'entity' || saved === 'attribute' || saved === 'table' || saved === 'chen') return saved
    } catch { /* 忽略隐私模式等异常 */ }
    return 'chen'
  })
  const [mergeMn, setMergeMn] = useState(() => safeGetItem('diagram-er-merge-mn') !== 'false')
  const chenConfig = useMemo(() => {
    const projected = mergeMn && erNotation === 'chen' ? chenProjection(erState) : erState
    return projected === erState ? configs.er : parseDiagram(erToJson(projected))
  }, [configs.er, erState, mergeMn, erNotation])
  const elkEr = useErElkLayout(chenConfig, active === 'er' && erNotation === 'chen')
  const changeErNotation = (n: ERNotation) => {
    setErNotation(n)
    try {
      localStorage.setItem('diagram-er-notation', n)
    } catch { /* 忽略 */ }
  }
  const [showGrid, setShowGrid] = useState(true)

  // ====== Reset ======
  const handleReset = () => {
    if (!window.confirm(t('reset.confirm'))) return
    pushConfigs(initialConfigs)
  }

  // ====== Import ======
  const confirmImport = () => {
    if (!pendingImport) return
    // Save only the affected diagrams. Restoring does not undo unrelated edits.
    const previous = Object.fromEntries(tabKeys.filter(key => pendingImport[key]).map(key => [key, configs[key]]))
    const saved = safeSetItem(BACKUP_KEY, configsToJson(previous))
    if (!saved && !window.confirm(t('import.backupFailed'))) return
    setHasBackup(saved)
    pushConfigs({ ...configs, ...pendingImport })
    setPendingImport(null)
  }

  const restoreBackup = () => {
    const patch = parseConfigPatch(safeGetItem(BACKUP_KEY) || '')
    if (patch) setPendingImport(patch)
    else alert(t('import.jsonError'))
  }

  const downloadConflict = (key: string) => {
    const json = safeGetItem(key)
    if (json) downloadJson(json, key + '.json')
    else alert(t('import.readError'))
  }

  const handleImport = () => {
    const input = document.createElement('input')
    input.type = 'file'; input.accept = '.json,.txt,.md'
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) return
      const reader = new FileReader()
      reader.onload = () => {
        const text = reader.result as string
        const trimmed = text.trim()
        let importConfigs: Partial<ConfigMap> | null
        // A JSON file with a typo must never fall back to plain text import.
        if (/\.json$/i.test(file.name) || trimmed.startsWith('{') || trimmed.startsWith('[')) {
          importConfigs = parseConfigPatch(text)
          if (!importConfigs) { alert(t('import.jsonError')); return }
        }
        // MD format —— 合并式：只覆盖文件里出现的节，其余图保持现状（旧实现会把其余 5 张图清空）
        else if (text.includes('\n# ') || text.startsWith('# ')) {
          const sections = text.split(/(?=^# )/m)
          const nextConfigs: Partial<ConfigMap> = {}
          let hasData = false
          sections.forEach((sec) => {
            const lines = sec.trim().split('\n')
            const header = lines[0].replace(/^# /, '').trim()
            const type = mdSectionMap[header]
            if (!type || !quickFormatTypes.includes(type)) return
            const body = lines.slice(1).join('\n').trim()
            if (!body) return
            const result = parseQuickFormat(body, type)
            if (result) { nextConfigs[type] = result; hasData = true }
          })
          if (hasData) importConfigs = nextConfigs
          else { alert(t('import.mdError')); return }
        }
        // Plain quick format
        else {
          if (!quickFormatTypes.includes(active)) { alert(t('import.quickUnsupported')); return }
          const result = parseQuickFormat(text, active)
          if (result) importConfigs = { [active]: result }
          else { alert(t('import.quickError')); return }
        }
        setPendingImport(importConfigs)
      }
      reader.onerror = () => alert(t('import.readError'))
      reader.readAsText(file)
    }
    input.click()
  }

  return (
    <div className="h-screen flex flex-col">
      {session.unreadable && <div role="alert" className="bg-amber-50 p-2 text-sm text-amber-900">
        {t('import.recovery')}
        <button className="ml-2 underline" onClick={() => downloadJson(session.unreadable, 'diagram-recovery.json')}>
          {t('import.downloadOriginal')}
        </button>
      </div>}
      {saveIssue && <div role="alert" className="bg-red-50 p-2 text-sm text-red-800">
        {t(`import.${saveIssue}`)}
        {saveIssue === 'saveConflict' &&
          <button className="ml-2 underline" onClick={() => downloadConflict(conflictKey)}>{t('import.downloadConflict')}</button>}
      </div>}
      {/* Top Navigation */}
      <header className="shrink-0 border-b border-gray-200 bg-white">
        <div className="flex items-center gap-3 px-4 py-2">
          <h1 className="shrink-0 whitespace-nowrap text-sm font-bold">{t('app.title')}</h1>
        <nav aria-label={t('toolbar.diagramTypes')} role="tablist" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
        {tabKeys.map((key) => (
          <button key={key} onClick={() => setActive(key)}
            role="tab" aria-selected={active === key}
            className={`shrink-0 whitespace-nowrap px-2 py-2 rounded-md text-xs font-medium transition-colors ${active === key ? 'bg-black text-white' : 'text-gray-600 hover:bg-gray-100'}`}>
            {t(`app.${key}`)}
          </button>
        ))}


        </nav>
          {active === 'er' && (
            <div className="flex shrink-0 items-center gap-0.5 whitespace-nowrap border-l border-gray-200 pl-3" title={t('editor.erNotationHint')}>
              <span className="text-[10px] text-gray-400 mr-1">{t('editor.erNotation')}</span>
              {([
                ['chen', t('editor.erNotationChen')],
                ['entity', t('editor.erNotationEntity')],
                ['attribute', t('editor.erNotationAttribute')],
                ['table', t('editor.erNotationTable')],
              ] as [ERNotation, string][]).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => changeErNotation(key)}
                  className={`px-2 py-1.5 text-xs rounded-md ${erNotation === key ? 'bg-black text-white' : 'text-gray-600 hover:bg-gray-100'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap border-l border-gray-200 pl-3">
            <button onClick={undo} disabled={!canUndo} className="rounded-md p-2 text-gray-600 disabled:opacity-30 hover:bg-gray-50" title={`${t('toolbar.undo')} (Ctrl+Z)`} aria-label={t('toolbar.undo')}><Undo2 size={15} /></button>
            <button onClick={redo} disabled={!canRedo} className="rounded-md p-2 text-gray-600 disabled:opacity-30 hover:bg-gray-50" title={`${t('toolbar.redo')} (Ctrl+Y)`} aria-label={t('toolbar.redo')}><Redo2 size={15} /></button>
            <button onClick={handleImport} className="rounded-md border border-gray-200 px-3 py-2 text-xs hover:bg-gray-50">{t('toolbar.import')}</button>
            <button onClick={() => setShowExport(true)} disabled={active === 'er' && erNotation === 'chen' && elkEr.pending} className="rounded-md bg-black px-4 py-2 text-xs font-medium text-white hover:bg-gray-800">{t('toolbar.exportImage')}</button>
            <details className="relative"
              onToggle={event => { if (event.currentTarget.open) setConflictKeys(listDiagramConflicts()) }}
              onKeyDown={(event) => { if (event.key === 'Escape') event.currentTarget.removeAttribute('open') }}
              onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) event.currentTarget.removeAttribute('open') }}>
              <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md border border-gray-200 px-3 py-2 text-xs hover:bg-gray-50">{t('toolbar.more')}<ChevronDown size={13} /></summary>
              <div className="absolute right-0 top-full z-50 mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg"
                onClick={(event) => { if ((event.target as Element).closest('button')) event.currentTarget.closest('details')?.removeAttribute('open') }}>
                {hasBackup && <button onClick={restoreBackup} className={menuItem}><RotateCcw size={16} /><span>{t('import.restore')}</span></button>}
                {!!conflictKeys.length && <div className="max-h-40 overflow-y-auto">
                  {conflictKeys.map(key => (
                    <button key={key} onClick={() => downloadConflict(key)} className={menuItem}>
                      <Download size={16} /><span>{t('import.downloadConflict')} · {key.slice(-6)}</span>
                    </button>
                  ))}
                </div>}
                <button onClick={() => setShowDataExport(true)} className={menuItem}><Download size={16} /><span>{t('toolbar.exportData')}</span></button>
                <div className="my-1 border-t border-gray-100" />
                <button onClick={() => setShowSettings(true)} className={menuItem}><Settings2 size={16} /><span>{t('toolbar.settings')}</span></button>
                <div className="my-1 border-t border-gray-100" />
                <button onClick={() => setShowGrid(!showGrid)} aria-pressed={showGrid} className={menuItem}><Grid2X2 size={16} /><span className="flex-1">{t('toolbar.canvasGrid')}</span>{showGrid && <Check size={15} />}</button>
                <button onClick={toggleLang} className={menuItem}><Languages size={16} /><span className="flex-1">{t('toolbar.language')}</span><span className="text-xs text-gray-400">{t('toolbar.lang')}</span></button>
                <button onClick={() => setShowShortcuts(true)} className={menuItem}><Keyboard size={16} /><span>{t('toolbar.shortcuts')}</span></button>
                <div className="my-1 border-t border-gray-100" />
                <button onClick={handleReset} className={`${menuItem} text-red-600 hover:bg-red-50 [&>svg]:text-red-500`}><RotateCcw size={16} /><span>{t('toolbar.resetAll')}</span></button>
              </div>
            </details>
          </div>
        </div>


      </header>

      {/* Body */}
      <div className="flex flex-1 overflow-hidden">
        {active === 'usecase' && <NodeEditor key={`usecase-${configVersion}`} type="usecase" useCase={ucState} onApply={handleApply} />}
        {active === 'structure' && <NodeEditor key={`structure-${configVersion}`} type="structure" tree={treeState} onApply={handleApply} />}
        {active === 'entity' && <NodeEditor key={`entity-${configVersion}`} type="entity" entity={entityState} onApply={handleApply} />}
        {/* ER 编辑器不再按 configVersion 重挂载：内部用 useEffect 同步 state，
            sqlText / 合并M:N / AI布局 / 中心实体 这些输入不会在「应用修改」后被打回原状 */}
        {active === 'er' && <NodeEditor type="er" er={erState} onApply={handleApply}
          mergeMn={mergeMn} onMergeMnChange={enabled => {
            setMergeMn(enabled)
            safeSetItem('diagram-er-merge-mn', String(enabled))
          }} />}
        {active === 'sequence' && <NodeEditor key={`sequence-${configVersion}`} type="sequence" sequence={seqState} onApply={handleApply} />}
        {active === 'class' && <NodeEditor key={`class-${configVersion}`} type="class" classState={classState} onApply={handleApply} />}
        {active === 'activity' && <NodeEditor key={`activity-${configVersion}`} type="activity" activity={activityState} onApply={handleApply} />}
        {active === 'deployment' && <NodeEditor key={`deployment-${configVersion}`} type="deployment" deployment={deploymentState} onApply={handleApply} />}
        {active === 'flowchart' && <NodeEditor type="flowchart" flow={flowState} onApply={handleApply} selectedFlowStep={flowSelection} onSelectFlowStep={setSelectedFlowStep} />}

        <div className="flex-1">
          <ReactFlowProvider key={active}>
            {active === 'usecase' && configs.usecase.nodes.length > 0 && (
              <UseCaseDiagram config={configs.usecase} showGrid={showGrid} />
            )}
            {active === 'usecase' && configs.usecase.nodes.length === 0 && (
              <div className="flex items-center justify-center h-full text-gray-400">{t('editor.addActor')}</div>
            )}
            {active === 'entity' && configs.entity.nodes.length > 0 && (
              <EntityAttributeDiagram config={configs.entity} showGrid={showGrid} />
            )}
            {active === 'entity' && configs.entity.nodes.length === 0 && (
              <div className="flex items-center justify-center h-full text-gray-400">{t('editor.addEntityNode')}</div>
            )}
          </ReactFlowProvider>
          <Suspense fallback={null}>
            {active === 'structure' && (
              <StructureDiagram nodes={configs.structure.nodes} edges={configs.structure.edges} />
            )}
            {active === 'er' && configs.er.nodes.length > 0 && (
              elkEr.pending && erNotation === 'chen' ? <div className="flex h-full items-center justify-center text-sm text-gray-500">{t('editor.erLayoutPending')}</div> : <>
                {elkEr.error && <div role="alert" className="p-2 text-xs text-amber-700">{t('editor.erLayoutFallback')}</div>}
                <ERDiagram nodes={(erNotation === 'chen' ? elkEr.config : configs.er).nodes} edges={(erNotation === 'chen' ? elkEr.config : configs.er).edges} notation={erNotation} />
              </>
            )}
            {active === 'er' && configs.er.nodes.length === 0 && (
              <div className="flex items-center justify-center h-full text-gray-400">{t('editor.addErEntityHint')}</div>
            )}
            {active === 'sequence' && configs.sequence.nodes.length > 0 && (
              <SequenceDiagram nodes={configs.sequence.nodes} edges={configs.sequence.edges} />
            )}
            {active === 'sequence' && configs.sequence.nodes.length === 0 && (
              <div className="flex items-center justify-center h-full text-gray-400">{t('editor.addParticipantHint')}</div>
            )}
            {active === 'class' && configs.class.nodes.length > 0 && (
              <ClassDiagram nodes={configs.class.nodes} edges={configs.class.edges} />
            )}
            {active === 'class' && configs.class.nodes.length === 0 && (
              <div className="flex items-center justify-center h-full text-gray-400">{t('editor.addClassHint')}</div>
            )}
            {active === 'activity' && configs.activity.nodes.length > 0 && (
              <ActivityDiagram nodes={configs.activity.nodes} edges={configs.activity.edges} />
            )}
            {active === 'activity' && configs.activity.nodes.length === 0 && (
              <div className="flex items-center justify-center h-full text-gray-400">{t('editor.addActivityHint')}</div>
            )}
            {active === 'deployment' && configs.deployment.nodes.length > 0 && (
              <DeploymentDiagram nodes={configs.deployment.nodes} edges={configs.deployment.edges} />
            )}
            {active === 'deployment' && configs.deployment.nodes.length === 0 && (
              <div className="flex items-center justify-center h-full text-gray-400">{t('editor.addDeploymentHint')}</div>
            )}
            {active === 'flowchart' && configs.flowchart.nodes.length > 0 && (
              <FlowchartDiagram nodes={configs.flowchart.nodes} edges={configs.flowchart.edges} selectedNodeId={flowSelection} onNodeSelect={setSelectedFlowStep} />
            )}
            {active === 'flowchart' && configs.flowchart.nodes.length === 0 && (
              <div className="flex items-center justify-center h-full text-gray-400">{t('editor.flowNoNodes')}</div>
            )}
          </Suspense>
        </div>
      </div>

      {/* Modals */}
      {showExport && <Suspense fallback={null}><ExportModal active={active} config={active === 'er' && erNotation === 'chen' ? elkEr.config : configs[active as DiagramType]} erNotation={erNotation} onClose={() => setShowExport(false)} /></Suspense>}
      {showDataExport && <ExportDataModal configs={configs} onClose={() => setShowDataExport(false)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}

      {/* 右下角推广二维码弹窗 */}
      <PromoPopup />
      {/* Import confirm modal */}
      {pendingImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="bg-white rounded-lg shadow-xl p-6 w-80">
            <p className="text-sm mb-4">{t('import.confirmTitle')}</p>
            <ul className="mb-4 text-sm">{tabKeys.map(key => pendingImport[key] &&
              <li key={key}>{t(`app.${key}`)} · {configs[key].nodes.length} → {pendingImport[key].nodes.length}</li>)}</ul>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setPendingImport(null)}
                className="px-4 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50">{t('import.cancel')}</button>
              <button onClick={confirmImport}
                className="px-4 py-1.5 text-sm bg-black text-white rounded hover:bg-gray-800">{t('import.confirm')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Shortcut Help Modal */}
      {showShortcuts && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={() => setShowShortcuts(false)}>
          <div className="bg-white rounded-lg shadow-xl p-6 min-w-[320px]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold">{t('shortcuts.title')}</h3>
              <button onClick={() => setShowShortcuts(false)} className="text-gray-400 hover:text-black text-lg leading-none">×</button>
            </div>
            <div className="space-y-2">
              {(t('shortcuts.list', { returnObjects: true }) as { keys: string; desc: string }[]).map((s) => (
                <div key={s.keys} className="flex items-center justify-between text-sm">
                  <span className="text-gray-500">{s.desc}</span>
                  <kbd className="px-1.5 py-0.5 bg-gray-100 border border-gray-300 rounded text-xs font-mono text-gray-700">{s.keys}</kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
