import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { allTemplates, repairProject } from '../src/data/templates.ts'
import type { DiagramConfig, DiagramType, ERNotation } from '../src/types/diagram.ts'
import { TAB_KEYS, configsToJson, serializeDiagram } from '../src/utils/configSerialize.ts'
import { parseEditorDiagram } from '../src/utils/editorInput.ts'
import { compactChenLayout } from '../src/utils/erCompactLayout.ts'
import { configToERState, erToJson } from '../src/utils/erEditor.ts'
import { fieldsToText } from '../src/utils/erFields.ts'
import { buildSvg } from '../src/utils/exportDiagram.ts'
import { configToEntityState, configToTreeState, entityToJson, treeToJson } from '../src/utils/hierarchyEditor.ts'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { esc } from '../src/utils/svgCommon.ts'
import {
  activityToJson, classToJson, configToActivityState, configToClassState, configToDeploymentState,
  configToFlowState, configToSequenceState, deploymentToJson, flowchartToJson, sequenceToJson,
} from '../src/utils/umlEditor.ts'
import { configToUseCaseState, serializeUseCase } from '../src/utils/useCaseEditor.ts'
import { makeProject, openDrawings, parseProjectFile, projectJson, type Labels } from '../src/workspace/documents.ts'
import { ER_NOTATIONS, render } from './engine.ts'

// Exercise the same form converters as DocumentEditor, including editable ER field comments.
const apply: Record<DiagramType, (config: DiagramConfig) => string> = {
  usecase: c => serializeUseCase(configToUseCaseState(c)),
  structure: c => treeToJson(configToTreeState(c).roots),
  flowchart: c => flowchartToJson(configToFlowState(c)),
  entity: c => entityToJson(configToEntityState(c)),
  er: c => {
    const form = configToERState(c)
    for (const table of form.entities) table.fieldsText = fieldsToText(table.fields)
    return erToJson(form)
  },
  sequence: c => sequenceToJson(configToSequenceState(c)),
  class: c => classToJson(configToClassState(c)),
  activity: c => activityToJson(configToActivityState(c)),
  deployment: c => deploymentToJson(configToDeploymentState(c)),
}

function preview(type: DiagramType, config: DiagramConfig, notation: ERNotation) {
  const { nodes, edges } = type === 'er' && notation === 'chen' ? compactChenLayout(config) ?? config : config
  return buildSvg(type, nodes, edges, notation)
}

// Some forms make the default style explicit on their first save. Compare every other field verbatim.
function content(config: DiagramConfig) {
  const diagram = structuredClone(serializeDiagram(config))
  for (const n of diagram.nodes) {
    if (n.fontFamily === 'SimSun') delete n.fontFamily
    if (n.fontSize === 14) delete n.fontSize
    if (n.spacing === 26) delete n.spacing
    if (n.vertical === false) delete n.vertical
  }
  for (const edge of diagram.edges) {
    const data = edge.data as Record<string, unknown> | undefined
    if (data?.label === '') delete data.label
  }
  return diagram
}

function checkSemantics(type: DiagramType, { nodes, edges }: DiagramConfig) {
  for (const node of nodes.filter(n => n.type === 'decision')) {
    const choices = edges.filter(e => e.source === node.id)
    const guards = choices.map(e => type === 'activity' ? e.data?.guard : e.label)
    assert.ok(choices.length >= 2 && guards.every(Boolean), node.data.label)
    assert.equal(new Set(guards).size, choices.length)
  }
  if (type === 'sequence') {
    // All three examples are successful synchronous exchanges with matching replies.
    const calls: string[][] = []
    for (const { source, target, label, data } of edges) {
      assert.ok(label)
      if (data?.messageType === 'sync') calls.push([source, target])
      else {
        assert.equal(data?.messageType, 'return')
        assert.deepEqual(calls.pop(), [target, source])
      }
    }
    assert.deepEqual(calls, [])
  }
}

assert.equal(allTemplates.length, 15)
assert.equal(new Set(allTemplates.map(t => t.id)).size, allTemplates.length)
assert.deepEqual(new Set(allTemplates.map(t => t.diagramType)), new Set(TAB_KEYS))
const sample = JSON.parse(readFileSync(new URL('../src/data/repairProject.json', import.meta.url), 'utf8'))
assert.deepEqual(JSON.parse(configsToJson(repairProject)), sample)
const inputs = [
  ...allTemplates.map(t => ({ name: t.name, type: t.diagramType, config: t.config })),
  ...TAB_KEYS.map(type => ({ name: '报修-' + type, type, config: repairProject[type] })),
]
const labels = Object.fromEntries(TAB_KEYS.map(type => [type, type])) as Labels
const { projects, drawings } = makeProject('模板往返', labels, inputs)

for (const drawing of drawings) {
  const { name, type, config } = drawing
  const raw = serializeDiagram(config)
  const original = parseEditorDiagram(type, JSON.stringify(raw))
  // Use-case normalization groups nodes by actor. IDs, labels and edge order must still match.
  const parsed = serializeDiagram(original)
  assert.deepEqual(new Map(parsed.nodes.map(n => [n.id, n])), new Map(raw.nodes.map(n => [n.id, n])), name)
  assert.deepEqual(parsed.edges, raw.edges, name)
  checkSemantics(type, original)
  const firstSave = parseEditorDiagram(type, apply[type](original))
  assert.deepEqual(content(firstSave), content(original), name)

  const edited = structuredClone(original)
  const node = edited.nodes.find(n => n.type !== 'start' && n.type !== 'end')!
  node.data.label += '甲'
  if (type === 'er') {
    node.data.fields![0].comment += ' A17'
    edited.nodes.find(n => n.type === 'erDiamond')!.data.label += '乙'
  }
  if (type === 'sequence') edited.edges.find(e => e.data?.messageType === 'return')!.label = '返回结果 A17'
  if (type === 'activity') edited.edges.find(e => e.data?.guard)!.data!.guard = '条件 A17'
  if (type === 'deployment') edited.edges[0].label = 'HTTPS / 443'
  if (type === 'class') node.data.methods = [...node.data.methods as string[], '+ run(): void']
  const saved = parseEditorDiagram(type, apply[type](edited))
  assert.deepEqual(content(saved), content(edited), name)
  assert.deepEqual(parseEditorDiagram(type, apply[type](saved)), saved, name)
  const json = await render({ type, ...serializeDiagram(saved), format: 'json', layout: false })
  assert.deepEqual(JSON.parse(json.data.toString()), { [type]: serializeDiagram(saved) }, name)

  for (const notation of type === 'er' ? ER_NOTATIONS : ['chen'] as const) {
    const originalSvg = preview(type, original, notation)
    assert.equal(preview(type, firstSave, notation), originalSvg, name)
    const svg = (await render({ type, ...raw, notation, format: 'svg' })).data.toString()
    assert.equal(svg, originalSvg, name)
    assert.doesNotMatch(svg, /NaN|Infinity|undefined/, name)
    // Vertical structure labels are split across several text elements.
    const visible = svg.replace(/<[^>]*>/g, '')
    for (const n of original.nodes) {
      if (type === 'activity' && (n.type === 'start' || n.type === 'end')) continue
      const { label, attributes, methods, technology } = n.data
      const captions = [label, technology, ...[attributes, methods].flat()]
      for (const text of captions) if (text) assert.ok(visible.includes(esc(String(text))), name + ' / ' + text)
    }
    for (const e of original.edges) {
      for (const text of [e.label, e.data?.guard, e.data?.label, e.data?.sourceMultiplicity, e.data?.targetMultiplicity])
        if (text) assert.ok(visible.includes(esc(String(text))), name + ' / ' + text)
    }
    const editedSvg = preview(type, saved, notation)
    assert.ok(editedSvg.includes(esc(node.data.label)), name)
    const exported = await render({ type, ...serializeDiagram(saved), notation, format: 'svg' })
    assert.equal(exported.data.toString(), editedSvg, name)
  }
  drawing.config = saved
}

const restored = parseProjectFile(JSON.parse(projectJson(projects[0], drawings, openDrawings(drawings, []))))
assert.deepEqual(restored?.drawings.map(d => [d.type, d.name, d.config]), drawings.map(d => [d.type, d.name, d.config]))
console.log('PASS 15 templates and nine repair drawings, editor saves, project restore and API JSON/SVG')

const sql = readFileSync(new URL('../src/data/repair.sql', import.meta.url), 'utf8')
const local = sqlToERConfig(parseSql(sql))
assert.deepEqual(serializeDiagram(parseEditorDiagram('er', JSON.stringify(local))), sample.er)
const imported = await render({ sql, format: 'json', layout: false })
assert.deepEqual(JSON.parse(imported.data.toString()).er, sample.er)
const { entities, relationships } = configToERState(repairProject.er)
assert.equal(entities.length, 6)
assert.equal(relationships.length, 5)
const fields = entities.find(e => e.label === '报修单')!.fields!
assert.deepEqual(repairProject.entity.nodes.map(n => n.data.label), ['报修单', ...fields.map(f => f.comment)])
assert.deepEqual(repairProject.structure.nodes.slice(1).map(n => n.data.label), repairProject.usecase.nodes.map(n => n.data.label))
const review = repairProject.class.edges.find(e => e.source === 'c_review' && e.target === 'c_order')
assert.equal(review?.data?.sourceMultiplicity, '0..1')
assert.equal(review?.data?.targetMultiplicity, '1')
console.log('PASS repair SQL, ER fields, links, comments, use cases and class multiplicity')
