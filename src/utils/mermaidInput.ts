import type { FlowState } from './flowSteps'
import { parseMermaidActivity, type ActivityState } from './mermaidActivity'
import { parseMermaidClass, parseMermaidDeployment, parseMermaidSequence, type DeploymentState, type SequenceState } from './mermaidUml'
import { activityToJson, classToJson, deploymentToJson, flowchartToJson, sequenceToJson, type ClassState } from './umlEditor'
import { describeIssue, type MermaidIssue, type ReportIssue } from './mermaidSource'

export interface MermaidStates {
  sequence: SequenceState
  class: ClassState
  activity: ActivityState
  deployment: DeploymentState
  flowchart: FlowState
}
export type MermaidType = keyof MermaidStates
type MermaidParsers = {
  [T in MermaidType]: {
    read: (text: string, report: ReportIssue) => MermaidStates[T] | null
    serialize: (state: MermaidStates[T]) => string
  }
}

function parseFlowchart(text: string, report: ReportIssue): FlowState | null {
  const result = parseMermaidActivity(text, report)
  if (!result || result.nodes.some(node => node.nodeType === 'fork' || node.nodeType === 'join')) return null
  return {
    nodes: result.nodes.map(({ nodeType, ...node }) => ({
      ...node, nodeType: nodeType === 'start' || nodeType === 'end' || nodeType === 'decision' ? nodeType : 'process',
    })),
    edges: result.edges.map(({ guard, ...edge }) => ({ ...edge, label: guard })),
  }
}

/** The editor and the local API use the same importer and the same editor-to-file conversion. */
const parsers: MermaidParsers = {
  sequence: { read: parseMermaidSequence, serialize: sequenceToJson },
  class: { read: parseMermaidClass, serialize: classToJson },
  activity: { read: parseMermaidActivity, serialize: activityToJson },
  deployment: { read: parseMermaidDeployment, serialize: deploymentToJson },
  flowchart: { read: parseFlowchart, serialize: flowchartToJson },
}

export function isMermaidType(type: string): type is MermaidType {
  return Object.hasOwn(parsers, type)
}

export function parseMermaidInput<T extends MermaidType>(type: T, text: string, language = 'zh') {
  const issues: MermaidIssue[] = []
  const state = parsers[type].read(text, (line, code) => issues.push({ line, code }))
  if (!state) return null
  return { state, issues, warnings: issues.map(issue => describeIssue(issue, language)) }
}

export function mermaidToJson<T extends MermaidType>(type: T, state: MermaidStates[T]): string {
  return parsers[type].serialize(state)
}
