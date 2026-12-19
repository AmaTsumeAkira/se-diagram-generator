import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GripVertical, Trash2 } from 'lucide-react'
import { useEditorDraft, useEditorInput } from '../../hooks/useEditorDraft'
import { uid } from '../../utils/uid'
import { getApiKey } from '../../utils/aiSettings'
import { classToJson, type ClassState } from '../../utils/umlEditor'
import ApplyBar from './ApplyBar'
import { InlineEdit } from './EditorControls'
import MermaidImport from './MermaidImport'
import { useDraftReplacement } from './useDraftReplacement'
import ClassRelations from './ClassRelations'

// Imported class IDs may also be names like "constructor".
function pending(values: Record<string, string>, id: string) {
  return typeof values[id] === 'string' ? values[id] : ''
}

export default function ClassEditor({ state: initial, onApply }: { state?: ClassState; onApply: (json: string) => void }) {
  const { t } = useTranslation()
  type ClassItem = ClassState['classes'][number]
  const [classes, setClasses] = useState<ClassItem[]>(initial?.classes || [])
  // 编辑态键带父级维度：重复 id 时两行的 InlineEdit 不会互抢焦点
  const [editingKey, setEditingKey] = useEditorInput('editing', '')
  // 草稿按 classId 分开存，避免「A 类里输入的属性写进 B 类」
  const [newAttr, setNewAttr] = useEditorInput<Record<string, string>>('class.attributes', {})
  const [newMethod, setNewMethod] = useEditorInput<Record<string, string>>('class.methods', {})
  const [showMermaid, setShowMermaid] = useState(false)
  const [dragClassIdx, setDragClassIdx] = useState<number | null>(null)
  const [relations, setRelations] = useState<ClassState['relations']>(initial?.relations || [])

  // AI states
  const [classAiText, setClassAiText] = useEditorInput('class.code', '')
  const [isParsingClass, setIsParsingClass] = useState(false)
  const [classParseError, setClassParseError] = useState('')
  const [classParsePreview, setClassParsePreview] = useState<{ classes: number; relations: number; source: string } | null>(null)

  const classRequest = useRef<AbortController | null>(null)
  const confirmReplacement = useDraftReplacement()
  useEffect(() => {
    const controller = new AbortController()
    classRequest.current = controller
    return () => controller.abort()
  }, [classAiText, classes, relations, newAttr, newMethod, editingKey, showMermaid])

  const handleParseClassAi = async () => {
    const signal = classRequest.current?.signal
    if (!signal || signal.aborted) return
    const apiKey = getApiKey()
    if (apiKey && !confirmReplacement()) return
    setClassParseError('')
    setClassParsePreview(null)
    setIsParsingClass(true)

    try {
      if (apiKey) {
        const { generateClassFromAI } = await import('../../utils/aiService')
        if (signal.aborted) return
        const aiState = await generateClassFromAI(classAiText, apiKey, signal)
        if (signal.aborted) return
        setClasses(aiState.classes)
        setRelations(aiState.relations)
        setEditingKey('')
        setNewAttr({})
        setNewMethod({})
        setClassParsePreview({ classes: aiState.classes.length, relations: aiState.relations.length, source: 'AI' })
      } else {
        // 之前这里复用 ER 的「将使用本地基础解析」文案，但类图并没有本地解析器，
        // 点了按钮配置节点数不变 —— 文案与行为不符，改为明确提示去配置 Key。
        setClassParseError(t('editor.classAiNoKey'))
      }
    } catch (err) {
      if (!signal.aborted) setClassParseError(err instanceof Error ? err.message : 'Parsing failed')
    } finally {
      setIsParsingClass(false)
    }
  }

  const addClass = () => {
    setClasses((c) => [...c, { id: uid(), label: t('editor.newClass'), attributes: [], methods: [], type: 'class' }])
  }

  const removeClass = (id: string) => {
    const linked = relations.filter(rel => rel.source === id || rel.target === id)
    const name = classes.find(item => item.id === id)?.label || id
    setEditingKey('')
    if (linked.length && !window.confirm(t('editor.classDeleteLinked', { name, amount: linked.length }))) return
    setClasses((c) => c.filter((item) => item.id !== id))
    // 同时删掉挂在这个类上的关系，否则会留下 source/target 指向不存在节点的悬空边
    setRelations((r) => r.filter((rel) => rel.source !== id && rel.target !== id))
  }

  const setClassType = (id: string, type: 'class' | 'interface' | 'enum') => {
    setClasses((c) => c.map((item) => item.id === id && (item.type ?? 'class') !== type
      ? { ...item, type, stereotype: type === 'class' ? undefined : type }
      : item))
  }

  const setAbstract = (id: string, enabled: boolean) => {
    setClasses(items => items.map(item => item.id === id ? { ...item, isAbstract: enabled } : item))
  }

  const renameClass = (id: string, label: string) => {
    setClasses((c) => c.map((item) => item.id === id ? { ...item, label } : item))
  }

  const addAttribute = (classId: string) => {
    const label = pending(newAttr, classId).trim()
    if (!label) return
    setClasses((c) => c.map((item) => item.id === classId ? { ...item, attributes: [...item.attributes, label] } : item))
    setNewAttr((m) => ({ ...m, [classId]: '' }))
  }

  const removeAttribute = (classId: string, index: number) => {
    setClasses((c) => c.map((item) => item.id === classId ? { ...item, attributes: item.attributes.filter((_, i) => i !== index) } : item))
  }

  const addMethod = (classId: string) => {
    const label = pending(newMethod, classId).trim()
    if (!label) return
    setClasses((c) => c.map((item) => item.id === classId ? { ...item, methods: [...item.methods, label] } : item))
    setNewMethod((m) => ({ ...m, [classId]: '' }))
  }

  const removeMethod = (classId: string, index: number) => {
    setClasses((c) => c.map((item) => item.id === classId ? { ...item, methods: item.methods.filter((_, i) => i !== index) } : item))
  }

  const moveClass = (from: number, to: number) => {
    setClasses((c) => {
      const arr = [...c]
      const [item] = arr.splice(from, 1)
      arr.splice(to, 0, item)
      return arr
    })
  }

  // Mermaid may include both an italic flag and an explicit «abstract» heading.
  // Keep the heading in the form so toggling back before Apply restores it.
  const serialize = () => classToJson({
    classes: classes.map(item => item.isAbstract === false && item.stereotype?.trim().toLowerCase() === 'abstract'
      ? { ...item, stereotype: undefined } : item),
    relations,
  })
  // Defaults omitted by Mermaid and an explicitly cleared optional value are equivalent.
  useEditorDraft({
    classes: classes.map(c => [c.id, c.label, c.type ?? 'class', c.stereotype, !!c.isAbstract, c.attributes, c.methods]),
    relations: relations.map(r => [r.id, r.source, r.target, r.relationType, r.sourceMultiplicity, r.targetMultiplicity, r.label]),
  }, serialize)

  const importMermaid = (result: ClassState) => {
    setClasses(result.classes)
    setRelations(result.relations)
    setNewAttr({})
    setNewMethod({})
    setClassParsePreview(null)
    setEditingKey('')
  }

  return (
    <div className="space-y-4">
      {/* AI Import Section */}
      <div className="bg-gray-50 border border-gray-200 rounded p-3">
        <div className="text-xs font-semibold mb-2">{t('editor.classAiGenerate')}</div>
        <textarea
          className="w-full h-24 text-sm border border-gray-300 rounded p-2 focus:outline-none focus:ring-1 focus:ring-black font-mono resize-y mb-2"
          placeholder={t('editor.classAiInput')}
          value={classAiText}
          onChange={(e) => setClassAiText(e.target.value)}
        />
        {classParseError && (
          <div className="text-xs text-red-500 mb-2 bg-red-50 rounded p-2">{classParseError}</div>
        )}
        {classParsePreview && (
          <div className="text-xs text-green-600 mb-2 bg-green-50 rounded p-2">
            ✓ {t('editor.classAiPreview')} {t('editor.classAiCounts', classParsePreview)}
          </div>
        )}
        <button
          onClick={handleParseClassAi}
          disabled={!classAiText.trim() || isParsingClass}
          className="w-full py-2 bg-black text-white text-sm font-medium rounded hover:bg-gray-800 disabled:opacity-30"
        >
          {isParsingClass ? t('editor.classAiParsing') : t('editor.classAiGenerate')}
        </button>
      </div>

      <div className="flex gap-2">
        <button onClick={addClass}
          className="flex-1 py-2 text-sm border-2 border-dashed border-gray-300 rounded hover:border-gray-500 hover:bg-gray-100 text-gray-500">
          {t('editor.addClass')}
        </button>
        <button onClick={() => setShowMermaid(true)}
          className="px-3 py-2 text-sm border border-gray-300 rounded hover:bg-gray-100 text-gray-500">
          {t('editor.importMermaid')}
        </button>
      </div>

      <ClassRelations classes={classes} relations={relations} onChange={setRelations} />

      <div className="space-y-2">
        {classes.map((cls, ci) => (
          <div key={`${cls.id}:${ci}`} data-class-id={cls.id} draggable={editingKey !== `class:${ci}:${cls.id}`} tabIndex={0}
            className={`uml-node bg-white border border-gray-200 transition-opacity ${dragClassIdx === ci ? 'opacity-40' : ''}`}
            onDragStart={() => { if (editingKey === `class:${ci}:${cls.id}`) return; setDragClassIdx(ci) }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragClassIdx !== null && dragClassIdx !== ci) moveClass(dragClassIdx, ci); setDragClassIdx(null) }}
            onDragEnd={() => setDragClassIdx(null)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if ((e.key === 'Delete' || e.key === 'Backspace') && editingKey !== `class:${ci}:${cls.id}`) {
                e.preventDefault()
                removeClass(cls.id)
              }
            }}>
            <div className="flex items-center justify-between mb-1">
              <span className="uml-node-type"><GripVertical size={14} className="drag-icon" aria-hidden />{t('editor.classLabel')}</span>
              <button onClick={() => removeClass(cls.id)} className="row-delete" title={t('editor.deleteClass')} aria-label={t('editor.deleteClass')}><Trash2 size={14} /></button>
            </div>
            {/* 类型切换：类 / 接口 / 枚举 */}
            <div className="mb-1 flex flex-wrap items-center gap-1">
              {(['class', 'interface', 'enum'] as const).map((tp) => (
                <button key={tp} onClick={() => setClassType(cls.id, tp)}
                  aria-pressed={(cls.type ?? 'class') === tp}
                  className={`uml-choice ${(cls.type ?? 'class') === tp ? 'bg-black text-white' : 'bg-gray-100 hover:bg-gray-200'}`}>
                  {t(`editor.classType${tp.charAt(0).toUpperCase()}${tp.slice(1)}`)}
                </button>
              ))}
              <label className="ml-auto flex min-h-7 cursor-pointer items-center gap-1.5 px-1 text-xs text-slate-600">
                <input type="checkbox" checked={!!cls.isAbstract}
                  onChange={e => setAbstract(cls.id, e.target.checked)} />
                {t('editor.classAbstract')}
              </label>
            </div>
            {editingKey === `class:${ci}:${cls.id}` ? (
              <InlineEdit field={cls.id} value={cls.label}
                onSave={(v) => { renameClass(cls.id, v); setEditingKey('') }}
                onDelete={() => { removeClass(cls.id) }}
                onTab={() => {
                  if (ci + 1 < classes.length) setEditingKey(`class:${ci + 1}:${classes[ci + 1].id}`)
                  else { const id = uid(); setClasses((c) => [...c, { id, label: '', attributes: [], methods: [], type: 'class' }]); setEditingKey(`class:${classes.length}:${id}`) }
                }} />
            ) : (
              <div className={`text-sm font-medium cursor-pointer ${cls.isAbstract ? 'italic' : ''}`} onDoubleClick={() => setEditingKey(`class:${ci}:${cls.id}`)}>{cls.label}</div>
            )}

            {/* 属性 */}
            <div className="mt-2">
              <div className="text-xs text-gray-400 mb-1">{t('editor.attribute')}</div>
              {cls.attributes.map((attr, i) => (
                <div key={i} className="flex items-center text-xs py-0.5">
                  <span className="flex-1">{attr}</span>
                  <button onClick={() => removeAttribute(cls.id, i)} className="text-gray-400 hover:text-red-500">×</button>
                </div>
              ))}
              <div className="flex gap-1 mt-1">
                <input className="flex-1 px-1 py-0.5 text-xs border border-gray-300 rounded"
                  placeholder={t('editor.addAttribute')} value={pending(newAttr, cls.id)}
                  onChange={(e) => setNewAttr((m) => ({ ...m, [cls.id]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) addAttribute(cls.id) }} />
                <button onClick={() => addAttribute(cls.id)} className="px-1 py-0.5 text-xs bg-black text-white rounded">{t('editor.add')}</button>
              </div>
            </div>

            {/* 方法 */}
            <div className="mt-2">
              <div className="text-xs text-gray-400 mb-1">{t('editor.method')}</div>
              {cls.methods.map((method, i) => (
                <div key={i} className="flex items-center text-xs py-0.5">
                  <span className="flex-1">{method}</span>
                  <button onClick={() => removeMethod(cls.id, i)} className="text-gray-400 hover:text-red-500">×</button>
                </div>
              ))}
              <div className="flex gap-1 mt-1">
                <input className="flex-1 px-1 py-0.5 text-xs border border-gray-300 rounded"
                  placeholder={t('editor.addMethod')} value={pending(newMethod, cls.id)}
                  onChange={(e) => setNewMethod((m) => ({ ...m, [cls.id]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) addMethod(cls.id) }} />
                <button onClick={() => addMethod(cls.id)} className="px-1 py-0.5 text-xs bg-black text-white rounded">{t('editor.add')}</button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <ApplyBar onApply={() => onApply(serialize())} />

      {showMermaid && <MermaidImport type="class" onImport={importMermaid} onClose={() => setShowMermaid(false)} />}
    </div>
  )
}
