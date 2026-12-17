import { useEffect, useMemo } from 'react'
import { ReactFlow, MarkerType, useReactFlow, useStore } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import CanvasControls from './CanvasControls'
import { sidePad, TOOLBAR_PAD, ZOOM_MAX, ZOOM_MIN } from './canvasViewport'
import ActorNode from '../nodes/ActorNode'
import UseCaseEllipseNode from '../nodes/UseCaseEllipseNode'
import EntityNode from '../nodes/EntityNode'
import AttributeEllipseNode from '../nodes/AttributeEllipseNode'
import type { DiagramConfig } from '../../types/diagram'
import { groupLayout, type GroupType } from '../../utils/groupLayout'

const nodeTypes = { actor: ActorNode, usecase: UseCaseEllipseNode, rectangle: EntityNode, ellipse: AttributeEllipseNode }
interface Props {
  config: DiagramConfig
}

const fitOptions = (width: number) => ({
  padding: { x: `${sidePad(width)}px`, top: `${TOOLBAR_PAD}px`, bottom: `${TOOLBAR_PAD}px` },
} as const)

function GroupControls({ nodes }: Pick<DiagramConfig, 'nodes'>) {
  const { fitView, zoomTo } = useReactFlow()
  const width = useStore(state => state.width)
  const height = useStore(state => state.height)
  const zoom = useStore(state => state.transform[2])

  // React Flow 已监听容器尺寸。侧栏宽度、内容或窗口改变后重新适配。
  useEffect(() => {
    if (width && height) void fitView(fitOptions(width))
  }, [fitView, width, height, nodes])

  return <CanvasControls zoom={zoom} onZoom={zoomTo} onFit={() => fitView(fitOptions(width))} />
}

function GroupDiagram({ config, type }: Props & { type: GroupType }) {
  const width = useStore(state => state.width)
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
      fitView fitViewOptions={fitOptions(width)}
      minZoom={ZOOM_MIN} maxZoom={ZOOM_MAX} attributionPosition="bottom-left"
      nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}>
      <GroupControls nodes={graph.nodes} />
    </ReactFlow>
  )
}

export function UseCaseDiagram(props: Props) {
  return <GroupDiagram {...props} type="usecase" />
}

export function EntityAttributeDiagram(props: Props) {
  return <GroupDiagram {...props} type="entity" />
}
