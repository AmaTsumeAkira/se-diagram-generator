import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import CanvasControls from './CanvasControls'
import { sidePad, TOOLBAR_PAD, ZOOM_MAX, ZOOM_MIN } from './canvasViewport'
import type { AttributeMove } from '../../utils/erAttributeMove'
import type { Point, Rect } from '../../utils/canvasGeometry'
import type { AttributeTarget } from '../../types/diagram'

/** 取出自绘 SVG 的固有尺寸 */
function svgSize(svg: string) {
  const m = svg.match(/<svg[^>]*?width="([\d.]+)"[^>]*?height="([\d.]+)"/)
  const origin = svg.match(/<svg[^>]*?viewBox="([^ ]+) ([^ ]+) /)
  return { w: Number(m?.[1]) || 0, h: Number(m?.[2]) || 0, x: Number(origin?.[1]) || 0, y: Number(origin?.[2]) || 0 }
}

const DBLCLICK_FACTOR = 1.2
/** 滚轮灵敏度，对齐 React Flow(d3-zoom) 默认手感：scale *= 2^(-deltaY * 0.002) */
const WHEEL_K = 0.002

interface View { x: number; y: number; zoom: number }
export type Gesture = 'marquee'|'sourceSide'|'targetSide'|'connect'
export type CanvasMove = AttributeMove & { gesture?: Gesture; start: Point; free: boolean }
export type Pick = (id: string | undefined, additive: boolean, twice: boolean, menu?: Point) => void

interface Props {
  svg: string
  viewKey?: string
  onItemMove?: (move: CanvasMove | null, commit: boolean) => void
  onPick?: Pick
  focus?: Rect
  marquee?: boolean
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * 自绘 SVG 画布：与用例图/实体属性图（React Flow）**同一套交互**
 * —— 空白处拖动平移、滚轮缩放（以光标为中心）、触控板双指捏合、双击放大、
 * 右下角 −／百分比／＋／适应画布。
 *
 * 实现方式与 React Flow 一致：不用容器滚动，而是对内容做 `translate + scale` 变换，
 * 因此不会出现「SVG 固有宽度把父级 flex item 撑破」的问题（旧 ERDiagram 注释记的就是这个坑）。
 *
 * 初始视图 = 自适应（`fitView` 语义：整张图放进视口，最多放大到 3×）；
 * 用户一旦拖动/缩放即切到自己的视图，点「适应画布」回到自适应，点百分比恢复 100%。
 */
export default function SvgCanvas({ svg, viewKey = svg, onItemMove, onPick, focus, marquee }: Props) {
  const markup = useMemo(() => ({ __html: svg }), [svg])
  const { w: svgW, h: svgH, x, y } = useMemo(() => svgSize(svg), [svg])

  const wrapRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [userView, setUserView] = useState<View | null>(null)

  // Dragging the outermost shape changes the SVG origin. Keep the same
  // document point under the pointer and only refit on a new diagram.
  const [doc, setDoc] = useState({ viewKey, x, y })
  if (doc.viewKey !== viewKey || doc.x !== x || doc.y !== y) {
    setDoc({ viewKey, x, y })
    if (doc.viewKey !== viewKey) setUserView(null)
    else if (userView) setUserView({ zoom: userView.zoom,
      x: userView.x + (x - doc.x) * userView.zoom, y: userView.y + (y - doc.y) * userView.zoom })
  }

  // 容器尺寸（自适应与按钮缩放的中心点）。首帧由 ResizeObserver 回调补齐。
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setBox({ w: el.clientWidth, h: el.clientHeight })
      setUserView(null)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fitView = useCallback((): View => {
    if (!box.w || !box.h || !svgW || !svgH) return { x: 0, y: 0, zoom: 1 }
    const zoom = clamp(
      Math.min((box.w - sidePad(box.w) * 2) / svgW, (box.h - TOOLBAR_PAD * 2) / svgH),
      ZOOM_MIN,
      ZOOM_MAX,
    )
    return { x: (box.w - svgW * zoom) / 2, y: (box.h - svgH * zoom) / 2, zoom }
  }, [box.w, box.h, svgW, svgH])

  const view = userView ?? fitView()
  const located = useRef<Rect | undefined>(undefined)
  useLayoutEffect(() => {
    if (!focus || focus === located.current || !box.w || !box.h) return
    located.current = focus
    const zoom = clamp(Math.min(box.w / (focus.w + 140), box.h / (focus.h + 180)), ZOOM_MIN, 2)
    setUserView({x: box.w/2 - (focus.x + focus.w/2 - x)*zoom,
      y: box.h/2 - (focus.y + focus.h/2 - y)*zoom, zoom})
  }, [focus,box,x,y])

  /** 以视口内某点为锚点缩放到指定倍数 */
  const zoomTo = useCallback((px: number, py: number, nextZoom: number) => {
    setUserView((prev) => {
      const cur = prev ?? fitView()
      const z = clamp(nextZoom, ZOOM_MIN, ZOOM_MAX)
      if (Math.abs(z - cur.zoom) < 0.0005) return cur
      const k = z / cur.zoom
      return { zoom: z, x: px - (px - cur.x) * k, y: py - (py - cur.y) * k }
    })
  }, [fitView])

  /** 以视口内某点为锚点按比例缩放（滚轮/捏合用，不需要读当前 zoom） */
  const zoomBy = useCallback((px: number, py: number, factor: number) => {
    setUserView((prev) => {
      const cur = prev ?? fitView()
      const z = clamp(cur.zoom * factor, ZOOM_MIN, ZOOM_MAX)
      if (Math.abs(z - cur.zoom) < 0.0005) return cur
      const k = z / cur.zoom
      return { zoom: z, x: px - (px - cur.x) * k, y: py - (py - cur.y) * k }
    })
  }, [fitView])

  const drag = useRef<{ x: number; y: number; vx: number; vy: number; zoom: number; item?: AttributeTarget & { gesture?: Gesture }; start: Point } | null>(null)
  const frame = useRef<number | undefined>(undefined)
  useEffect(() => () => cancelAnimationFrame(frame.current ?? 0), [])
  // 滚轮：需要 preventDefault（尤其 ctrl+滚轮 = 浏览器缩放 / 触控板捏合），
  // 而 React 的 onWheel 是被动监听，所以手动挂非被动监听。
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (drag.current?.item) return
      const rect = el.getBoundingClientRect()
      zoomBy(e.clientX - rect.left, e.clientY - rect.top, Math.pow(2, -e.deltaY * WHEEL_K))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomBy])

  // 指针拖动平移 + 双指捏合（对齐 React Flow 的 panOnDrag / zoomOnPinch）
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; zoom: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  // 双击放大：这里不用 dblclick 事件 —— 平移要用 setPointerCapture，
  // 而指针被捕获后浏览器不再派发 click / dblclick（实测两种浏览器行为都不一致），
  // 所以按「两次 pointerdown 间隔 <350ms 且位移 <8px」自己判定，语义与 React Flow 的
  // zoomOnDoubleClick 一致。
  const lastDown = useRef<{ id?:string; t: number; x: number; y: number } | null>(null)

  const localPoint = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const moveAt = (e: React.PointerEvent): CanvasMove | null => {
    const d = drag.current
    if (!d?.item) return null
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (Math.hypot(dx, dy) < 3) return null
    return { ...d.item, start: d.start, free: e.altKey, delta: { x: dx / d.zoom, y: dy / d.zoom } }
  }

  const cancelMove = () => {
    if (!drag.current?.item) return
    cancelAnimationFrame(frame.current ?? 0)
    drag.current = null
    setDragging(false)
    onItemMove?.(null, false)
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const handle = onItemMove && (e.target as Element).closest<SVGElement>('[data-er-id]')
    const item = handle ? { id: handle.dataset.erId!, gesture: handle.dataset.gesture as Gesture | undefined,
      field: handle.dataset.erField === undefined ? undefined : Number(handle.dataset.erField) } :
      onPick && (e.shiftKey || marquee) ? { id: '', gesture: 'marquee' as const } : undefined
    const now = Date.now()
    const prev = lastDown.current
    if (!item?.gesture && (onPick || !item) && !pointers.current.size && prev && prev.id === item?.id && now - prev.t < 350 && Math.abs(e.clientX - prev.x) < 8 && Math.abs(e.clientY - prev.y) < 8) {
      lastDown.current = null
      if (item) { onPick?.(item.id, false, true); return }
      const pt = localPoint(e)
      zoomTo(pt.x, pt.y, view.zoom * DBLCLICK_FACTOR)
      return
    }
    lastDown.current = item?.gesture || pointers.current.size ? null : { id:item?.id, t: now, x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, localPoint(e))
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    if (pointers.current.size === 1) {
      if (item) {
        (e.currentTarget as HTMLElement).focus({ preventScroll: true })
        setUserView(view)
      }
      if (!item?.gesture) onPick?.(item?.id, e.shiftKey || e.metaKey || e.ctrlKey, false)
      const pt = localPoint(e)
      const start = { x: (pt.x - view.x)/view.zoom + x, y: (pt.y - view.y)/view.zoom + y }
      drag.current = { start, x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, zoom: view.zoom, item: item || undefined }
      setDragging(true)
    } else if (pointers.current.size === 2) {
      cancelMove()
      const [a, b] = [...pointers.current.values()]
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: view.zoom }
      drag.current = null
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, localPoint(e))

    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      zoomTo(mid.x, mid.y, pinch.current.zoom * (dist / pinch.current.dist))
      return
    }

    const d = drag.current
    if (!d) return
    if (d.item) {
      const move = moveAt(e)
      if (move) lastDown.current = null
      cancelAnimationFrame(frame.current ?? 0)
      frame.current = requestAnimationFrame(() => onItemMove?.(move, false))
      return
    }
    setUserView({ zoom: d.zoom, x: d.vx + (e.clientX - d.x), y: d.vy + (e.clientY - d.y) })
  }

  const endPointer = (e: React.PointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return
    if (drag.current?.item) {
      cancelAnimationFrame(frame.current ?? 0)
      const move = e.type === 'pointerup' ? moveAt(e) : null
      onItemMove?.(move, !!move)
    }
    if (pointers.current.size < 2) pinch.current = null
    if (pointers.current.size === 0) {
      drag.current = null
      setDragging(false)
    }
  }

  return (
    <div className="w-full h-full relative overflow-hidden">
      <div
        ref={wrapRef}
        tabIndex={onItemMove ? -1 : undefined}
        className={`absolute inset-0 touch-none select-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && drag.current?.item) {
            event.stopPropagation()
            cancelMove()
          }
        }}
        onContextMenu={e => {
          if (!onPick) return
          e.preventDefault()
          const el = (e.target as Element).closest<SVGElement>('[data-er-id]')
          e.currentTarget.focus({preventScroll:true})
          onPick(el?.dataset.erId, false, false, {x:e.clientX,y:e.clientY})
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onLostPointerCapture={endPointer}
      >
        {/*
          缩放不能靠 CSS transform: scale() —— 那样浏览器会按 1× 栅格化后再放大，字和线都会糊
          （配合 will-change: transform 更明显）。这里把缩放落到元素的 width/height 上，
          让内联 SVG 依据自己的 viewBox **按目标尺寸重新做矢量渲染**，transform 只负责平移。
          与用例图/实体属性图（React Flow 重排 DOM）的清晰度一致，任意倍数都不失真。
        */}
        <div
          className="[&>svg]:block [&>svg]:h-full [&>svg]:w-full"
          style={{
            width: Math.max(1, svgW * view.zoom),
            height: Math.max(1, svgH * view.zoom),
            transform: `translate(${view.x}px, ${view.y}px)`,
            transformOrigin: '0 0',
          }}
          dangerouslySetInnerHTML={markup}
        />
      </div>
      <CanvasControls
        zoom={view.zoom}
        onZoom={zoom => zoomTo(box.w / 2, box.h / 2, zoom)}
        onFit={() => setUserView(null)}
      />
    </div>
  )
}
