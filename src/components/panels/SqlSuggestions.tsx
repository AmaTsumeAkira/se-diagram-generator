import { useTranslation } from 'react-i18next'
import type { InferredRelationship } from '../../utils/sqlInference'

interface Props {
  items: InferredRelationship[]
  disabled: boolean
  selected: Set<string>
  onSelect: (ids: Set<string>) => void
  onDismiss: () => void
}

/** No inferred key becomes a relationship until it is explicitly selected. */
export default function SqlSuggestions({ items, disabled, selected, onSelect, onDismiss }: Props) {
  const { t, i18n } = useTranslation()
  const all = selected.size === items.length
  return (
    <fieldset className="er-suggestions" disabled={disabled}>
      <legend>{t('editor.inferredTitle', { count: items.length })}</legend>
      <div className="er-row">
        <p>{t('editor.inferredHint')}</p>
        <button type="button" className="er-action"
          onClick={() => onSelect(new Set(all ? [] : items.map(item => item.id)))}>
          {t(all ? 'editor.inferredClear' : 'editor.inferredAll')}
        </button>
      </div>
      <div className="er-suggestions-list">
        {items.map(item => (
          <label key={item.id}>
            <input type="checkbox" checked={selected.has(item.id)} onChange={e => {
              const next = new Set(selected)
              if (e.target.checked) next.add(item.id)
              else next.delete(item.id)
              onSelect(next)
            }} />
            <span>
              <code>{item.parentTable}.{item.refColumn} → {item.childTable}.{item.column}</code>
              <span>{item.label} · {item.cardinality} · {t(item.confidence === 'high' ? 'editor.inferredHigh' : 'editor.inferredMedium')}</span>
              <small>{i18n.resolvedLanguage === 'en' ? item.reasonEn : item.reason}</small>
            </span>
          </label>
        ))}
      </div>
      <button type="button" className="er-action" onClick={onDismiss}>{t('editor.inferredSkip')}</button>
    </fieldset>
  )
}
