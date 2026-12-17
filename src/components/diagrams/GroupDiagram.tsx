import { useMemo } from 'react'
import { ReactFlow, Background, MarkerType } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import ActorNode from '../nodes/ActorNode'
import UseCaseEllipseNode from '../nodes/UseCaseEllipseNode'
import EntityNode from '../nodes/EntityNode'
import AttributeEllipseNode from '../nodes/AttributeEllipseNode'
import type { DiagramConfig } from '../../types/diagram'
import { groupLayout, type GroupType } from '../../utils/groupLayout'

const nodeTypes = { actor: ActorNode, usecase: UseCaseEllipseNode, rectangle: EntityNode, ellipse: AttributeEllipseNode }
interface Props {
  config: DiagramConfig
  showGrid?: boolean
}

function GroupDiagram({ config, showGrid = true, type }: Props & { type: GroupType }) {
  const graph = useMemo(() => {
    const { nodes, edges } = groupLayout(type, config)
    const useCase = type === 'usecase'
    return { nodes, edges: edges.map(edge => ({
      ...edge,
      type: 'straight',
      sourceHandle: useCase ? 'arm' : 'c',
      targetHandle: useCase ? 'l' : 'c',
      style: { stroke: '#000', strokeWidth: useCase ? 1 : 1.2 },
      markerEnd: useCase ? { type: MarkerType.ArrowClosed, color: '#000' } : undefined,
    })) }
  }, [config, type])
  return (
    <ReactFlow {...graph} nodeTypes={nodeTypes}
      fitView fitViewOptions={{ padding: 0.3 }}
      nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}>
      {showGrid && <Background color="#e5e5e5" gap={20} />}
    </ReactFlow>
  )
}

export function UseCaseDiagram(props: Props) {
  return <GroupDiagram {...props} type="usecase" />
}

export function EntityAttributeDiagram(props: Props) {
  return <GroupDiagram {...props} type="entity" />
}
