import { diagramGuides } from '../src/data/diagramGuides'
import type { DiagramConfig, DiagramType } from '../src/types/diagram'
import { TAB_KEYS } from '../src/utils/configSerialize'
import { parseEditorDiagram, parseQuickFormat } from '../src/utils/editorInput'
import { buildSvg } from '../src/utils/exportDiagram'
import { parseMermaidActivity } from '../src/utils/mermaidActivity'
import { parseMermaidClass, parseMermaidDeployment, parseMermaidSequence } from '../src/utils/mermaidUml'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser'
import { activityToJson, classToJson, deploymentToJson, flowchartToJson, sequenceToJson } from '../src/utils/umlEditor'

/** Render exactly the input shown in each guide, without accessing editor state. */
function parseExample(type: DiagramType, text: string): DiagramConfig | null {
  switch (type) {
    case 'usecase':
    case 'structure':
    case 'entity':
      return parseQuickFormat(text, type)
    case 'er': {
      const sql = parseSql(text)
      if (sql.errors.length || sql.warnings.length) throw new Error([...sql.errors, ...sql.warnings].join('\n'))
      return parseEditorDiagram(type, JSON.stringify(sqlToERConfig(sql, { mergeManyToMany: false })))
    }
    case 'sequence': {
      const sequence = parseMermaidSequence(text)
      return sequence && parseEditorDiagram(type, sequenceToJson(sequence))
    }
    case 'class': {
      const classes = parseMermaidClass(text)
      return classes && parseEditorDiagram(type, classToJson(classes))
    }
    case 'deployment': {
      const deployment = parseMermaidDeployment(text)
      return deployment && parseEditorDiagram(type, deploymentToJson(deployment))
    }
    case 'activity':
    case 'flowchart': {
      const activity = parseMermaidActivity(text)
      if (!activity) return null
      // The editor generates random IDs. Flow SVG embeds them in data-* attributes,
      // so use stable identifiers for these static examples across rebuilds.
      const ids = new Map(activity.nodes.map((n, i) => [n.id, `step-${i}`]))
      activity.nodes.forEach(n => { n.id = ids.get(n.id)! })
      activity.edges.forEach((edge, i) => {
        edge.id = `edge-${i}`
        edge.source = ids.get(edge.source)!
        edge.target = ids.get(edge.target)!
      })
      if (type === 'activity') return parseEditorDiagram(type, activityToJson(activity))
      if (activity.nodes.some(n => n.nodeType === 'fork' || n.nodeType === 'join')) return null
      return parseEditorDiagram(type, flowchartToJson({
        nodes: activity.nodes.map(({ id, label, nodeType }) => ({
          id, label, nodeType: nodeType === 'start' || nodeType === 'end' || nodeType === 'decision' ? nodeType : 'process',
        })),
        edges: activity.edges.map(({ id, source, target, guard }) => ({ id, source, target, label: guard })),
      }))
    }
  }
}

export function buildDiagramExamples(): Record<DiagramType, string> {
  const examples = {} as Record<DiagramType, string>
  for (const type of TAB_KEYS) {
    const config = parseExample(type, diagramGuides[type].example)
    if (!config?.nodes.length || !config.edges.length) throw new Error(`Invalid ${type} guide example`)
    const svg = buildSvg(type, config.nodes, config.edges)
    if (!svg.startsWith('<svg ') || !svg.includes('<text ') || /NaN|Infinity/.test(svg)) {
      throw new Error(`Invalid ${type} guide SVG`)
    }
    examples[type] = svg
  }
  return examples
}
