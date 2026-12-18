import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export default function ApplyBar({ onApply, label, disabled }: { onApply: () => void; label?: string; disabled?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="apply-bar">
      <button className="editor-apply" type="button" onClick={onApply} disabled={disabled}>
        <Check size={16} aria-hidden />{label ?? t('editor.apply')}
      </button>
    </div>
  )
}
