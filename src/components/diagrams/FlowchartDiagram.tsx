import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { arrangeBoxes, type Arrangement } from '../../utils/canvasGeometry'
import { StudioButton } from './StudioButton'
import { arrangementTools } from './arrangementTools'
import { MousePointer2, MoveUpRight, Shapes, Copy, ClipboardPaste, Trash2, PencilLine } from 'lucide-react'
import {
  ReactFlow, ReactFlowProvider, ConnectionMode, ConnectionLineType, MarkerType, useReactFlow, useStore,
  type Connection, type Edge, type ResizeParams, type XYPosition,
} from '@xyflow/react'
import type { DiagramConfig } from '../../types/diagram'
import { flowScene, positioned, type FlowScene } from '../../utils/flowSvg'
import { closestPort } from '../../utils/flowRouting'
import { flowSide, type FlowSide } from '../../utils/flowShapes'
import {
  alignFlow, arrangeFlow, changeSymbol, copyFlow, flowEdgeAt, flowNode, insertSymbol, linkFlow, pasteFlow, pinFlow, renameFlow,
  type FlowTools, type Link,
} from '../../utils/flowEditing'
import { FlowConnector, FlowSymbolNode, type BoardEdge, type BoardNode } from './flow/FlowItems'
import { ResizeContext } from './flow/resize'
import FlowOverlay, { type Target } from './flow/FlowOverlay'
import FlowShapePicker from './flow/FlowShapePicker'
import CanvasControls from './CanvasControls'
import { sidePad, TOOLBAR_PAD, ZOOM_MAX, ZOOM_MIN } from './canvasViewport'
import '@xyflow/react/dist/style.css'
import './flow/flowCanvas.css'

const nodeTypes = { symbol: FlowSymbolNode }
const edgeTypes = { line: FlowConnector }
type PendingLink = { source: string; sourceSide?: FlowSide; at: XYPosition }
type Props = { config: DiagramConfig; onChange: (config: DiagramConfig) => void; tools: RefObject<FlowTools | null> }

function dropTarget(event: MouseEvent | TouchEvent) {
  const pt = 'changedTouches' in event ? event.changedTouches[0] : event
  const element = document.elementFromPoint(pt.clientX, pt.clientY)
  return { id: element?.closest('.react-flow__node')?.getAttribute('data-id'),
    blank: element?.classList.contains('react-flow__pane'), point: { x: pt.clientX, y: pt.clientY } }
}

function useBoardView(scene: FlowScene, manual: boolean) {
  const { setViewport, viewportInitialized } = useReactFlow()
  const width = useStore(s => s.width)
  const height = useStore(s => s.height)
  const { x, y, width: w, height: h } = scene.bounds
  const fit = useCallback(() => {
    if (!width || !height || !viewportInitialized) return
    const zoom = Math.max(ZOOM_MIN, Math.min(1.6, (width - sidePad(width) * 2) / w, (height - 2 * TOOLBAR_PAD) / h))
    void setViewport({ x: width / 2 - (x + w / 2) * zoom, y: height / 2 - (y + h / 2) * zoom, zoom })
  }, [x, y, w, h, width, height, setViewport, viewportInitialized])
  const previous = useRef<{ size: string; scene: FlowScene } | null>(null)
  useEffect(() => {
    const size = [width, height, viewportInitialized].join()
    const last = previous.current
    if (!manual || !last || size !== last.size ||
        (last.scene.placed.size && ![...scene.placed.keys()].some(id => last.scene.placed.has(id)))) fit()
    previous.current = { size, scene }
  }, [manual, width, height, fit, viewportInitialized, scene])
  return fit
}

function Zoom({ fit }: { fit: () => void }) {
  const zoom = useStore(s => s.transform[2])
  const { zoomTo } = useReactFlow()
  return <CanvasControls zoom={zoom} onZoom={value => void zoomTo(value)} onFit={fit} />
}

function Guides({ x, y }: Partial<XYPosition>) {
  const [left, top, zoom] = useStore(s => s.transform)
  return <div className="flow-guides" aria-hidden>
    {x !== undefined && <i style={{ left: left + x * zoom, height: '100%', borderLeftWidth: 1 }}/>}
    {y !== undefined && <i style={{ top: top + y * zoom, width: '100%', borderTopWidth: 1 }}/>}
  </div>
}

function Board({ config, tools, onChange }: Props) {
  const { t } = useTranslation()
  const en = useTranslation().i18n.language.startsWith('en')
  const [menu,setMenu]=useState<XYPosition>()
  const root = useRef<HTMLDivElement>(null)
  const { screenToFlowPosition, getZoom, setCenter } = useReactFlow<BoardNode, BoardEdge>()
  const [selected, setSelected] = useState<string[]>([])
  const [edgeId, setEdgeId] = useState<string>()
  const [editing, setEditing] = useState<Target>()
  const [connect, setConnect] = useState(false)
  const [source, setSource] = useState<string>()
  const [pending, setPending] = useState<PendingLink>()
  const [preview, setPreview] = useState<DiagramConfig>()
  const [guides, setGuides] = useState<Partial<XYPosition>>()
  const [dropId, setDropId] = useState<string>()
  const [joining, setJoining] = useState(false)
  const [clipboard,setClipboard] = useState<DiagramConfig>()
  const canceled = useRef(false)
  const reconnecting = useRef(false)
  const pressedPane = useRef(false)
  const base = useMemo(() => flowScene(config.nodes, config.edges), [config])
  const pinned = useMemo(() => pinFlow(config, base), [config, base])
  const scene = useMemo(() => preview ? flowScene(preview.nodes, preview.edges) : base, [preview, base])
  const fit = useBoardView(base, config.nodes.some(positioned))
  const node = scene.placed.get(selected[0])
  const path = scene.paths.find(p => p.edge.id === edgeId)

  useEffect(()=>{
    const locate=(event:Event)=>{
      const id=(event as CustomEvent<string>).detail
      const box=base.placed.get(id)
      const line=base.paths.find(p=>p.edge.id===id)
      if (!box && !line) return
      const [x,y]=box?[box.cx,box.cy]:line!.points[0]
      setSelected(box?[id]:[])
      setEdgeId(box?undefined:id)
      setEditing(undefined)
      void setCenter(x,y,{zoom:1.5})
    }
    window.addEventListener('diagram-locate',locate)
    return ()=>window.removeEventListener('diagram-locate',locate)
  },[base,setCenter])
  function arrange(action:Arrangement) {
    const boxes=selected.flatMap(id=>{ const b=base.placed.get(id);return b?[{...b,id}]:[] })
    const positions=arrangeBoxes(boxes,action)
    update({...pinned,nodes:pinned.nodes.map(n=>{
      const p=positions.get(n.id), b=base.placed.get(n.id)
      return !p||!b?n:{...n,data:{...n.data,x:p.x+b.w/2,y:p.y+b.h/2}}
    })},selected)
  }
  function select(ids: string[] = [], edge?: string) {
    setMenu(undefined)
    setSelected(ids)
    setEdgeId(edge)
    setEditing(undefined)
    setPending(undefined)
  }
  function reset() {
    select()
    setSource(undefined)
    setConnect(false)
    setPreview(undefined)
    setGuides(undefined)
    setDropId(undefined)
  }
  function update(next: DiagramConfig, ids: string[] = [], edge?: string) {
    select(ids, edge)
    setSource(undefined)
    setConnect(false)
    setPreview(undefined)
    setGuides(undefined)
    setDropId(undefined)
    onChange(next)
    root.current?.focus({ preventScroll: true })
  }

  useImperativeHandle(tools, () => ({
    hover(screen) {
      const center = screen && screenToFlowPosition(screen)
      const route = center && flowEdgeAt(scene, center, 11 / getZoom())
      setDropId(route?.edge.id)
      setGuides(center && !route ? alignFlow(scene, center, 6 / getZoom()) : undefined)
    },
    insert(symbol, label, screen) {
      const rect = root.current!.getBoundingClientRect()
      if (screen && (screen.x < rect.left || screen.x > rect.right || screen.y < rect.top || screen.y > rect.bottom)) return
      const center = screenToFlowPosition(screen ?? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      const step = flowNode(symbol, label)
      const route = screen ? flowEdgeAt(scene, center, 11 / getZoom()) : undefined
      const aligned = screen ? { ...center, ...alignFlow(scene, center, 6 / getZoom()) } : center
      const next = insertSymbol(config, scene, step, aligned, t('flowSteps.yes'), route, !!screen)
      update(next, [step.id])
      const { x, y } = next.nodes.at(-1)!.data
      if (!screen && x !== undefined && y !== undefined &&
          (Math.abs(x - center.x) + 75 > rect.width / getZoom() / 2 || Math.abs(y - center.y) + 60 > rect.height / getZoom() / 2))
        void setCenter(x, y, { zoom: getZoom() })
    },
    arrange() {
      if (config.nodes.some(positioned) || config.edges.some(e => e.data?.sourceSide || e.data?.targetSide)) update(arrangeFlow(config))
      else { reset(); fit() }
    },
    clear() { if (config.nodes.length) update({ nodes: [], edges: [] }) },
  }))

  // Keep high-frequency pointer changes out of storage and history. A completed
  // drag/resize, including a multi-selection, commits a single diagram revision.
  const resize = useCallback((id: string, box: ResizeParams, done: boolean) => {
    if (canceled.current) { if (done) canceled.current = false; return }
    const next = { ...pinned, nodes: pinned.nodes.map(n => n.id !== id ? n : { ...n, data: { ...n.data,
      x: box.x + box.width / 2, y: box.y + box.height / 2, nodeW: box.width, nodeH: box.height } }) }
    if (!done) setPreview(next)
    else { setPreview(undefined); onChange(next) }
  }, [onChange, pinned])

  function drag(moved: BoardNode[], done: boolean) {
    if (canceled.current) { if (done) canceled.current = false; return }
    if (!moved.some(n => {
      const box = base.placed.get(n.id)
      return box && (Math.abs(n.position.x - box.x) > .01 || Math.abs(n.position.y - box.y) > .01)
    })) {
      setPreview(undefined)
      setGuides(undefined)
      return
    }
    const positions = new Map(moved.map(n => [n.id, n.position]))
    let changed = false
    let alignment: Partial<XYPosition> | undefined
    const next = { ...pinned, nodes: pinned.nodes.map(n => {
      const p = positions.get(n.id)
      if (!p) return n
      const box = base.placed.get(n.id)!
      const center = { x: p.x + box.w / 2, y: p.y + box.h / 2 }
      if (moved.length === 1) alignment = alignFlow(base, center, 6 / getZoom(), n.id)
      const target = { ...center, ...alignment }
      if (Math.abs(target.x - box.cx) > .01 || Math.abs(target.y - box.cy) > .01) changed = true
      return { ...n, data: { ...n.data, ...target } }
    }) }
    if (done && changed) update(next, moved.map(n => n.id))
    else {
      setGuides(done ? undefined : alignment)
      setPreview(done || !changed ? undefined : next)
    }
  }

  function link(input: Link, previous?: Edge) {
    const next = linkFlow(pinned, input, t('flowSteps.yes'), t('flowSteps.no'), previous)
    if (next) update(next, [], previous?.id ?? next.edges.at(-1)?.id)
    else reset()
  }
  function connectPorts(c: Connection, previous?: Edge) {
    if (!canceled.current) link({ source: c.source, target: c.target,
      sourceSide: flowSide(c.sourceHandle), targetSide: flowSide(c.targetHandle) }, previous)
  }
  function offerNext(link: PendingLink) {
    reset()
    setSource(link.source)
    setPending(link)
    root.current?.focus({ preventScroll: true })
  }

  function beginEdit(target?: Target) {
    const item = target ?? (path ? { kind: 'edge', id: path.edge.id } : node ? { kind: 'node', id: node.node.id } : undefined)
    if (!item) return
    setConnect(false)
    setSource(undefined)
    setEditing(item)
    setSelected(item.kind === 'node' ? [item.id] : [])
    setEdgeId(item.kind === 'edge' ? item.id : undefined)
  }
  function remove() {
    if (!node && !path) return
    const ids = new Set(selected)
    update({ nodes: pinned.nodes.filter(n => !ids.has(n.id)),
      edges: pinned.edges.filter(e => e.id !== edgeId && !ids.has(e.source) && !ids.has(e.target)) })
  }
  function paste(group: DiagramConfig) {
    if (!group.nodes.length) return
    const { next, ids, at } = pasteFlow(pinned, scene, group)
    update(next, ids)
    const rect = root.current!.getBoundingClientRect()
    const center = screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
    if (Math.abs(at.x - center.x) * getZoom() > rect.width / 2 - 64 ||
        Math.abs(at.y - center.y) * getZoom() > rect.height / 2 - 64) void setCenter(at.x, at.y, { zoom: getZoom() })
  }
  function duplicate() { paste(copyFlow(pinned, selected)) }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement || event.nativeEvent.isComposing) return
    const shortcut = event.ctrlKey || event.metaKey ? event.key.toLowerCase() : ''
    if (event.key === 'Escape') {
      canceled.current = !!preview || joining
      reset()
    } else if (event.target instanceof Element && event.target.closest('button')) return
    else if ((event.key === 'Backspace' || event.key === 'Delete') && (node || path)) remove()
    else if (shortcut === 'a') select([...scene.placed.keys()])
    else if (shortcut === 'c' && node) setClipboard(copyFlow(pinned, selected))
    else if (shortcut === 'v' && clipboard) paste(clipboard)
    else if (shortcut === 'd' && node) duplicate()
    else if (event.key === 'F2' || event.key === 'Enter') {
      const id = (event.target as Element).closest('.react-flow__node, .react-flow__edge')?.getAttribute('data-id')
      if (id) beginEdit({ kind: (event.target as Element).closest('.react-flow__node') ? 'node' : 'edge', id })
      else beginEdit()
    } else if (node && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      const step = event.shiftKey ? 10 : 1
      const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0
      const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0
      update({ ...pinned, nodes: pinned.nodes.map(n => selected.includes(n.id) ?
        { ...n, data: { ...n.data, x: n.data.x! + dx, y: n.data.y! + dy } } : n) }, selected)
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  const nodes: BoardNode[] = [...scene.placed.values()].map(box => ({
    id: box.node.id, type: 'symbol', ariaLabel: box.node.data.label || t('flowSteps.unnamed'),
    position: { x: box.x, y: box.y }, width: box.w, height: box.h, measured: { width: box.w, height: box.h }, data: { box },
    selected: selected.includes(box.node.id), className: box.node.id === source ? 'nokey flow-source' : 'nokey',
  }))
  const edges: BoardEdge[] = scene.paths.map(route => {
    const { edge, points } = route
    const active = edge.id === edgeId
    return { id: edge.id, source: edge.source, target: edge.target, type: 'line', data: { path: route },
      className: edge.id === dropId ? 'flow-drop-target' : undefined,
      sourceHandle: closestPort(scene.placed.get(edge.source)!, points[0]),
      targetHandle: closestPort(scene.placed.get(edge.target)!, points.at(-1)!),
      selected: active, reconnectable: active, ariaLabel: route.caption?.text ?? t('flowSteps.link'),
      markerEnd: { type: MarkerType.ArrowClosed, width: 13, height: 13, color: active ? 'var(--accent)' : '#111827' } }
  })
  return <div ref={root} className="flow-board" data-connecting={joining || connect} tabIndex={-1} onKeyDownCapture={keyDown}
    onPointerDownCapture={e => { if (!(e.target as Element).closest('.studio-menu')) setMenu(undefined); pressedPane.current = (e.target as Element).classList.contains('react-flow__pane') }}>
    <ResizeContext.Provider value={resize}>
    <ReactFlow<BoardNode, BoardEdge> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      minZoom={ZOOM_MIN} maxZoom={ZOOM_MAX} attributionPosition="bottom-left" zoomOnDoubleClick={false}
      deleteKeyCode={null} connectionMode={ConnectionMode.Loose} connectionLineType={ConnectionLineType.Step}
      connectionRadius={10} multiSelectionKeyCode={['Shift', 'Control', 'Meta']} nodesDraggable={!connect}
      nodeDragThreshold={0} connectOnClick={false}
      onPaneClick={e => {
        // Mouse-up on the pane after pulling a connector also produces a click.
        if (!pressedPane.current) return
        if (connect && source) offerNext({ source, at: screenToFlowPosition({ x: e.clientX, y: e.clientY }) })
        else { reset(); root.current?.focus({ preventScroll: true }) }
      }}
      onNodesChange={changes => {
        const picks = changes.filter(c => c.type === 'select')
        if (!picks.length || connect) return
        if (picks.some(c => c.selected)) setEdgeId(undefined)
        setSelected(previous => {
          const ids = new Set(previous)
          for (const c of picks) { if (c.selected) ids.add(c.id); else ids.delete(c.id) }
          return [...ids]
        })
      }}
      onNodeContextMenu={(e,n)=>{e.preventDefault();if (!selected.includes(n.id)) select([n.id]);setMenu({x:e.clientX,y:e.clientY})}}
      onEdgeContextMenu={(e,edge)=>{e.preventDefault();select([],edge.id);setMenu({x:e.clientX,y:e.clientY})}}
      onPaneContextMenu={e=>{e.preventDefault();reset();setMenu({x:e.clientX,y:e.clientY})}}
      onNodeClick={(_, n) => {
        if (!connect) return
        if (source && source !== n.id) link({ source, target: n.id })
        else { setSource(n.id); select([n.id]) }
      }}
      onEdgeClick={(_, e) => { if (!connect) select([], e.id) }}
      onNodeDoubleClick={(_, n) => beginEdit({ kind: 'node', id: n.id })}
      onEdgeDoubleClick={(_, e) => beginEdit({ kind: 'edge', id: e.id })}
      onNodeDragStart={() => { canceled.current = false; setPending(undefined); setSource(undefined) }}
      onNodeDrag={(_, n, group) => drag(group.length ? group : [n], false)}
      onNodeDragStop={(_, n, group) => drag(group.length ? group : [n], true)}
      onConnectStart={() => { canceled.current = false; setJoining(true) }}
      onConnect={c => connectPorts(c)}
      onConnectEnd={(event, result) => {
        setJoining(false)
        if (result.isValid || !result.fromNode || canceled.current || reconnecting.current) return
        const { id, blank, point } = dropTarget(event)
        const source = result.fromNode.id, sourceSide = flowSide(result.fromHandle?.id)
        if (id && id !== result.fromNode.id)
          link({ source, target: id, sourceSide })
        else if (blank) offerNext({ source, sourceSide, at: screenToFlowPosition(point) })
      }}
      onReconnectStart={() => { reconnecting.current = true }}
      onReconnect={(previous, c) => connectPorts(c, previous.data!.path.edge)}
      onReconnectEnd={(event, edge, fixed, result) => {
        reconnecting.current = false
        if (result.isValid || canceled.current) return
        const { id } = dropTarget(event)
        if (!id || id === edge[fixed]) return
        const original = edge.data!.path.edge
        if (fixed === 'source') link({ source: edge.source, target: id, sourceSide: flowSide(original.data?.sourceSide) }, original)
        else link({ source: id, target: edge.target, targetSide: flowSide(original.data?.targetSide) }, original)
      }}
    >
      <Zoom fit={fit}/>
    </ReactFlow>
    </ResizeContext.Provider>
    {selected.length>1 && !preview && !menu && <div className="tool-group flow-arrange">
      {arrangementTools(en,selected.length).map(({action,...tool})=><StudioButton key={tool.label} tool={{...tool,run:()=>arrange(action)}}/>)}
    </div>}
    {menu && <div className="studio-menu" style={{left:Math.min(menu.x,window.innerWidth-192),top:Math.max(8,Math.min(menu.y,window.innerHeight-310))}}>
      <StudioButton text tool={{label:en?'Edit':'编辑',Icon:PencilLine,disabled:!node&&!path,
        run:()=>{setMenu(undefined); beginEdit()}}}/>
      <StudioButton text tool={{label:en?'Copy selection':'复制选中项',Icon:Copy,disabled:!node,
        run:()=>{setMenu(undefined); setClipboard(copyFlow(pinned,selected))}}}/>
      <StudioButton text tool={{label:en?'Paste':'粘贴',Icon:ClipboardPaste,disabled:!clipboard,
        run:()=>{if(clipboard) paste(clipboard)}}}/>
      <StudioButton text tool={{label:en?'Delete selection':'删除选中项',Icon:Trash2,disabled:!node&&!path,run:remove}}/>
      {selected.length>1 && arrangementTools(en,selected.length).map(({action,...tool})=>
        <StudioButton key={tool.label} text tool={{...tool,run:()=>arrange(action)}}/>)}
    </div>}
    {guides && <Guides {...guides}/>}
    {pending && scene.placed.has(pending.source) && <FlowShapePicker at={pending.at} close={reset} onPick={(type, label) => {
      const step = flowNode(type, label)
      const at = { ...pending.at, ...alignFlow(scene, pending.at, 8 / getZoom()) }
      const next = insertSymbol(pinned, scene, step, at, t('flowSteps.yes'))
      const connected = linkFlow(next, { source: pending.source, sourceSide: pending.sourceSide, target: step.id },
        t('flowSteps.yes'), t('flowSteps.no'))
      if (connected) update(connected, [step.id])
    }}/>}
    {!config.nodes.length && <div className="flow-empty"><Shapes size={32}/>{t('flowSteps.empty')}</div>}
    <div className="flow-modes tool-group">
      <button title={t('flowSteps.select')} aria-label={t('flowSteps.select')} onClick={reset} aria-pressed={!connect}><MousePointer2 size={16}/></button>
      <button title={t('flowSteps.link')} onClick={() => { reset(); setConnect(!connect) }} aria-pressed={connect}><MoveUpRight size={17}/>{t('flowSteps.link')}</button>
    </div>
    {connect && <div role="status" className="flow-prompt">{t(source ? 'flowSteps.target' : 'flowSteps.source')}</div>}
    {!connect && !preview && !joining && !guides && !dropId && <FlowOverlay key={(node ? 'node' + node.node.id : 'edge' + path?.edge.id)}
      scene={scene} node={node} path={path} count={selected.length} editing={!!editing}
      begin={() => beginEdit()} remove={remove} duplicate={duplicate}
      change={type => { if (node) update(changeSymbol(config, node.node.id, type), [node.node.id]) }}
      end={value => {
        if (editing && value !== undefined) update(renameFlow(config, editing.id, editing.kind, value), selected, edgeId)
        else { setEditing(undefined); root.current?.focus({ preventScroll: true }) }
      }} />}
  </div>
}

export default function FlowchartDiagram(props: Props) {
  return <ReactFlowProvider><Board {...props} /></ReactFlowProvider>
}
