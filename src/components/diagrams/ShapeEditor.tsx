import { useState } from 'react'
import { PencilLine } from 'lucide-react'
import ModalFrame from '../panels/ModalFrame'
import type { DiagramConfig, DiagramNodeData, DiagramType } from '../../types/diagram'
import { relConfig } from '../../utils/canvasActions'
import { configToERState } from '../../utils/erEditor'
import { fieldsToText, parseFieldsText } from '../../utils/erFields'

interface Props {
  config: DiagramConfig
  rendered?: DiagramConfig
  type: DiagramType
  id: string
  en: boolean
  close: () => void
  save: (config: DiagramConfig) => void
}

const kinds = {
  association: '关联',
  inheritance: '继承',
  implementation: '实现',
  dependency: '依赖',
  aggregation: '聚合',
  composition: '组合',
}
const messages = { sync: '同步', async: '异步', return: '返回' }
const lines = (value: string) =>
  value
    .split('\n')
    .map(s => s.trim())
    .filter(Boolean)

export default function ShapeEditor({ config, rendered, type, id, en, close, save }: Props) {
  const node = config.nodes.find(n => n.id === id)
  const edge = config.edges.find(e => e.id === id)
  const state = node?.type === 'erDiamond' ? configToERState(config) : undefined
  const rel = state?.relationships.find(r => r.diamondId === id)
  const asSeen = rel && rendered && configToERState(rendered).relationships.find(r => r.diamondId === id)
  const junction =
    asSeen && rel && (rel.source !== asSeen.source || rel.target !== asSeen.target) ? rel.target : undefined
  const [label, setLabel] = useState(
    String(asSeen?.label ?? node?.data.label ?? edge?.data?.guard ?? edge?.data?.label ?? edge?.label ?? '')
  )
  const [attrs, setAttrs] = useState(((node?.data.attributes as string[]) ?? []).join('\n'))
  const [methods, setMethods] = useState(((node?.data.methods as string[]) ?? []).join('\n'))
  const [fields, setFields] = useState(fieldsToText(node?.data.fields))
  const [tech, setTech] = useState(String(node?.data.technology ?? ''))
  const [kind, setKind] = useState(
    String(edge?.data?.messageType || edge?.data?.relationType || (type === 'sequence' ? 'sync' : 'association'))
  )
  const [from, setFrom] = useState(String(rel?.sourceCard ?? edge?.data?.sourceMultiplicity ?? ''))
  const [to, setTo] = useState(String(rel?.targetCard ?? edge?.data?.targetMultiplicity ?? ''))
  if (!edge && !node) return null
  const relation = !!(edge || rel)
  const editableLabel = !!node && type !== 'activity'
  const submit = () => {
    if (editableLabel && !label.trim()) return
    if (state && rel) {
      if (asSeen && junction) {
        const table = state.entities.find(e => e.id === junction)
        if (table) table.junctionRelation = { source: asSeen.source, target: asSeen.target, label }
      } else Object.assign(rel, { label, sourceCard: from.trim(), targetCard: to.trim() })
      save(relConfig(state))
    } else if (node) {
      const data: DiagramNodeData = { ...node.data, label }
      if (type === 'class') Object.assign(data, { attributes: lines(attrs), methods: lines(methods) })
      if (type === 'deployment') data.technology = tech
      if (type === 'er' && fields !== fieldsToText(node.data.fields)) {
        const prior = new Map(node.data.fields?.map(f => [f.name, f]))
        data.fields = parseFieldsText(fields).map(f => ({
          ...f,
          attributeOffset: prior.get(f.name)?.attributeOffset,
        }))
        data.junction = undefined
        data.junctionRelation = undefined
      }
      save({ ...config, nodes: config.nodes.map(n => (n.id === id ? { ...n, data } : n)) })
    } else if (edge) {
      const data = { ...edge.data, label }
      if (type === 'class')
        Object.assign(data, { relationType: kind, sourceMultiplicity: from, targetMultiplicity: to })
      if (type === 'sequence') Object.assign(data, { messageType: kind })
      if (type === 'activity') Object.assign(data, { guard: label })
      save({ ...config, edges: config.edges.map(e => (e.id === id ? { ...e, label, data } : e)) })
    }
  }
  return (
    <ModalFrame
      icon={PencilLine}
      title={relation ? (en ? 'Edit connection' : '编辑连线') : en ? 'Edit shape' : '编辑图形'}
      onClose={close}
      width={438}
      footer={
        <>
          <button className="studio-btn" onClick={close}>
            {en ? 'Cancel' : '取消'}
          </button>
          <button
            className="studio-btn primary"
            type="submit"
            form="shape-properties"
            disabled={editableLabel && !label.trim()}
          >
            {en ? 'Apply' : '应用'}
          </button>
        </>
      }
    >
      <form
        className="studio-form"
        id="shape-properties"
        onSubmit={e => {
          e.preventDefault()
          submit()
        }}
      >
        <label>
          {en ? 'Label' : relation ? '连线文字' : '名称'}
          <input
            autoFocus
            value={label}
            onFocus={e => e.target.select()}
            onChange={e => setLabel(e.target.value)}
          />
        </label>
        {node && type === 'class' && (
          <>
            <label>
              {en ? 'Attributes, one per line' : '属性，每行一条'}
              <textarea rows={4} value={attrs} onChange={e => setAttrs(e.target.value)} />
            </label>
            <label>
              {en ? 'Methods, one per line' : '方法，每行一条'}
              <textarea rows={4} value={methods} onChange={e => setMethods(e.target.value)} />
            </label>
          </>
        )}
        {node && type === 'deployment' && (
          <label>
            {en ? 'Technology' : '技术栈'}
            <input value={tech} onChange={e => setTech(e.target.value)} />
          </label>
        )}
        {node?.type === 'erEntity' && (
          <label>
            {en ? 'Fields, one per line' : '字段，每行一条'}
            <textarea rows={6} value={fields} onChange={e => setFields(e.target.value)} />
          </label>
        )}
        {edge && ['class', 'sequence'].includes(type) && (
          <label>
            {en ? 'Type' : '关系类型'}
            <select value={kind} onChange={e => setKind(e.target.value)}>
              {Object.entries(type === 'class' ? kinds : messages).map(([key, value]) => (
                <option value={key} key={key}>
                  {en ? key : value}
                </option>
              ))}
            </select>
          </label>
        )}
        {junction ? (
          <p>
            {en
              ? 'Edits the folded many-to-many label. Both foreign keys are preserved.'
              : '仅修改折叠后的多对多关系名称，保留原表及两条外键。'}
          </p>
        ) : (
          (rel || (edge && type === 'class')) && (
            <div className="pair">
              <label>
                {en ? 'Source cardinality' : '起点基数'}
                <input value={from} onChange={e => setFrom(e.target.value)} />
              </label>
              <label>
                {en ? 'Target cardinality' : '终点基数'}
                <input value={to} onChange={e => setTo(e.target.value)} />
              </label>
            </div>
          )
        )}
      </form>
    </ModalFrame>
  )
}
