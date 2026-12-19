import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClipboardPaste } from 'lucide-react'
import { useEditorDraft, useEditorInput } from '../../hooks/useEditorDraft'
import { uid } from '../../utils/uid'
import ApplyBar from './ApplyBar'
import QuickImport from './QuickImport'
import { removeTreeNode, treeToJson, DEFAULT_FONT_FAMILY, DEFAULT_FONT_SIZE, type TreeNode } from '../../utils/hierarchyEditor'
import { FontSettings, InlineEdit } from './EditorControls'
import { treeValues } from './hierarchyDraft'

// 编辑态键统一带「父级维度」：同一个 id 在两处渲染时（共享子树 / 共享属性），
// 若两行都进入 InlineEdit，mount 时的 ref.select() 会互抢焦点，被抢的一方
// 触发 onBlur → commit → 编辑框立刻关闭。这里用「从根到节点的索引路径」做键，
// 每一处出现都有唯一 key（比单纯的 parentId 更严格，同级重复 id 也不会撞）。

type TreePath = number[]

const treePathKey = (path: TreePath) => `t${path.join('/')}`

/** 取某个父路径下的兄弟节点数组（父路径为空表示根层） */
function nodesAtPath(roots: TreeNode[], parentPath: TreePath): TreeNode[] {
  let list = roots
  for (const idx of parentPath) {
    const node = list[idx]
    if (!node) return []
    list = node.children
  }
  return list
}

function updateNodeAtPath(roots: TreeNode[], path: TreePath, fn: (n: TreeNode) => TreeNode): TreeNode[] {
  if (path.length === 0) return roots
  const [idx, ...rest] = path
  if (!roots[idx]) return roots
  const next = [...roots]
  if (rest.length === 0) {
    next[idx] = fn(next[idx])
  } else {
    next[idx] = { ...next[idx], children: updateNodeAtPath(next[idx].children, rest, fn) }
  }
  return next
}

/** 按路径取出节点（越界返回 null） */
function nodeAtPath(roots: TreeNode[], path: TreePath): TreeNode | null {
  let list = roots
  let node: TreeNode | null = null
  for (const idx of path) {
    node = list[idx] ?? null
    if (!node) return null
    list = node.children
  }
  return node
}

/**
 * 同一个 id 等于同一个节点：它可能在森林里出现多次（共享子节点 / 回边被渲染成浅叶子）。
 * 改名 / 删除必须作用到**所有副本**，否则 `treeToJson` 按 id 去重时第一处胜出，
 * 第二处的修改会被静默丢弃（验证员 X2：改「父2」下的共享子节点改名后不落盘）。
 */
function renameNodesById(roots: TreeNode[], id: string, label: string): TreeNode[] {
  const walk = (n: TreeNode): TreeNode => {
    const next = n.id === id ? { ...n, label } : n
    return { ...next, children: next.children.map(walk) }
  }
  return roots.map(walk)
}

function insertNodeAtPath(roots: TreeNode[], parentPath: TreePath, node: TreeNode): TreeNode[] {
  if (parentPath.length === 0) return [...roots, node]
  return updateNodeAtPath(roots, parentPath, (n) => ({ ...n, children: [...n.children, node] }))
}

export default function StructureEditor({ roots: initialRoots, onApply }: { roots: TreeNode[]; onApply: (json: string) => void }) {
  const { t } = useTranslation()
  const [roots, setRoots] = useState<TreeNode[]>(initialRoots)
  const [editingKey, setEditingKey] = useEditorInput('editing', '')
  const [showImport, setShowImport] = useState(false)
  const [fontFamily, setFontFamily] = useState(initialRoots[0]?.fontFamily || DEFAULT_FONT_FAMILY)
  const [fontSize, setFontSize] = useState(initialRoots[0]?.fontSize || DEFAULT_FONT_SIZE)
  const [spacing, setSpacing] = useState(initialRoots[0]?.spacing || 26)

  const serialize = () => treeToJson(roots, fontSize, spacing, fontFamily)
  useEditorDraft({ roots: treeValues(roots), fontSize, spacing, fontFamily }, serialize)

  // 字体设置按原「全树生效」语义：写入每一个根，序列化时每个根都带上
  const changeFontFamily = (value: string) => {
    setFontFamily(value)
    setRoots((rs) => rs.map((r) => ({ ...r, fontFamily: value })))
  }
  const changeFontSize = (value: number) => {
    setFontSize(value)
    setRoots((rs) => rs.map((r) => ({ ...r, fontSize: value })))
  }
  const changeSpacing = (value: number) => {
    setSpacing(value)
    setRoots((rs) => rs.map((r) => ({ ...r, spacing: value })))
  }

  const handleAddRoot = () => {
    const id = uid()
    setRoots((prev) => [...prev, { id, label: '', vertical: false, children: [], fontFamily, fontSize, spacing }])
    setEditingKey(treePathKey([roots.length]))
  }

  const handleAddChild = (parentPath: TreePath, label: string) => {
    setRoots((prev) => insertNodeAtPath(prev, parentPath, { id: uid(), label, vertical: false, children: [] }))
  }
  const handleDelete = (path: TreePath) => {
    const target = nodeAtPath(roots, path)
    // 同 id 的副本一起删（与改名一致，避免「删了还留一条边」）
    setRoots((prev) => (target ? removeTreeNode(prev, target.id) : prev))
    setEditingKey((k) => (k === treePathKey(path) ? '' : k))
  }
  const handleRename = (path: TreePath, label: string) => {
    const target = nodeAtPath(roots, path)
    if (!target) return
    // 改名传播到所有同 id 副本：treeToJson 按 id 去重只写一个节点，只改一处会被丢弃
    setRoots((prev) => renameNodesById(prev, target.id, label))
  }

  const handleTabFrom = (path: TreePath) => {
    const parentPath = path.slice(0, -1)
    const siblings = nodesAtPath(roots, parentPath)
    const idx = path[path.length - 1]
    if (idx + 1 < siblings.length) {
      setEditingKey(treePathKey([...parentPath, idx + 1]))
      return
    }
    const newIndex = siblings.length
    setRoots((prev) => insertNodeAtPath(prev, parentPath, { id: uid(), label: '', vertical: false, children: [] }))
    setEditingKey(treePathKey([...parentPath, newIndex]))
  }

  return (
    <div>
      <button onClick={() => setShowImport(true)}
        className="w-full py-2 text-sm border border-gray-300 rounded hover:bg-gray-100 text-gray-500 mb-3">
        <ClipboardPaste size={15} aria-hidden />{t('editor.quickImport')}
      </button>

      <FontSettings
        fontFamily={fontFamily}
        fontSize={fontSize}
        onFontFamilyChange={changeFontFamily}
        onFontSizeChange={changeFontSize}
        extra={(
          <label className="flex items-center gap-1">
            {t('editor.spacing')}
            <input type="number" min={16} max={50} value={spacing}
            className="w-12 px-1 py-0.5 border border-gray-300 rounded text-center text-xs"
            onChange={(e) => changeSpacing(Number(e.target.value) || 26)} />
          </label>
        )}
      />

      {roots.map((root, i) => (
        <TreeNodeRow key={`${root.id}:${i}`} node={root} path={[i]} depth={0} editingKey={editingKey}
          onStartEdit={setEditingKey} onAddChild={handleAddChild} onDelete={handleDelete} onRename={handleRename} onTab={handleTabFrom} />
      ))}

      {roots.length === 0 && (
        <div className="text-center py-6 border border-dashed border-gray-300 rounded">
          <div className="text-xs text-gray-400 mb-2">{t('editor.addRoot')}</div>
          <button onClick={handleAddRoot}
            className="px-3 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-100 text-gray-500">
            + {t('tree.root')}
          </button>
        </div>
      )}

      <ApplyBar onApply={() => onApply(serialize())} />

      {showImport && (
        <QuickImport replace title={t('quickImport.structureTitle')} example={`公寓报修管理系统
管理员 业主管理 维修人员管理 公寓设施管理 报修服务管理 维修服务评价 修改密码
业主 个人中心 报修服务 维修评价 修改密码
维修人员 个人资料管理 报修服务订单 维修评价 修改密码`}
          onClose={() => setShowImport(false)}
          onImport={(lines) => {
            if (lines.length < 1) return
            const rootLabel = lines[0].join(' ')
            const children: TreeNode[] = []
            lines.slice(1).forEach((words) => {
              if (words.length < 1) return
              children.push({
                id: uid(), label: words[0], vertical: false,
                children: words.slice(1).map((w) => ({ id: uid(), label: w, vertical: true, children: [] })),
              })
            })
            // 快速导入替换整片森林（与原来替换单根的行为一致）
            setRoots([{ id: uid(), label: rootLabel, vertical: false, children, fontFamily, fontSize, spacing }])
            setShowImport(false)
          }} />
      )}
    </div>
  )
}

const typeColors: Record<number, string> = {
  0: 'text-blue-700 bg-blue-50 border-blue-200',
  1: 'text-emerald-700 bg-emerald-50 border-emerald-200',
}

function TreeNodeRow({ node, parentId, path, depth, editingKey, onStartEdit, onAddChild, onDelete, onRename, onTab }: {
  node: TreeNode; parentId?: string; path: TreePath; depth: number; editingKey: string | null
  onStartEdit: (key: string) => void; onAddChild: (path: TreePath, label: string) => void
  onDelete: (path: TreePath) => void; onRename: (path: TreePath, label: string) => void; onTab: (path: TreePath) => void
}) {
  const { t } = useTranslation()
  const selfKey = treePathKey(path)
  const [childLabel, setChildLabel] = useEditorInput('tree.child.' + JSON.stringify([parentId, node.id]), '')
  const [adding, setAdding] = useState(!!childLabel)
  const isEditing = editingKey === selfKey
  const wrap = depth === 1
  const tc = typeColors[depth] || 'text-gray-500 bg-gray-100 border-gray-200'
  const lbl = depth === 0 ? t('tree.root') : depth === 1 ? t('tree.module') : t('tree.func')

  const confirmAdd = () => {
    const label = childLabel.trim()
    if (!label) return
    onAddChild(path, label)
    setChildLabel(''); setAdding(false)
  }

  const row = (
    <>
      <div className="flex items-center gap-1.5 py-1 px-2 rounded hover:bg-gray-100/70 group" style={{ marginLeft: depth >= 2 ? 0 : depth * 16 }}
        tabIndex={0}
        onKeyDown={(e) => {
          if (isEditing || e.target !== e.currentTarget) return
          if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onDelete(path) }
          if (e.key === 'Enter') { e.preventDefault(); onStartEdit(selfKey) }
        }}>
        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${tc}`}>
          {lbl}
        </span>
        {isEditing ? (
          <InlineEdit field={node.id} value={node.label} className="flex-1"
            onSave={(v) => { onRename(path, v); onStartEdit('') }}
            onDelete={() => { onDelete(path); onStartEdit('') }}
            onTab={() => onTab(path)} />
        ) : (
          <span className={`flex-1 text-sm truncate cursor-default ${depth === 0 ? 'font-semibold' : ''}`}
            onDoubleClick={() => onStartEdit(selfKey)}>{node.label}</span>
        )}
        {depth < 2 && <button onClick={() => setAdding(!adding)} className="text-gray-400 hover:text-black text-sm px-1 opacity-0 group-hover:opacity-100 transition-opacity" title={t('tree.addChild')}>+</button>}
        {depth > 0 && (
          <button onClick={() => onDelete(path)} className="text-gray-400 hover:text-red-500 text-sm px-1 opacity-0 group-hover:opacity-100 transition-opacity" title={t('editor.delete')}>×</button>
        )}
      </div>
      {adding && (
        <div className="flex gap-1 my-1" style={{ marginLeft: depth >= 2 ? 16 : (depth + 1) * 16 }}>
          <input autoFocus className="flex-1 px-2 py-1 text-sm border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-black"
            placeholder={depth < 1 ? t('editor.addModule') : t('editor.addFunction')} value={childLabel}
            onChange={(e) => setChildLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) confirmAdd(); if (e.key === 'Escape') { setAdding(false); setChildLabel('') } }} />
          <button onClick={confirmAdd} className="px-2 py-1 text-xs bg-black text-white rounded hover:bg-gray-800">{t('editor.confirm')}</button>
          <button onClick={() => { setAdding(false); setChildLabel('') }} className="px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-100">{t('editor.cancel')}</button>
        </div>
      )}
      {node.children.length > 0 && (
        <div className={wrap ? 'ml-6 mt-1 border border-gray-200 rounded-lg p-2 pb-0.5' : ''}>
          {node.children.map((child, i) => (
            <TreeNodeRow key={`${child.id}:${i}`} node={child} parentId={node.id} path={[...path, i]} depth={depth + 1} editingKey={editingKey}
              onStartEdit={onStartEdit} onAddChild={onAddChild} onDelete={onDelete} onRename={onRename} onTab={onTab} />
          ))}
        </div>
      )}
    </>
  )

  return row
}
