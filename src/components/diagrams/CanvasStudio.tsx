import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getUseCasePath, getUseCasePort } from '../../utils/groupLayout'
import { StudioButton } from './StudioButton'
import { arrangementTools, type Tool } from './arrangementTools'
import {
  ClipboardPaste,
  Copy,
  Ellipsis,
  Link2,
  Lock,
  LockOpen,
  PencilLine,
  RotateCcw,
  Scan,
  Trash2,
  X,
} from 'lucide-react'
import type { DiagramConfig, DiagramType, ERNotation, ShapeView } from '../../types/diagram'
import {
  arrangeBoxes,
  contains,
  overlap,
  setViews,
  union,
  type Arrangement,
  type Point,
  type Rect,
} from '../../utils/canvasGeometry'
import {
  autoPlace,
  linkShapes,
  movement,
  pasteShapes,
  pinSelection,
  removeShapes,
  reorderSequence,
  reposition,
  setPort,
  type ShapeClipboard,
} from '../../utils/canvasActions'
import { canvasScene } from '../../utils/canvasScene'
import { prepareAttributeScene } from '../../utils/erScene'
import { hasAttributeMoves, moveAttribute, type AttributeMove } from '../../utils/erAttributeMove'
import { configToERState } from '../../utils/erEditor'
import SvgCanvas, { type CanvasMove, type Pick } from './SvgCanvas'
import ShapeEditor from './ShapeEditor'
import { canvasOverlay, type DragPreview } from './canvasOverlay'

export interface StudioProps {
  config: DiagramConfig
  rendered: DiagramConfig
  type: DiagramType
  notation: ERNotation
  onChange: (config: DiagramConfig, geometry: boolean) => boolean
}

const noop: DragPreview = {}
export default function CanvasStudio({ config, rendered, type, notation, onChange }: StudioProps) {
  const { t, i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const mode = type === 'er' ? notation : 'main'
  const attribute = mode === 'attribute',
    sequence = type === 'sequence'
  const [selection, setSelection] = useState<string[]>([])
  const [menu, setMenu] = useState<Point>()
  const [link, setLink] = useState<string>()
  const [marquee, setMarquee] = useState(false)
  const [edit, setEdit] = useState<{ id: string; next: DiagramConfig; original: DiagramConfig }>()
  const [preview, setPreview] = useState<DragPreview>(noop)
  const [motion, setMotion] = useState<AttributeMove>()
  const [clip, setClip] = useState<ShapeClipboard>()
  const [focus, setFocus] = useState<Rect>()
  const [reset, setReset] = useState(0)
  const [message, setMessage] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const attr = useMemo(() => (attribute ? prepareAttributeScene(rendered) : undefined), [attribute, rendered])
  const scene = useMemo(() => canvasScene(type, rendered, notation, attr), [type, rendered, notation, attr])
  const boxes = useMemo(() => scene.boxes.filter(b => b.kind !== 'field'), [scene])
  const byId = useMemo(() => new Map(boxes.map(b => [b.id, b])), [boxes])
  const selected = selection.filter(id => byId.has(id) || scene.lines.some(l => l.id === id))
  const chosen = boxes.filter(b => selected.includes(b.id))
  const primary = selected[0]
  const single = selected.length === 1
  const node = config.nodes.find(n => n.id === primary)
  const isBox = !!chosen.length
  const canLink = single && !!node && node.type !== 'erDiamond'
  const canEdit = single && (!!node || !['usecase', 'structure', 'entity'].includes(type))
  const folded = useMemo(() => {
    const result = new Set<string>()
    if (mode === 'chen' && config !== rendered) {
      const raw = new Map(configToERState(config).relationships.map(r => [r.diamondId, r]))
      for (const r of configToERState(rendered).relationships) {
        const p = raw.get(r.diamondId)
        if (p && (p.source !== r.source || p.target !== r.target)) result.add(r.diamondId!)
      }
    }
    return result
  }, [config, mode, rendered])
  const shown =
    attr && motion
      ? canvasScene(type, { ...rendered, nodes: moveAttribute(rendered.nodes, motion) }, notation, attr)
      : scene
  const svg = canvasOverlay(shown, selected, type === 'er' && !attribute, attribute, preview, canLink)
  const locked = chosen.every(b => b.locked)
  const style = config.nodes.find(n => n.type === 'erEntity')?.data.views?.attribute?.fieldStyle ?? 'auto'
  const place = (next: DiagramConfig, geometry = true) => {
    if (next === config || !onChange(next, geometry)) return false
    setMenu(undefined)
    return true
  }
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 3300)
    return () => clearTimeout(timer)
  }, [message])
  useEffect(() => {
    const locate = (event: Event) => {
      const id = (event as CustomEvent<string>).detail
      const b = byId.get(id)
      const line = scene.lines.find(l => l.id === id)
      const area = b ?? (line?.points.length ? union(line.points.map(p => ({ ...p, w: 1, h: 1 }))) : undefined)
      if (area) {
        setSelection([id])
        setFocus({ ...area })
      }
    }
    window.addEventListener('diagram-locate', locate)
    return () => window.removeEventListener('diagram-locate', locate)
  }, [byId, scene])
  useEffect(() => {
    if (!menu) return
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.studio-menu')) setMenu(undefined)
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
  }, [menu])
  const select = (ids: string[]) => {
    setSelection(ids)
    setMenu(undefined)
    setLink(undefined)
  }
  const copy = () => {
    if (selected.length) setClip({ config, ids: selected, boxes })
  }
  const paste = (source = clip) => {
    if (!source) return
    const result = pasteShapes(type, mode, config, boxes, source)
    if (result && place(result.next, false)) select(result.ids)
  }
  const remove = () => {
    if (!selected.length) return
    if (selected.some(id => folded.has(id))) {
      setMessage(en ? 'Expand the junction first to choose a foreign key.' : '请先展开中间表，再选择要删除的外键。')
      return
    }
    if (place(removeShapes(type, config, selected), false)) select([])
  }
  const editItem = (id: string) => {
    if (!config.nodes.some(n => n.id === id) && ['entity', 'usecase', 'structure'].includes(type)) return
    setMenu(undefined)
    setEdit({ id, next: config, original: config })
  }
  const connect = (from: string, to: string) => {
    const result = linkShapes(type, config, from, to, en)
    setLink(undefined)
    if (!result) {
      setMessage(
        type === 'structure'
          ? en
            ? 'A module cannot contain itself.'
            : '不能把模块移到自身或其子模块下。'
          : en
            ? 'Choose a valid target, avoiding duplicate links.'
            : '请选择可连接的目标，已有连线无需重复添加。'
      )
      return
    }
    if (result.edit) setEdit({ id: result.edit, next: result.next, original: config })
    else if (place(result.next, false)) select([to])
  }
  const pick: Pick = (id, additive, twice, point) => {
    setMenu(point)
    if (point) {
      if (!id || !selected.includes(id)) setSelection(id ? [id] : [])
      setLink(undefined)
      return
    }
    if (!id) {
      select([])
      return
    }
    if (link && !twice) {
      connect(link, id)
      return
    }
    if (twice) {
      editItem(id)
      return
    }
    if (additive) select(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id])
    else if (!selected.includes(id)) select([id])
  }
  const move = (m: CanvasMove | null, commit: boolean) => {
    if (!m || commit) {
      setPreview(noop)
      setMotion(undefined)
    }
    if (!m || edit?.original === config) return
    const { id, delta, start, gesture } = m
    const point = { x: start.x + delta.x, y: start.y + delta.y }
    if (gesture === 'marquee') {
      const box = {
        x: Math.min(start.x, point.x),
        y: Math.min(start.y, point.y),
        w: Math.abs(delta.x),
        h: Math.abs(delta.y),
      }
      if (commit) {
        select(boxes.filter(b => overlap(b, box)).map(b => b.id))
        setMarquee(false)
      } else setPreview({ box })
      return
    }
    if (gesture === 'sourceSide' || gesture === 'targetSide') {
      const line = scene.lines.find(l => l.id === id)
      const owner = line && byId.get(gesture === 'sourceSide' ? line.source : line.target)
      if (!owner || byId.get(id)?.locked) return
      if (commit) {
        place(setPort(config, mode, boxes, id, gesture, owner, point))
        select([id])
      } else setPreview({ line: [start, point], target: owner.id })
      return
    }
    const box = byId.get(id)
    if (!box) return
    const target = boxes.find(b => b.id !== id && contains(b, point))
    if (
      gesture === 'connect' ||
      link === id ||
      (type === 'structure' && single && target && !m.free && !box.locked)
    ) {
      if (!commit) {
        if (type === 'usecase' && (box.kind === 'actor' || box.kind === 'usecase')) {
          const valid = target && target.kind !== box.kind
          const line = valid
            ? box.kind === 'actor' ? getUseCasePath(box, target) : getUseCasePath(target, box)
            : [getUseCasePort(box, box.kind), point]
          setPreview({ line, target: valid ? target.id : undefined })
        } else setPreview({ line: [start, point], target: target?.id })
      } else if (target) {
        if (gesture === 'connect' || link) connect(id, target.id)
        else connect(target.id, id)
      }
      return
    }
    if (box.locked || !selected.includes(id)) return
    if (sequence) {
      if (commit) place(reorderSequence(config, box, delta), false)
      else
        setPreview({
          shift: new Map([
            [
              id,
              {
                x: box.x + (box.kind === 'participant' ? delta.x : 0),
                y: box.y + (box.kind === 'message' ? delta.y : 0),
              },
            ],
          ]),
        })
      return
    }
    if (attribute && (single || m.field !== undefined)) {
      if (!commit) setMotion(m)
      else place({ ...config, nodes: moveAttribute(config.nodes, m) })
      return
    }
    const positions = movement(type, config, boxes, selected, delta, m.free)
    if (!commit) setPreview({ shift: positions, guides: positions.size <= 6 ? {} : undefined })
    else place(reposition(config, mode, boxes, positions, !m.free))
  }
  const arrange = (action: Arrangement) =>
    place(reposition(config, mode, boxes, arrangeBoxes(chosen, action), false))
  const restore = () => {
    if (place(autoPlace(config, mode), attribute || type !== 'er' || mode !== 'chen')) {
      select([])
      setReset(n => n + 1)
    }
  }
  const tools: Tool[] = [
    { label: en ? 'Edit shape' : '编辑图形', Icon: PencilLine, run: () => editItem(primary), disabled: !canEdit },
    {
      label: en ? 'Connect to…' : '连接到…',
      Icon: Link2,
      run: () => setLink(link ? undefined : primary),
      disabled: !canLink,
      active: !!link,
    },
    ...(!sequence
      ? [
          {
            label: locked ? (en ? 'Unlock' : '解锁') : en ? 'Lock position' : '锁定位置',
            Icon: locked ? LockOpen : Lock,
            run: () => place(pinSelection(config, mode, boxes, selected, !locked)),
            disabled: !isBox,
          },
        ]
      : []),
    { label: en ? 'Copy selection' : '复制选中项', Icon: Copy, run: copy, disabled: !isBox },
    { label: en ? 'Paste' : '粘贴', Icon: ClipboardPaste, run: () => paste(), disabled: !clip },
    { label: en ? 'Delete selection' : '删除选中项', Icon: Trash2, run: remove, disabled: !selected.length },
  ]
  const aligns =
    chosen.length >= 2 && !sequence
      ? arrangementTools(en, chosen.length).map(({ action, ...tool }) => ({ ...tool, run: () => arrange(action) }))
      : []
  const restoreTool: Tool = {
    label: attribute ? t('editor.resetAttributes') : en ? 'Arrange unlocked shapes' : '重排未锁定图形',
    Icon: RotateCcw,
    run: restore,
    disabled: attribute ? !hasAttributeMoves(config.nodes) : sequence,
  }
  const marqueeTool: Tool = {
    label: en ? 'Box select (Shift+drag)' : '框选（Shift 拖动）',
    Icon: Scan,
    active: marquee,
    run: () => {
      setMarquee(!marquee)
      setLink(undefined)
    },
  }
  const hotkey = (event: React.KeyboardEvent) => {
    if ((event.target as HTMLElement).closest('input,select,textarea,dialog,[contenteditable=true]')) return
    const key = event.key.toLowerCase()
    const ctrl = event.ctrlKey || event.metaKey
    if (key === 'escape') {
      select([])
      setMarquee(false)
    } else if (ctrl && key === 'a') select(boxes.map(b => b.id))
    else if (ctrl && key === 'c' && selected.length) copy()
    else if (ctrl && key === 'v' && clip) paste()
    else if (ctrl && key === 'd' && selected.length) paste({ config, ids: selected, boxes })
    else if (key === 'delete' || key === 'backspace') remove()
    else if ((key === 'enter' || key === 'f2') && canEdit && !(event.target as Element).closest('button'))
      editItem(primary)
    else if (key.startsWith('arrow') && isBox) {
      const step = event.shiftKey ? 10 : 1
      const dx = key === 'arrowleft' ? -1 : key === 'arrowright' ? 1 : 0,
        dy = key === 'arrowup' ? -1 : key === 'arrowdown' ? 1 : 0
      if (sequence) place(reorderSequence(config, chosen[0], { x: dx * 200, y: dy * 60 }), false)
      else
        place(
          reposition(
            config,
            mode,
            boxes,
            movement(type, config, boxes, selected, { x: dx * step, y: dy * step }, true),
            false
          )
        )
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
  const activeTools =
    selected.length > 1
      ? [...aligns, ...tools.slice(2, 3), tools.at(-1)!]
      : selected.length
        ? [tools[0], tools[1], ...(!sequence ? [tools[2]] : []), tools.at(-1)!]
        : [marqueeTool]
  const hint =
    message ||
    (link
      ? en
        ? 'Choose a target shape'
        : '请点击要连接的目标图形'
      : marquee
        ? en
          ? 'Drag a selection rectangle'
          : '拖动框选多个图形'
        : '')
  return (
    <div ref={root} onKeyDown={hotkey} className="canvas-studio" data-selecting={marquee || !!link}>
      <SvgCanvas
        svg={svg}
        onItemMove={move}
        onPick={pick}
        viewKey={mode + reset + '-' + config.nodes.map(n => n.id).join('|')}
        marquee={marquee}
        focus={focus}
      />
      {hint && (
        <div role="status" className="studio-tip">
          {hint}
        </div>
      )}
      <div className={'studio-tools tool-group' + (attribute ? ' attribute-tools' : '')}>
        {activeTools.map(tool => (
          <StudioButton key={tool.label} tool={tool} />
        ))}
        {attribute && !selected.length && (
          <select
            title={en ? 'Field labels' : '字段显示'}
            aria-label={en ? 'Field labels' : '字段显示'}
            value={style}
            onChange={e => {
              const fieldStyle = e.target.value as ShapeView['fieldStyle']
              place(
                setViews(
                  config,
                  'attribute',
                  new Map(
                    config.nodes
                      .filter(n => n.type === 'erEntity')
                      .map(n => [n.id, { ...n.data.views?.attribute, fieldStyle }])
                  )
                )
              )
              setReset(n => n + 1)
            }}
          >
            <option value="auto">{en ? 'Short labels' : '简洁字段'}</option>
            <option value="name">{en ? 'Names' : '字段名'}</option>
            <option value="type">{en ? 'Names + types' : '字段名和类型'}</option>
          </select>
        )}
        {!sequence && (attribute || !selected.length) && (
          <StudioButton tool={restoreTool} text={!selected.length && attribute} />
        )}
        {!selected.length && !attribute && (
          <span className="studio-hint">
            {sequence
              ? en
                ? 'Drag to reorder'
                : '拖动调整顺序'
              : en
                ? 'Drag to move · Double-click to edit'
                : '拖动移动 · 双击编辑'}
          </span>
        )}
        <button
          type="button"
          aria-label={en ? 'Canvas actions' : '画布操作'}
          title={en ? 'Canvas actions' : '画布操作'}
          onClick={e => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu(menu ? undefined : { x: r.left, y: r.top - 324 })
          }}
        >
          <Ellipsis size={16} />
        </button>
        {!!selected.length && (
          <button type="button" onClick={() => select([])} aria-label={en ? 'Deselect' : '取消选择'}>
            <X size={15} />
          </button>
        )}
      </div>
      {menu && (
        <div
          className="studio-menu"
          role="group"
          aria-label={en ? 'Canvas menu' : '画布菜单'}
          style={{
            top: Math.max(8, Math.min(menu.y, window.innerHeight - (8 + aligns.length) * 35 - 28)),
            left: Math.max(8, Math.min(menu.x, window.innerWidth - 194)),
          }}
        >
          {[...tools, ...aligns, marqueeTool, ...(!sequence ? [restoreTool] : [])].map(tool => (
            <StudioButton
              key={tool.label}
              text
              tool={{
                ...tool,
                run: () => {
                  setMenu(undefined)
                  tool.run()
                  root.current?.querySelector<HTMLElement>('[tabindex="-1"]')?.focus()
                },
              }}
            />
          ))}
        </div>
      )}
      {edit && edit.original === config && (
        <ShapeEditor
          type={type}
          config={edit.next}
          rendered={edit.next === config ? rendered : undefined}
          id={edit.id}
          en={en}
          close={() => setEdit(undefined)}
          save={next => {
            if (place(next, false)) {
              select([edit.id])
              setEdit(undefined)
            }
          }}
        />
      )}
    </div>
  )
}
