import { useContext, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitCompareArrows } from 'lucide-react'
import { ErViewContext } from '../diagrams/erViewContext'
import {
  defaultOptions,
  prepareSqlUpdate,
  type Changes,
  type SqlUpdateSource,
  type UpdateOptions,
} from '../../utils/sqlUpdate'
import ModalFrame from './ModalFrame'

export type UpdateInput = Omit<SqlUpdateSource, 'mode' | 'rendered'>
interface Props {
  source: UpdateInput
  close: () => void
  apply: (result: ReturnType<typeof prepareSqlUpdate>) => void
}

export default function SqlUpdateModal({ source, close, apply }: Props) {
  const { i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const [options, setOptions] = useState(defaultOptions)
  const { mode, rendered } = useContext(ErViewContext)
  const result = useMemo(
    () => prepareSqlUpdate({ ...source, mode, rendered }, options),
    [source, options, mode, rendered]
  )
  const groups: [keyof Changes, string][] = [
    ['added', en ? 'New tables' : '新增表'],
    ['removed', en ? 'Removed tables' : '移除表'],
    ['fields', en ? 'Field changes' : '字段变更'],
    ['links', en ? 'New relationships' : '新增关系'],
    ['dropped', en ? 'Removed relationships' : '移除关系'],
    ['updated', en ? 'Names or cardinalities' : '名称或基数调整'],
  ]
  const switches: [keyof UpdateOptions, string][] = [
    ['positions', en ? 'Keep layout, place new tables only' : '保留布局，仅安放新增表'],
    ['names', en ? 'Keep edited labels' : '保留手改的实体名和关系名'],
    ['manual', en ? 'Keep custom entities and links' : '保留手动添加的实体和关系'],
    ['accepted', (en ? 'Keep valid approved links' : '保留仍有效的已确认关系') + ' (' + result.kept + ')'],
  ]
  const { changes } = result
  const count = Object.values(changes).reduce((n, items) => n + items.length, 0)
  return (
    <ModalFrame
      title={en ? 'Update from SQL' : 'SQL 增量更新'}
      icon={GitCompareArrows}
      onClose={close}
      width={600}
      subtitle={
        en ? 'Only this drawing changes. The update can be undone.' : '仅更新当前图纸，一次撤销可恢复更新前的图。'
      }
      footer={
        <>
          <button className="studio-btn" onClick={close}>
            {en ? 'Cancel' : '取消'}
          </button>
          <button className="studio-btn primary" onClick={() => apply(result)}>
            {en ? 'Apply update' : '应用更新'}
          </button>
        </>
      }
    >
      <div className="schema-review" data-testid="sql-update">
        <div className="schema-switches">
          {switches.map(([key, name]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={options[key]}
                onChange={() => setOptions({ ...options, [key]: !options[key] })}
              />
              {name}
            </label>
          ))}
        </div>
        {(changes.removed.length > 0 || changes.dropped.length > 0) && (
          <p className="studio-warn">
            {en
              ? 'This schema removes items. Supply the full DDL. A renamed table will appear as a removal and addition.'
              : '有表或关系将被移除。请提供完整建表 SQL，物理表改名会按移除和新增处理。'}
          </p>
        )}
        {source.input.warnings.map((w, i) => (
          <p key={i} className="studio-warn">
            {w}
          </p>
        ))}
        {!count && <p>{en ? 'No structural changes.' : '表、字段和关系没有结构变更。'}</p>}
        {groups.map(
          ([key, title]) =>
            changes[key].length > 0 && (
              <details key={key} open={changes[key].length <= 12}>
                <summary>
                  {title} <b>{changes[key].length}</b>
                </summary>
                {changes[key].map((s, i) => (
                  <div key={i}>{s}</div>
                ))}
              </details>
            )
        )}
      </div>
    </ModalFrame>
  )
}
