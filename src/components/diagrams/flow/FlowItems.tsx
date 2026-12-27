import { useContext, useMemo } from 'react'
import { BaseEdge, Handle, NodeResizer, Position, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import { boxMarkup, flowLine, nodeSize, type FlowBox, type FlowPath } from '../../../utils/flowSvg'
import { flowSides } from '../../../utils/flowShapes'
import { portPoint } from '../../../utils/flowRouting'
import { ResizeContext } from './resize'

export type BoardNode = Node<{ box: FlowBox }, 'symbol'>
export type BoardEdge = Edge<{ path: FlowPath }, 'line'>

const sides = { top: Position.Top, bottom: Position.Bottom, left: Position.Left, right: Position.Right }

export function FlowSymbolNode({ id, data: { box }, selected }: NodeProps<BoardNode>) {
  const resize = useContext(ResizeContext)!
  // Preserve the actual pointer target between mouse-down and double-click.
  const markup = useMemo(() => ({ __html: boxMarkup(box) }), [box])
  const minimum = selected ? nodeSize({ ...box.node, data: { ...box.node.data, nodeW: undefined, nodeH: undefined } }) : box
  return <>
    <svg className="flow-symbol" width={box.w} height={box.h} viewBox={[box.x, box.y, box.w, box.h].join(' ')}
      aria-hidden="true" dangerouslySetInnerHTML={markup} />
    <NodeResizer isVisible={selected} color="var(--accent)" minWidth={minimum.w} minHeight={minimum.h}
      maxWidth={4096} maxHeight={4096} keepAspectRatio={box.symbol === 'connector'}
      onResize={(_, params) => resize(id, params, false)}
      onResizeEnd={(_, params) => resize(id, params, true)} />
    {flowSides.map(side => {
      const [x, y] = portPoint(box, side)
      return <Handle key={side} id={side} type="source" position={sides[side]} className="flow-port"
        style={{ left: x - box.x, top: y - box.y, right: 'auto', bottom: 'auto', transform: 'translate(-50%,-50%)' }} />
    })}
  </>
}

export function FlowConnector({ id, data, selected, markerEnd }: EdgeProps<BoardEdge>) {
  if (!data) return null
  const { cls, edge, points, caption } = data.path
  return <>
    <BaseEdge id={id} className={cls} data-from={edge.source} data-to={edge.target}
      path={flowLine(points)} markerEnd={markerEnd} interactionWidth={16}
      style={{ stroke: selected ? 'var(--accent)' : '#111827', strokeWidth: selected ? 2 : 1.2 }} />
    {caption && <text className="flow-edge-label" x={caption.x} y={caption.y} textAnchor={caption.anchor}
      fontSize={10} fill={selected ? 'var(--accent)' : '#555'}>{caption.text}</text>}
  </>
}
