import type { DiagramConfig, DiagramType, ERNotation } from '../types/diagram'
import * as svg from './svgExport'
import * as drawio from './drawioExport'
import * as visio from './visioExport'

export function buildSvg(type: DiagramType, nodes: DiagramConfig['nodes'], edges: DiagramConfig['edges'], notation: ERNotation = 'chen') {
  if (type === 'er') return svg.erSvg(nodes, edges, { notation })
  return {
    usecase: svg.useCaseSvg,
    structure: svg.structureSvg,
    entity: svg.entitySvg,
    sequence: svg.sequenceSvg,
    class: svg.classSvg,
    activity: svg.activitySvg,
    deployment: svg.deploymentSvg,
    flowchart: svg.flowchartSvg,
  }[type](nodes, edges)
}

export function buildDrawio(type: DiagramType, nodes: DiagramConfig['nodes'], edges: DiagramConfig['edges'], notation: ERNotation = 'chen') {
  if (type === 'er') return drawio.erDrawio(nodes, edges, notation)
  return {
    usecase: drawio.useCaseDrawio,
    structure: drawio.structureDrawio,
    entity: drawio.entityDrawio,
    sequence: drawio.sequenceDrawio,
    class: drawio.classDrawio,
    activity: drawio.activityDrawio,
    deployment: drawio.deploymentDrawio,
    flowchart: drawio.flowchartDrawio,
  }[type](nodes, edges)
}

export function buildVisio(type: DiagramType, nodes: DiagramConfig['nodes'], edges: DiagramConfig['edges'], notation: ERNotation = 'chen') {
  if (type === 'er') return visio.erVisio(nodes, edges, notation)
  return {
    usecase: visio.useCaseVisio,
    structure: visio.structureVisio,
    entity: visio.entityVisio,
    sequence: visio.sequenceVisio,
    class: visio.classVisio,
    activity: visio.activityVisio,
    deployment: visio.deploymentVisio,
    flowchart: visio.flowchartVisio,
  }[type](nodes, edges)
}
