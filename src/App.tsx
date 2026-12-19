import { downloadFile } from './utils/fileDownload'
import { useErElkLayout } from './hooks/useErElkLayout'
import { Undo2, Redo2, Download, Settings2, Keyboard, Grid2X2, Languages, RotateCcw, Check, Ellipsis, Upload, Eye, PanelLeftClose, BookOpen, Scale, FolderOpen, ChevronDown, LayoutTemplate, Archive } from 'lucide-react'
import { lazy, Suspense, useState, useMemo, useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ReactFlowProvider } from '@xyflow/react'
import { UseCaseDiagram, EntityAttributeDiagram } from './components/diagrams/GroupDiagram'
import DocumentEditor from './components/DocumentEditor'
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
import { useHistoryKeys } from './hooks/useUndoRedo'
import { useWorkspace } from './workspace/useWorkspace'
import { useDocumentFiles, confirmStale } from './workspace/useDocumentFiles'
import { migrateWorkspace, projectJson, type Labels } from './workspace/documents'
import { openWorkspace, type Repository } from './workspace/storage'
import { listDiagramConflicts, loadSession, safeGetItem, safeSetItem } from './workspace/legacy'
import type { ERNotation } from './types/diagram'
import { configToFlowState } from './utils/umlEditor'
import { parseEditorDiagram } from './utils/editorInput'
import { initialConfigs } from './data/initialConfigs'
import { parseDiagram, TAB_KEYS } from './utils/configSerialize'
import { chenProjection, configToERState, erToJson } from './utils/erEditor'
import i18n from './i18n'

const BundleModal = lazy(() => import('./components/panels/BundleModal'))
const ProjectPanel = lazy(() => import('./components/panels/ProjectPanel'))
const StructureDiagram = lazy(() => import('./components/diagrams/StructureDiagram'))
const ERDiagram = lazy(() => import('./components/diagrams/ERDiagram'))
const SequenceDiagram = lazy(() => import('./components/diagrams/SequenceDiagram'))
const ClassDiagram = lazy(() => import('./components/diagrams/ClassDiagram'))
const ActivityDiagram = lazy(() => import('./components/diagrams/ActivityDiagram'))
const DeploymentDiagram = lazy(() => import('./components/diagrams/DeploymentDiagram'))
const FlowchartDiagram = lazy(() => import('./components/diagrams/FlowchartDiagram'))
const ExportModal = lazy(() => import('./components/panels/ExportModal'))

const narrow = window.matchMedia('(max-width: 820px)')
function watchWidth(change: () => void) {
  narrow.addEventListener('change', change)
  return () => narrow.removeEventListener('change', change)
}

const menuItem = 'flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-blue-500 [&>svg]:shrink-0 [&>svg]:text-gray-500'

function downloadJson(text: string, filename: string) {
  downloadFile(filename, new Blob([text], { type: 'application/json' }))
}

// ====== App ======

function diagramNames() {
  return Object.fromEntries(TAB_KEYS.map(key => [key, i18n.t('app.' + key)])) as Labels
}
let opening: Promise<Repository> | undefined

function App() {
  const { t } = useTranslation()
  const [session] = useState(() => loadSession(initialConfigs))
  const [repository, setRepository] = useState<Repository>()
  useEffect(() => {
    const seed = migrateWorkspace(session.configs, t('workspace.defaultName'), diagramNames(), safeGetItem('diagram-er-notation'))
    opening ??= openWorkspace(seed).catch(() => ({
      library: seed, readOnly: true,
      write: async () => { throw Error('Storage unavailable') },
    }))
    void opening.then(setRepository)
  }, [session, t])
  if (!repository) return <div role="status" className="canvas-loading" aria-label={t('toolbar.loading')} />
  return <Workbench repository={repository} session={session} />
}

function Workbench({ repository, session }: { repository: Repository; session: ReturnType<typeof loadSession> }) {
  const { t } = useTranslation()
  const mobile = useSyncExternalStore(watchWidth, () => narrow.matches)
  const [mobileEditor, setMobileEditor] = useState(false)
  const [desktopEditor, setDesktopEditor] = useState(true)
  const [focused, setFocused] = useState(false)
  const editorOpen = !focused && (mobile ? mobileEditor : desktopEditor)
  const setEditor = mobile ? setMobileEditor : setDesktopEditor
  const { page, base, active, navigate, guide, showGuide, closeGuide } = useDiagramPage()
  const [flowSteps, setFlowSteps] = useState<Record<string, string | null>>({})
  const [showShortcuts, setShowShortcuts] = useState(false)
  const toggleLang = () => { const next = i18n.language === 'zh' ? 'en' : 'zh'; i18n.changeLanguage(next); safeSetItem('lang', next) }

  const en = i18n.language.startsWith('en')
  const { unreadableBackup, unreadableDatabase } = repository
  const workspace = useWorkspace(repository, active, diagramNames())
  const { configs, current, drafts, canUndo, canRedo, save: { issue: saveIssue, conflictKey } } = workspace
  const draft = drafts.get(current.id)
  const confirmLoss = () => window.confirm(t('workspace.loseDraft'))
  const undo = () => workspace.step('past', confirmLoss)
  const redo = () => workspace.step('future', confirmLoss)
  useHistoryKeys(undo, redo)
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

  const handleApply = (json: string, options?: { keepEditorOpen: boolean }) => {
    try {
      if (draft && draft.base !== current.contentId && !confirmStale(en)) return false
      workspace.applyPatch({ [active]: parseEditorDiagram(active, json) })
      if (active !== 'flowchart' && !options?.keepEditorOpen) setMobileEditor(false)
      return true
    } catch {
      alert(t('import.jsonError'))
      return false
    }
  }

  const erState = useMemo(() => configToERState(configs.er), [configs.er])
  const flowState = useMemo(() => configToFlowState(configs.flowchart), [configs.flowchart])
  const flowId = workspace.open.flowchart.id
  const selectedFlowStep = flowSteps[flowId]
  const setSelectedFlowStep = (id: string | null) => setFlowSteps(previous => ({ ...previous, [flowId]: id }))
  const flowSelection = flowState.nodes.some((node) => node.id === selectedFlowStep) ? selectedFlowStep : flowState.nodes.find((node) => node.nodeType === 'process')?.id || flowState.nodes[0]?.id || null

  // ====== Modal state ======
  const [panel, setPanel] = useState<'projects' | 'templates' | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const erNotation = workspace.open.er.notation ?? 'chen'
  const [mergeMn, setMergeMn] = useState(() => safeGetItem('diagram-er-merge-mn') !== 'false')
  const [localModel, setLocalModel] = useState(() => safeGetItem('diagram-er-local-model') !== 'false')
  const chenConfig = useMemo(() => {
    const projected = mergeMn && erNotation === 'chen' ? chenProjection(erState) : erState
    return projected === erState ? configs.er : parseDiagram(erToJson(projected))
  }, [configs.er, erState, mergeMn, erNotation])
  const elkEr = useErElkLayout(chenConfig, active === 'er' && erNotation === 'chen', localModel)
  const changeErNotation = (n: ERNotation) => {
    workspace.setNotation(n)
    if (workspace.open.er.id === 'default-er') safeSetItem('diagram-er-notation', n)
  }
  const [showGrid, setShowGrid] = useState(true)
  const files = useDocumentFiles(workspace, navigate, localModel)

  const downloadConflict = (key: string) => {
    const json = safeGetItem(key)
    if (json) downloadJson(json, key + '.json')
    else alert(t('import.readError'))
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
      {unreadableBackup && <div role="alert" className="bg-amber-50 p-2 text-sm text-amber-900">
        {t('workspace.unreadableBackup')}
        <button className="ml-2 underline" onClick={() => downloadJson(unreadableBackup, 'workspace-backup-original.json')}>
          {t('import.downloadOriginal')}
        </button>
      </div>}
      {unreadableDatabase && <div role="alert" className="bg-amber-50 p-2 text-sm text-amber-900">
        {t('workspace.unreadableDatabase')}
        <button className="ml-2 underline" onClick={() => downloadJson(unreadableDatabase, 'workspace-database-original.json')}>
          {t('import.downloadOriginal')}
        </button>
      </div>}
      {repository.readOnly && <div role="alert" className="bg-red-50 p-2 text-sm text-red-800">{t('import.saveFailed')}</div>}
      {!!repository.recovered?.length && <div role="status" className="bg-amber-50 p-2 text-sm text-amber-900">
        {en ? 'Recovered backup projects without overwriting existing drawings. ' : '已从备用存储恢复项目，原图纸均保留。'}
        <button className="underline" onClick={() => setPanel('projects')}>{repository.recovered.join('、')}</button>
      </div>}
      {repository.degraded && <div role="status" className="bg-amber-50 p-2 text-sm text-amber-900">{t('workspace.degraded')}</div>}
      {drafts.hasFailures && <div role="alert" className="bg-amber-50 p-2 text-sm text-amber-900">{t('workspace.draftFailed')}</div>}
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
        <button className="project-picker" title={workspace.project.name + ' / ' + current.name}
          aria-label={en ? 'Projects & drawings' : '项目与图纸'} aria-haspopup="dialog" onClick={() => setPanel('projects')}>
          <FolderOpen size={17}/><span><small>{workspace.project.name}</small><b>{current.name}</b></span>
          {draft && <i aria-label={t('workspace.unsaved')} />}<ChevronDown size={14}/>
        </button>
        <div className="history-actions">
          <button className="toolbar-icon" onClick={undo} disabled={!canUndo}
            title={t('toolbar.undo') + ' (Ctrl+Z)'} aria-label={t('toolbar.undo')}><Undo2 size={18} /></button>
          <button className="toolbar-icon" onClick={redo} disabled={!canRedo}
            title={t('toolbar.redo') + ' (Ctrl+Y)'} aria-label={t('toolbar.redo')}><Redo2 size={18} /></button>
        </div>
        <div className="app-actions">
          <button className="toolbar-action contact-action templates-action" aria-label={en ? 'Templates' : '模板中心'}
            aria-haspopup="dialog" title={en ? 'Templates' : '模板中心'} onClick={() => setPanel('templates')}>
            <LayoutTemplate size={16}/><span>{en ? 'Templates' : '模板'}</span>
          </button>
          <button type="button" className="toolbar-action contact-action" title={t('toolbar.guide')}
            aria-label={t('toolbar.guide')} aria-haspopup="dialog" onClick={() => showGuide(page)}>
            <BookOpen size={17} aria-hidden /><span>{t('toolbar.guide')}</span>
          </button>
          <PromoPopup />
          <span className="divider" />
          <button onClick={files.pickFile} className="toolbar-action import-action" title={t('toolbar.import')} aria-label={t('toolbar.import')}>
            <Upload size={16} aria-hidden /><span>{t('toolbar.import')}</span>
          </button>
          <button onClick={() => files.requestExport('image')} disabled={active === 'er' && erNotation === 'chen' && elkEr.pending}
            className="toolbar-action export-action" title={t('toolbar.exportImage')} aria-label={t('toolbar.exportImage')}>
            <Download size={16} aria-hidden /><span>{t('toolbar.exportImage')}</span>
          </button>
          <details className="relative"
            onToggle={event => { if (event.currentTarget.open) setConflictKeys(listDiagramConflicts()) }}
            onKeyDown={(event) => { if (event.key === 'Escape') event.currentTarget.removeAttribute('open') }}
            onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) event.currentTarget.removeAttribute('open') }}>
            <summary className="toolbar-icon" aria-label={t('toolbar.more')} title={t('toolbar.more')}><Ellipsis size={20} /></summary>
            <div className="absolute right-0 top-full z-50 mt-2 w-60 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-78px)] overflow-auto rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg"
              onMouseDown={event => {
                // Safari can blur the summary before a menu button receives its click.
                if ((event.target as Element).closest('button')) event.preventDefault()
              }}
              onClick={(event) => { if ((event.target as Element).closest('button')) event.currentTarget.closest('details')?.removeAttribute('open') }}>
              <button className={menuItem} onClick={() => setPanel('projects')}><FolderOpen size={16}/>{en ? 'Projects & drawings' : '项目与图纸'}</button>
              <button className={menuItem} onClick={() => setPanel('templates')}><LayoutTemplate size={16}/>{en ? 'Templates' : '模板中心'}</button>
              <button className={menuItem} onClick={() => files.requestExport('zip')}><Archive size={16}/>{en ? 'Batch export' : '批量导出'}</button>
              {files.hasBackup && <button onClick={files.restore} className={menuItem}><RotateCcw size={16} /><span>{t('import.restore')}</span></button>}
              {!!conflictKeys.length && <div className="max-h-40 overflow-y-auto">
                {conflictKeys.map(key => (
                  <button key={key} onClick={() => downloadConflict(key)} className={menuItem}>
                    <Download size={16} /><span>{t('import.downloadConflict')} · {key.slice(-6)}</span>
                  </button>
                ))}
              </div>}
              <button onClick={() => files.requestExport('data')} className={menuItem}><Download size={16} /><span>{t('toolbar.exportData')}</span></button>
              <div className="my-1 border-t border-gray-100" />
              <button onClick={() => setShowSettings(true)} className={menuItem}><Settings2 size={16} /><span>{t('toolbar.settings')}</span></button>
              <div className="my-1 border-t border-gray-100" />
              <button onClick={() => setShowGrid(!showGrid)} aria-pressed={showGrid} className={menuItem}><Grid2X2 size={16} /><span className="flex-1">{t('toolbar.canvasGrid')}</span>{showGrid && <Check size={15} />}</button>
              <button onClick={toggleLang} className={menuItem}><Languages size={16} /><span className="flex-1">{t('toolbar.language')}</span><span className="text-xs text-gray-400">{t('toolbar.lang')}</span></button>
              <button onClick={() => setShowShortcuts(true)} className={menuItem}><Keyboard size={16} /><span>{t('toolbar.shortcuts')}</span></button>
              <a href={base + 'license/'} target="_blank" rel="noopener noreferrer" className={menuItem}><Scale size={16} /><span>{t('footer.license')}</span></a>
              <div className="my-1 border-t border-gray-100" />
              <button onClick={files.reset} className={`${menuItem} text-red-600 hover:bg-red-50 [&>svg]:text-red-500`}><RotateCcw size={16} /><span>{t('toolbar.resetAll')}</span></button>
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
            <DocumentEditor key={current.id + '-' + (active === 'er' || active === 'flowchart' ? workspace.epoch : current.contentId + '-' + workspace.epoch)}
              scope={workspace.scope} config={current.config} onApply={handleApply}
              selectedFlowStep={flowSelection} onSelectFlowStep={setSelectedFlowStep}
              attributeMode={erNotation === 'attribute'} localModel={localModel} mergeMn={mergeMn}
              onLocalModelChange={enabled => {
                setLocalModel(enabled)
                safeSetItem('diagram-er-local-model', String(enabled))
              }}
              onMergeMnChange={enabled => {
                setMergeMn(enabled)
                safeSetItem('diagram-er-merge-mn', String(enabled))
              }} />
            {draft && <div className="draft-state" role="status">
              <span>{draft.base !== current.contentId ? t('workspace.staleDraft') :
                drafts.hasFailures ? t('workspace.unsaved') : t('workspace.pending')}</span>
              <button onClick={() => { if (confirmLoss()) workspace.discard(current) }}>{t('workspace.discard')}</button>
            </div>}
            <EditorFooter key={base + page} base={base} path={base + pagePath(page)} />
          </aside>
          <div className="workspace-canvas" data-grid={showGrid} inert={mobile && editorOpen}>
            <CanvasToolbar notation={active === 'er' ? erNotation : undefined} onNotation={changeErNotation}
              showEditor={editorOpen} onOpenEditor={() => setEditor(true)} mobile={mobile}
              grid={showGrid} onGrid={() => setShowGrid(!showGrid)} focused={focused} onFocus={() => setFocused(!focused)} />
            <div className="canvas-content" key={current.id}>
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
                    {elkEr.error && <div role="alert" className="p-2 text-xs text-amber-700">{t(elkEr.partial ? 'editor.erLayoutPartial' : 'editor.erLayoutFallback')}</div>}
                    <ERDiagram nodes={(erNotation === 'chen' ? elkEr.config : configs.er).nodes}
                      edges={(erNotation === 'chen' ? elkEr.config : configs.er).edges} notation={erNotation}
                      onNodesChange={nodes => workspace.commit(new Map([[current.id, { ...configs.er, nodes }]]), undefined, true)} />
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
      {panel && <Suspense fallback={null}>
        <ProjectPanel initialView={panel} workspace={workspace} onClose={() => setPanel(null)} onNavigate={navigate}
          onBundle={() => { setPanel(null); files.requestExport('zip') }} />
      </Suspense>}
      {files.dialogs}
      {files.exporting === 'zip' && <Suspense fallback={null}>
        <BundleModal workspace={workspace} mergeMn={mergeMn} useModel={localModel} onClose={files.closeExport} />
      </Suspense>}
      {files.exporting === 'image' && <Suspense fallback={null}>
        {active === 'er' && erNotation === 'chen' && elkEr.pending
          ? <ModalFrame icon={Download} title={t('editor.erLayoutPending')} onClose={files.closeExport}><div role="status">{t('toolbar.loading')}</div></ModalFrame>
          : <ExportModal active={active} config={active === 'er' && erNotation === 'chen' ? elkEr.config : configs[active]}
            erNotation={erNotation} onClose={files.closeExport} />}
      </Suspense>}
      {files.exporting === 'data' && <ExportDataModal configs={configs} onClose={files.closeExport}
        projectFile={() => projectJson(workspace.project, workspace.items, workspace.open)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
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
