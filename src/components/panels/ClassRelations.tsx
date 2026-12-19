import { useEffect, useId, useRef, useState } from 'react'
import { ArrowLeftRight, ChevronDown, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ClassEdgeType } from '../../types/diagram'
import type { ClassState } from '../../utils/umlEditor'
import { uid } from '../../utils/uid'

type Relation = ClassState['relations'][number]
interface Props extends ClassState {
  onChange: (relations: Relation[]) => void
}

const kinds: ClassEdgeType[] = ['association', 'inheritance', 'implementation', 'dependency', 'aggregation', 'composition']
const field = 'flex min-w-0 flex-col justify-end gap-1 text-xs text-slate-500'
const control = 'h-8 w-full min-w-0 rounded-md border bg-white px-2 text-[13px]'

export default function ClassRelations({ classes, relations, onChange }: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState('')
  const active = useRef<HTMLDivElement>(null)
  const prefix = useId()
  useEffect(() => {
    if (open && selected) active.current?.scrollIntoView({ block: 'nearest' })
  }, [open, selected])
  const counts = new Map<string, number>()
  for (const item of classes) counts.set(item.label, (counts.get(item.label) ?? 0) + 1)
  const names = new Map(classes.map(({ id, label }) => [
    id, label && counts.get(label) !== 1 ? label + ' (' + id + ')' : label || id,
  ]))
  const options = Array.from(names, ([id, name]) => <option key={id} value={id}>{name}</option>)
  const typeName = (kind: string) => kinds.some(k => k === kind) ? t('editor.classRelationTypes.' + kind) : kind

  function add() {
    const source = classes[0]?.id
    if (!source) return
    const id = uid()
    onChange([{ id, source, target: classes[1]?.id ?? source, relationType: 'association' }, ...relations])
    setOpen(true)
    setSelected(id)
  }

  function update(id: string, patch: Partial<Omit<Relation, 'id'>>) {
    onChange(relations.map(item => item.id === id ? { ...item, ...patch } : item))
  }

  return (
    <section aria-label={t('editor.classRelations')} className="class-relations rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-1 p-2">
        <button type="button" aria-expanded={open} aria-controls={prefix}
          className="flex min-h-8 items-center gap-1.5 px-1 text-[13px] font-semibold"
          onClick={() => setOpen(!open)}>
          <ChevronDown size={15} className={open ? '' : '-rotate-90'} aria-hidden />
          {t('editor.classRelations')} <span className="item-count">{relations.length}</span>
        </button>
        <button type="button" onClick={add} disabled={!classes.length}
          aria-label={t('editor.classAddRelation')}
          className="flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40">
          <Plus size={14} aria-hidden />
          <span className="max-[350px]:hidden">{t('editor.classAddRelation')}</span>
          <span className="min-[350px]:hidden">{t('editor.add')}</span>
        </button>
      </div>
      <div id={prefix} hidden={!open}>
        {!relations.length && <p className="px-3 pb-3 text-xs text-slate-500">
          {t(classes.length ? 'editor.classNoRelations' : 'editor.classNeeded')}
        </p>}
        {relations.map((rel, index) => {
          const expanded = selected === rel.id
          const title = [names.get(rel.source), rel.sourceMultiplicity, '→', rel.targetMultiplicity, names.get(rel.target)]
            .filter(Boolean).join(' ')
          const type = typeName(rel.relationType)
          return (
            <div key={rel.id} ref={expanded ? active : undefined} data-class-relation={rel.id} className="border-t border-gray-100">
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50"
                aria-expanded={expanded} aria-controls={expanded ? prefix + '-' + index : undefined}
                onClick={() => setSelected(expanded ? '' : rel.id)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium" title={title}>{title}</span>
                  <span className="block truncate text-xs text-slate-500">{type}{rel.label && ' · ' + rel.label}</span>
                </span>
                <ChevronDown aria-hidden size={15} className={expanded ? 'rotate-180' : ''} />
              </button>
              {expanded && <div id={prefix + '-' + index} className="space-y-2 px-3 pb-3">
                <div className="grid min-w-0 grid-cols-2 gap-2">
                  <label className={field}>{t('editor.classSource')}
                    <select className={control} value={rel.source}
                      onChange={e => update(rel.id, { source: e.target.value })}>{options}</select>
                  </label>
                  <label className={field}>{t('editor.classTarget')}
                    <select className={control} value={rel.target}
                      onChange={e => update(rel.id, { target: e.target.value })}>{options}</select>
                  </label>
                  <label className={field}>{t('editor.classSourceMultiplicity')}
                    <input className={control} list={prefix + '-multiplicity'} placeholder={t('editor.classMultiplicityHint', { value: '1' })} value={rel.sourceMultiplicity ?? ''}
                      onChange={e => update(rel.id, { sourceMultiplicity: e.target.value || undefined })} />
                  </label>
                  <label className={field}>{t('editor.classTargetMultiplicity')}
                    <input className={control} list={prefix + '-multiplicity'} placeholder={t('editor.classMultiplicityHint', { value: '0..*' })} value={rel.targetMultiplicity ?? ''}
                      onChange={e => update(rel.id, { targetMultiplicity: e.target.value || undefined })} />
                  </label>
                  <label className={field}>{t('editor.classRelationType')}
                    <select className={control} value={rel.relationType}
                      onChange={e => update(rel.id, { relationType: e.target.value })}>
                      {!kinds.some(kind => kind === rel.relationType) && <option value={rel.relationType}>{type}</option>}
                      {kinds.map(kind => <option key={kind} value={kind}>{typeName(kind)}</option>)}
                    </select>
                  </label>
                  <label className={field}>{t('editor.classRelationLabel')}
                    <input className={control} value={rel.label ?? ''}
                      onChange={e => update(rel.id, { label: e.target.value || undefined })} />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                  <button type="button" className="flex min-h-8 items-center gap-1 text-slate-600 hover:text-[var(--accent)]"
                    onClick={() => update(rel.id, {
                      source: rel.target, target: rel.source,
                      sourceMultiplicity: rel.targetMultiplicity, targetMultiplicity: rel.sourceMultiplicity,
                    })}>
                    <ArrowLeftRight aria-hidden size={14} />{t('editor.classSwapEnds')}
                  </button>
                  <button type="button" className="flex min-h-8 items-center gap-1 text-red-600"
                    onClick={() => { onChange(relations.filter(item => item.id !== rel.id)); setSelected('') }}>
                    <Trash2 aria-hidden size={14} />{t('editor.classDeleteRelation')}
                  </button>
                </div>
              </div>}
            </div>
          )
        })}
      </div>
      <datalist id={prefix + '-multiplicity'}>
        {['1', '0..1', '0..*', '1..*', '*'].map(value => <option key={value} value={value} />)}
      </datalist>
    </section>
  )
}
