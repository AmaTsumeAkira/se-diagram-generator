import { useState } from 'react'
import { ChevronRight, Copy, FilePlus2, Folder, FolderOpen, FolderPlus, LayoutTemplate, PenLine, RotateCcw, Search, Trash2, Archive, Layers } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { TAB_KEYS } from '../../utils/configSerialize'
import type { DiagramType } from '../../types/diagram'
import type { Workspace } from '../../workspace/useWorkspace'
import { type Drawing, type Project } from '../../workspace/documents'
import { DiagramIcon } from '../DiagramNav'
import ModalFrame from './ModalFrame'
import TemplateGallery from './TemplateGallery'
import './projects.css'

type View = 'projects' | 'templates' | 'trash'
interface Props {
  workspace: Workspace
  initialView: View
  onClose: () => void
  onNavigate: (type: DiagramType) => void
  onBundle: () => void
}
type Edit = 'createProject' | 'createDrawing' | 'rename' | 'copy' | 'archive'
interface Dialog { action: Edit; target?: Project | Drawing; name: string; type: DiagramType }

export default function ProjectPanel({ workspace: w, initialView, onClose, onNavigate, onBundle }: Props) {
  const { t, i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const [view, setView] = useState<View>(initialView)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<DiagramType | ''>('')
  const [editing, setEditing] = useState<Dialog | null>(null)
  const live = w.library.projects.filter(p => !p.archived)
  const trash: Array<Drawing | Project> = [
    ...w.library.projects.filter(p => p.archived),
    ...w.library.drawings.filter(d => d.archived && live.some(p => p.id === d.projectId)),
  ]
  const recent = new Map(w.selection.recent.map((id, index) => [id, index]))
  const shown = w.items.filter(d => (!kind || d.type === kind) &&
    [d.name, t('app.' + d.type)].join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    .sort((a, b) => (recent.get(a.id) ?? Infinity) - (recent.get(b.id) ?? Infinity) || TAB_KEYS.indexOf(a.type) - TAB_KEYS.indexOf(b.type))
  const tabs = { projects: en ? 'Drawings' : '我的图纸', templates: en ? 'Templates' : '模板中心', trash: en ? 'Trash' : '回收站' }
  const editLabels = {
    createProject: en ? 'New project' : '新建项目', createDrawing: en ? 'New drawing' : '新建图纸',
    rename: en ? 'Rename' : '重命名', copy: en ? 'Duplicate' : '复制', archive: en ? 'Move to trash' : '移到回收站',
  }

  function edit(action: Edit, target?: Project | Drawing) {
    const type = kind || w.current.type
    const name = target ? target.name + (action === 'copy' ? en ? ' copy' : ' 副本' : '')
      : action === 'createDrawing' ? t('app.' + type) : ''
    setEditing({ action, target, type, name })
  }
  function submit() {
    if (!editing) return
    const { action, target, type } = editing
    const name = editing.name.trim()
    if (!name) return
    if (action === 'createProject') {
      w.addProject({ name, drawings: [] })
      setKind('')
      setSearch('')
    } else if (action === 'createDrawing') {
      w.addDrawing({ type, name, config: { nodes: [], edges: [] } })
      onNavigate(type)
      onClose()
    } else if (target) {
      if (action === 'archive') w.archive(target)
      if (action === 'rename') w.rename(target, name)
      if (action === 'copy') {
        if ('projectId' in target) {
          w.addDrawing({ ...target, name })
          onNavigate(target.type)
          onClose()
        } else w.addProject({ name, drawings: w.items.map(d => ({ ...d, selected: d === w.open[d.type] })) })
      }
    }
    setEditing(null)
  }
  const actions = (item: Project | Drawing) => (
    <div className="shelf-actions">
      {(['rename', 'copy', 'archive'] as const).map(action => {
        const Icon = {rename: PenLine, copy: Copy, archive: Trash2}[action]
        const disabled = action === 'archive' && !('projectId' in item) && live.length === 1
        return <button key={action} disabled={disabled} className="dm-icon-button" aria-label={editLabels[action] + ' ' + item.name}
          title={disabled ? (en ? 'Keep at least one project' : '至少保留一个项目') : editLabels[action]}
          onClick={() => edit(action, item)}><Icon size={15} /></button>
      })}
    </div>
  )
  const currentProject = <div className="shelf-project">
    <label htmlFor="project-choice" className="shelf-label"><FolderOpen size={16}/>{en ? 'Project' : '项目'}</label>
    <select id="project-choice" className="dm-input" value={w.project.id}
      onChange={event => { w.selectProject(event.target.value); setSearch(''); setKind('') }}>
      {live.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    {actions(w.project)}
    <button className="dm-button" onClick={() => edit('createProject')}><FolderPlus size={16}/>{editLabels.createProject}</button>
  </div>

  return <ModalFrame title={en ? 'Projects & drawings' : '项目与图纸'} icon={FolderOpen} width={885}
    onClose={onClose} className="project-dialog" bodyClassName="shelf-body"
    footer={<>
      <span className="dm-caption mr-auto">{en ? 'Stored in this browser. Export a backup before clearing site data.' : '仅保存在本机浏览器。清理站点数据前请先备份。'}</span>
      <button className="dm-button" onClick={onBundle}><Archive size={16}/>{en ? 'Batch export' : '批量导出'}</button>
      <button className="dm-button dm-primary" onClick={onClose}>{en ? 'Back to canvas' : '返回画布'}</button>
    </>}>
    <div className="shelf-tabs">
      {(['projects', 'templates', 'trash'] as const).map(key => {
        const Icon = {projects: Layers, templates: LayoutTemplate, trash: Trash2}[key]
        return <button key={key} aria-pressed={view === key} onClick={() => { setView(key); setSearch(''); setKind('') }}>
          <Icon size={15}/>{tabs[key]}{key === 'trash' && trash.length > 0 && ' (' + trash.length + ')'}
        </button>
      })}
    </div>
    {view !== 'trash' && currentProject}
    {view !== 'trash' && <div className="shelf-tools">
      <div className="shelf-search">
        <Search size={16}/><input className="dm-input" type="search" aria-label={en ? 'Search' : '搜索'}
          value={search} onChange={e => setSearch(e.target.value)}
          placeholder={view === 'templates' ? en ? 'Find templates' : '搜索模板或业务场景' : en ? 'Find drawings' : '搜索图纸名称或类型'} />
      </div>
      <select className="dm-input" aria-label={en ? 'Diagram type filter' : '筛选图种'} value={kind}
        onChange={e => setKind(e.target.value as DiagramType | '')}>
        <option value="">{en ? 'All types' : '全部图种'}</option>
        {TAB_KEYS.map(type => <option key={type} value={type}>{t('app.' + type)}</option>)}
      </select>
      {view === 'projects' && <button className="dm-button dm-primary" onClick={() => edit('createDrawing')}>
        <FilePlus2 size={15}/>{editLabels.createDrawing}
      </button>}
    </div>}
    {view === 'projects' && <>
      <div className="shelf-count">{en ? 'Recently opened' : '最近打开优先'} · {shown.length} {en ? 'drawings' : '张图纸'}</div>
      {shown.map(d => <div className="shelf-item" key={d.id} data-current={w.current.id === d.id}>
        <button className="shelf-open" onClick={() => { w.focus(d); onNavigate(d.type); onClose() }}>
          <span className="shelf-item-type" title={t('app.' + d.type)}><DiagramIcon type={d.type} /></span>
          <span className="shelf-name">
            <b>{d.name}</b>
            <small>{d.name !== t('app.' + d.type) && t('app.' + d.type) + ' · '}{d.config.nodes.length} {en ? 'nodes' : '个节点'} · {d.config.edges.length} {en ? 'links' : '条连线'}</small>
          </span>
          {w.drafts.get(d.id) && <span className="shelf-status">{en ? 'Draft' : '草稿'}</span>}
          {w.current.id === d.id && <span className="shelf-active">{en ? 'Current' : '当前'}</span>}
          <ChevronRight size={14}/>
        </button>
        {actions(d)}
      </div>)}
      {!shown.length && <p className="shelf-empty">{en ? 'No matching drawings.' : '没有匹配的图纸。'}</p>}
    </>}
    {view === 'templates' && <TemplateGallery search={search} kind={kind} workspace={w}
      open={type => { onNavigate(type); onClose() }} />}
    {view === 'trash' && <>
      {!trash.length && <p className="shelf-empty">{en ? 'Trash is empty.' : '回收站为空。'}</p>}
      {trash.map(item => <div key={item.id} className="shelf-item">
        <Folder size={16}/>
        <span className="shelf-name"><b>{item.name}</b><small>{'projectId' in item
          ? w.library.projects.find(p => p.id === item.projectId)?.name + ' · ' + t('app.' + item.type)
          : en ? 'Project' : '项目'}</small></span>
        <button className="dm-button" onClick={() => { w.archive(item); setView('projects')
          if ('projectId' in item) w.focus(item)
          else w.selectProject(item.id)
        }}><RotateCcw size={15}/>{en ? 'Restore' : '恢复'}</button>
      </div>)}
    </>}
    {editing && <ModalFrame icon={editing.action === 'archive' ? Trash2 : PenLine} title={editLabels[editing.action]}
      width={430} onClose={() => setEditing(null)} footer={<>
        <button className="dm-button" onClick={() => setEditing(null)}>{t('import.cancel')}</button>
        <button className="dm-button dm-primary" disabled={!editing.name.trim()} onClick={submit}>{t('import.confirm')}</button>
      </>}>
      {editing.action === 'archive' ? <p>{en ? 'Move to trash? You can restore it later.' : '移到回收站后仍可恢复。'} <b>{editing.name}</b></p>
        : <form className="space-y-3" onSubmit={e => { e.preventDefault(); submit() }}>
          {editing.action === 'createDrawing' && <label className="dm-label">{en ? 'Diagram type' : '图种'}
            <select className="dm-input mt-1" value={editing.type}
              onChange={e => {
                const type = e.target.value as DiagramType
                setEditing({ ...editing, type, name: editing.name === t('app.' + editing.type) ? t('app.' + type) : editing.name })
              }}>
              {TAB_KEYS.map(type => <option key={type} value={type}>{t('app.' + type)}</option>)}
            </select>
          </label>}
          <label className="dm-label">{en ? 'Name' : '名称'}
            <input className="dm-input mt-1" value={editing.name} maxLength={120}
              onChange={e => setEditing({ ...editing, name: e.target.value })} onFocus={e => e.target.select()}/>
          </label>
          {editing.action === 'copy' && <p className="dm-caption">{en ? 'Copies applied content only. Drafts stay with the original.' : '复制已应用的内容，草稿留在原图纸。'}</p>}
        </form>}
    </ModalFrame>}
  </ModalFrame>
}
