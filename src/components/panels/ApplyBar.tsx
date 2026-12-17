import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export default function ApplyBar({ onApply }: { onApply: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="apply-bar">
      <button className="editor-apply" type="button" onClick={onApply}>
        <Check size={16} aria-hidden />{t('editor.apply')}
      </button>
    </div>
  )
}
