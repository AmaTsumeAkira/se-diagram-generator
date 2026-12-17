import type { ConfigMap } from '../types/diagram'
import { normalizeUseCaseConfig, parseDiagram } from '../utils/configSerialize'
import { useCasePresets, structureNodes, structureEdges, userEntityPreset, erSystemJson, sequenceSystemJson, classSystemJson, activitySystemJson, deploymentSystemJson, flowchartSampleJson } from './mockData'

export const initialConfigs: ConfigMap = {
  // 默认给整个系统的完整用例图（全部角色 + 全部用例），而不是单个角色那一份
  usecase: normalizeUseCaseConfig(parseDiagram(useCasePresets.system.json)),
  structure: parseDiagram(JSON.stringify({
    nodes: structureNodes.map((n) => ({ id: n.id, type: n.type, label: n.data.label, vertical: n.data.vertical })),
    edges: structureEdges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
  })),
  entity: parseDiagram(JSON.stringify({
    nodes: [
      { id: userEntityPreset.entity.id, type: 'rectangle', label: userEntityPreset.entity.data.label },
      ...userEntityPreset.attributes.map((a) => ({ id: a.id, type: 'ellipse', label: a.data.label, rx: 45, ry: 18 })),
    ],
    edges: userEntityPreset.edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
  })),
  er: parseDiagram(erSystemJson),
  sequence: parseDiagram(sequenceSystemJson),
  class: parseDiagram(classSystemJson),
  activity: parseDiagram(activitySystemJson),
  deployment: parseDiagram(deploymentSystemJson),
  flowchart: parseDiagram(flowchartSampleJson),
}
