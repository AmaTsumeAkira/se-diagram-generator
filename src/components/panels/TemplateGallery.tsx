import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Layers3 } from 'lucide-react'
import { allTemplates, repairProject } from '../../data/templates'
import repairSql from '../../data/repair.sql?raw'
import type { DiagramType } from '../../types/diagram'
import { TAB_KEYS, serializeDiagram } from '../../utils/configSerialize'
import { parseEditorDiagram } from '../../utils/editorInput'
import { buildSvg } from '../../utils/exportDiagram'
import { compactChenLayout } from '../../utils/erCompactLayout'
import type { Workspace } from '../../workspace/useWorkspace'

interface Props {
  workspace: Workspace
  open: (type: DiagramType) => void
  kind: DiagramType | ''
  search: string
}

export default function TemplateGallery({ workspace, open, search, kind }: Props) {
  const { t, i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const previews = useMemo(() => allTemplates.map(template => {
    const type = template.diagramType
    const config = parseEditorDiagram(type, JSON.stringify(serializeDiagram(template.config)))
    const layout = type === 'er' ? compactChenLayout(config) ?? config : config
    const svg = buildSvg(type, layout.nodes, layout.edges)
    return { ...template, type, config, src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) }
  }), [])
  const query = search.trim().toLocaleLowerCase()
  const shown = previews.filter(item => (!kind || item.type === kind) &&
    [item.name, item.description, item.category, item.type, t('app.' + item.type), ...item.tags]
      .join(' ').toLocaleLowerCase().includes(query))
  const example = en ? 'Apartment repairs' : '公寓报修管理系统'
  const exampleDescription = en ? 'Create an example project with nine drawings and sample SQL' : '新建示例项目，含九类图纸和建表 SQL'
  const showExample = !kind && ['公寓报修管理系统', 'Apartment repairs', exampleDescription, '9']
    .some(term => term.toLocaleLowerCase().includes(query))
  return <>
    {showExample &&
      <button className="shelf-example" onClick={() => {
        const project = workspace.addProject({ name: example, drawings: TAB_KEYS.map(type => ({
          type, name: t('app.' + type), config: repairProject[type],
        })) })
        const er = project.drawings.find(d => d.type === 'er')!
        workspace.drafts.setInput(er.id, 'er.sql', repairSql)
        open('usecase')
      }}>
        <Layers3 size={24}/><span className="shelf-name"><b>{example}</b>
          <small>{exampleDescription}</small></span>
        <ArrowRight size={19}/>
      </button>}
    {shown.length > 0 && <p className="shelf-count">{en ? 'Choose a template to create a new drawing' : '选择模板新建图纸，保留原图'} · {shown.length}</p>}
    <div className="shelf-gallery">
      {shown.map(item => <button className="shelf-template" key={item.id} title={item.description}
        onClick={() => {
          const created = workspace.addDrawing(item)
          if (item.id === 'er-repair') workspace.drafts.setInput(created.id, 'er.sql', repairSql)
          open(item.type)
        }}>
        <img alt="" src={item.src} loading="lazy" />
        <span><b>{item.name}</b><small>{t('app.' + item.type)}</small></span>
      </button>)}
    </div>
    {!showExample && !shown.length && <p className="shelf-empty">{en ? 'No matching templates.' : '没有匹配的模板。'}</p>}
  </>
}
