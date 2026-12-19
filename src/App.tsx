import { useErElkLayout } from './hooks/useErElkLayout'
import { Undo2, Redo2, Download, Settings2, Keyboard, Grid2X2, Languages, RotateCcw, Check, Ellipsis, Upload, Eye, PanelLeftClose, BookOpen, Scale } from 'lucide-react'
import { lazy, Suspense, useState, useCallback, useMemo, useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ReactFlowProvider } from '@xyflow/react'
import { UseCaseDiagram, EntityAttributeDiagram } from './components/diagrams/GroupDiagram'
import NodeEditor from './components/panels/NodeEditor'
import ExportDataModal from './components/panels/ExportDataModal'
import SettingsModal from './components/panels/SettingsModal'
import DiagramNav from './components/DiagramNav'
import EditorFooter from './components/EditorFooter'
import { pagePath } from './seo/pages'
import Guide from './seo/Guide'
import { useDiagramPage } from './seo/useDiagramPage'
import CanvasToolbar from './components/CanvasToolbar'
import ModalFrame from './components/panels/ModalFrame'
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

const narrow = window.matchMedia('(max-width: 820px)')
function watchWidth(change: () => void) {
  narrow.addEventListener('change', change)
  return () => narrow.removeEventListener('change', change)
}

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
  const mobile = useSyncExternalStore(watchWidth, () => narrow.matches)
  const [mobileEditor, setMobileEditor] = useState(false)
  const [desktopEditor, setDesktopEditor] = useState(true)
  const [focused, setFocused] = useState(false)
  const editorOpen = !focused && (mobile ? mobileEditor : desktopEditor)
  const setEditor = mobile ? setMobileEditor : setDesktopEditor
  const { page, base, active, navigate, guide, showGuide, closeGuide } = useDiagramPage()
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
      if (e.key === 'Escape' && !editable) {
        setFocused(false)
        if (!target?.closest('details')) setMobileEditor(false)
      }
      if (e.key === '?' && !editable) {
        e.preventDefault()
        setShowShortcuts((s) => !s)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const handleApply = useCallback(
    (json: string, options?: { keepEditorOpen: boolean }) => {
      try {
        pushConfigs({ ...configs, [active]: parseEditorDiagram(active, json) })
        if (active !== 'flowchart' && !options?.keepEditorOpen) setMobileEditor(false)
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
  const [localModel, setLocalModel] = useState(() => safeGetItem('diagram-er-local-model') !== 'false')
  const chenConfig = useMemo(() => {
    const projected = mergeMn && erNotation === 'chen' ? chenProjection(erState) : erState
    return projected === erState ? configs.er : parseDiagram(erToJson(projected))
  }, [configs.er, erState, mergeMn, erNotation])
  const elkEr = useErElkLayout(chenConfig, active === 'er' && erNotation === 'chen', localModel)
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
    <>
    <div className="diagram-app" id="workspace" tabIndex={-1} data-focus={focused} data-mobile={mobile} lang={i18n.language}>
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
      <header className="app-bar">
        <a className="brand" href={base} aria-label={t('app.title')} onClick={e => {
          if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
          e.preventDefault()
          navigate('home')
        }}>
          <img src={base + 'favicon.svg'} width="34" height="34" alt="" />
          <span>{t('app.title')}</span>
        </a>
        <div className="history-actions">
          <button className="toolbar-icon" onClick={undo} disabled={!canUndo}
            title={t('toolbar.undo') + ' (Ctrl+Z)'} aria-label={t('toolbar.undo')}><Undo2 size={18} /></button>
          <button className="toolbar-icon" onClick={redo} disabled={!canRedo}
            title={t('toolbar.redo') + ' (Ctrl+Y)'} aria-label={t('toolbar.redo')}><Redo2 size={18} /></button>
        </div>
        <div className="app-actions">
          <button type="button" className="toolbar-action contact-action" title={t('toolbar.guide')}
            aria-label={t('toolbar.guide')} aria-haspopup="dialog" onClick={() => showGuide(page)}>
            <BookOpen size={17} aria-hidden /><span>{t('toolbar.guide')}</span>
          </button>
          <PromoPopup />
          <span className="divider" />
          <button onClick={handleImport} className="toolbar-action import-action" title={t('toolbar.import')} aria-label={t('toolbar.import')}>
            <Upload size={16} aria-hidden /><span>{t('toolbar.import')}</span>
          </button>
          <button onClick={() => setShowExport(true)} disabled={active === 'er' && erNotation === 'chen' && elkEr.pending}
            className="toolbar-action export-action" title={t('toolbar.exportImage')} aria-label={t('toolbar.exportImage')}>
            <Download size={16} aria-hidden /><span>{t('toolbar.exportImage')}</span>
          </button>
          <details className="relative"
            onToggle={event => { if (event.currentTarget.open) setConflictKeys(listDiagramConflicts()) }}
            onKeyDown={(event) => { if (event.key === 'Escape') event.currentTarget.removeAttribute('open') }}
            onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) event.currentTarget.removeAttribute('open') }}>
            <summary className="toolbar-icon" aria-label={t('toolbar.more')} title={t('toolbar.more')}><Ellipsis size={20} /></summary>
            <div className="absolute right-0 top-full z-50 mt-2 w-60 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-78px)] overflow-auto rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg"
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
              <a href={base + 'license/'} target="_blank" rel="noopener noreferrer" className={menuItem}><Scale size={16} /><span>{t('footer.license')}</span></a>
              <div className="my-1 border-t border-gray-100" />
              <button onClick={handleReset} className={`${menuItem} text-red-600 hover:bg-red-50 [&>svg]:text-red-500`}><RotateCcw size={16} /><span>{t('toolbar.resetAll')}</span></button>
            </div>
          </details>
        </div>
      </header>

      <div className="workbench">
        <DiagramNav active={active} mobile={mobile} base={base} onChange={navigate} onSettings={() => setShowSettings(true)} />
        <main id="diagram-workspace" role="tabpanel" aria-labelledby={'diagram-' + active}>
          <aside id="editor" hidden={!editorOpen}>
            <button className="editor-hide" onClick={() => setEditor(false)}
              title={t(mobile ? 'toolbar.preview' : 'toolbar.closeEditor')}
              aria-label={t(mobile ? 'toolbar.preview' : 'toolbar.closeEditor')}>
              {mobile ? <><Eye size={16} />{t('toolbar.preview')}</> : <PanelLeftClose size={17} />}
            </button>
            {active === 'usecase' && <NodeEditor key={`usecase-${configVersion}`} type="usecase" useCase={ucState} onApply={handleApply} />}
            {active === 'structure' && <NodeEditor key={`structure-${configVersion}`} type="structure" tree={treeState} onApply={handleApply} />}
            {active === 'entity' && <NodeEditor key={`entity-${configVersion}`} type="entity" entity={entityState} onApply={handleApply} />}
            {/* ER 编辑器不再按 configVersion 重挂载：内部用 useEffect 同步 state，
                sqlText / 合并M:N / AI布局 / 中心实体 这些输入不会在「应用修改」后被打回原状 */}
            {active === 'er' && <NodeEditor type="er" er={erState} onApply={handleApply} attributeMode={erNotation === 'attribute'}
              localModel={localModel} onLocalModelChange={enabled => {
                setLocalModel(enabled)
                safeSetItem('diagram-er-local-model', String(enabled))
              }}
              mergeMn={mergeMn} onMergeMnChange={enabled => {
                setMergeMn(enabled)
                safeSetItem('diagram-er-merge-mn', String(enabled))
              }} />}
            {active === 'sequence' && <NodeEditor key={`sequence-${configVersion}`} type="sequence" sequence={seqState} onApply={handleApply} />}
            {active === 'class' && <NodeEditor key={`class-${configVersion}`} type="class" classState={classState} onApply={handleApply} />}
            {active === 'activity' && <NodeEditor key={`activity-${configVersion}`} type="activity" activity={activityState} onApply={handleApply} />}
            {active === 'deployment' && <NodeEditor key={`deployment-${configVersion}`} type="deployment" deployment={deploymentState} onApply={handleApply} />}
            {active === 'flowchart' && <NodeEditor type="flowchart" flow={flowState} onApply={handleApply} selectedFlowStep={flowSelection} onSelectFlowStep={setSelectedFlowStep} />}
            <EditorFooter key={base + page} base={base} path={base + pagePath(page)} />
          </aside>
          <div className="workspace-canvas" data-grid={showGrid} inert={mobile && editorOpen}>
            <CanvasToolbar notation={active === 'er' ? erNotation : undefined} onNotation={changeErNotation}
              showEditor={editorOpen} onOpenEditor={() => setEditor(true)} mobile={mobile}
              grid={showGrid} onGrid={() => setShowGrid(!showGrid)} focused={focused} onFocus={() => setFocused(!focused)} />
            <div className="canvas-content">
              <ReactFlowProvider key={active}>
                {active === 'usecase' && configs.usecase.nodes.length > 0 && (
                  <UseCaseDiagram config={configs.usecase} />
                )}
                {active === 'usecase' && configs.usecase.nodes.length === 0 && (
                  <div className="flex items-center justify-center h-full text-gray-400">{t('editor.addActor')}</div>
                )}
                {active === 'entity' && configs.entity.nodes.length > 0 && (
                  <EntityAttributeDiagram config={configs.entity} />
                )}
                {active === 'entity' && configs.entity.nodes.length === 0 && (
                  <div className="flex items-center justify-center h-full text-gray-400">{t('editor.addEntityNode')}</div>
                )}
              </ReactFlowProvider>
              <Suspense fallback={<div className="canvas-loading" role="status" aria-label={t('toolbar.loading')} />}>
                {active === 'structure' && (
                  <StructureDiagram nodes={configs.structure.nodes} edges={configs.structure.edges} />
                )}
                {active === 'er' && configs.er.nodes.length > 0 && (
                  elkEr.pending && erNotation === 'chen' ? <div className="flex h-full items-center justify-center text-sm text-gray-500">{t('editor.erLayoutPending')}</div> : <>
                    {elkEr.error && <div role="alert" className="p-2 text-xs text-amber-700">{t('editor.erLayoutFallback')}</div>}
                    <ERDiagram nodes={(erNotation === 'chen' ? elkEr.config : configs.er).nodes}
                      edges={(erNotation === 'chen' ? elkEr.config : configs.er).edges} notation={erNotation}
                      onNodesChange={nodes => pushConfigs({ ...configs, er: { ...configs.er, nodes } })} />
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
        </main>
      </div>

      {/* Modals */}
      {showExport && <Suspense fallback={null}><ExportModal active={active} config={active === 'er' && erNotation === 'chen' ? elkEr.config : configs[active as DiagramType]} erNotation={erNotation} onClose={() => setShowExport(false)} /></Suspense>}
      {showDataExport && <ExportDataModal configs={configs} onClose={() => setShowDataExport(false)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}

      {pendingImport && (
        <ModalFrame title={t('import.confirmTitle')} icon={Upload} width={430} onClose={() => setPendingImport(null)}
          footer={<>
            <button className="dm-button" onClick={() => setPendingImport(null)}>{t('import.cancel')}</button>
            <button className="dm-button dm-primary" onClick={confirmImport}>{t('import.confirm')}</button>
          </>}>
          <ul className="divide-y divide-slate-100">
            {tabKeys.map(key => pendingImport[key] &&
              <li key={key} className="flex items-center justify-between py-2 text-sm">
                {t(`app.${key}`)}
                <span className="font-medium text-indigo-600">{configs[key].nodes.length} → {pendingImport[key].nodes.length}</span>
              </li>)}
          </ul>
        </ModalFrame>
      )}
      {showShortcuts && (
        <ModalFrame title={t('shortcuts.title')} icon={Keyboard} width={405} onClose={() => setShowShortcuts(false)}>
          <div className="space-y-3">
            {(t('shortcuts.list', { returnObjects: true }) as { keys: string; desc: string }[]).map(s => (
              <div key={s.keys} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-slate-600">{s.desc}</span>
                <kbd className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-700">{s.keys}</kbd>
              </div>
            ))}
          </div>
        </ModalFrame>
      )}
    </div>
    <ModalFrame open={guide !== null} title={t('toolbar.guide')} icon={BookOpen} width={1020}
      className="dm-guide" onClose={closeGuide}>
      <Guide key={guide ?? 'closed'} page={guide ?? page} base={base} onSelect={showGuide} />
    </ModalFrame>
    </>
  )
}

export default App
