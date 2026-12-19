import { useTranslation } from 'react-i18next'
import { ClipboardPaste } from 'lucide-react'
import { useEditorInput } from '../../hooks/useEditorDraft'
import { parseQuickLines } from '../../utils/editorInput'
import ModalFrame from './ModalFrame'
import { useDraftReplacement } from './useDraftReplacement'

export default function QuickImport({ title, example, onClose, onImport, replace = false }: {
  title: string; example: string; onClose: () => void
  replace?: boolean
  onImport: (lines: string[][]) => void
}) {
  const { t, i18n } = useTranslation()
  const [text, setText] = useEditorInput('quick', '')
  const confirmReplacement = useDraftReplacement()

  const handleImport = () => {
    const lines = parseQuickLines(text)
    if (!lines) {
      alert(t('import.quickError'))
      return
    }
    if (replace && !confirmReplacement()) return
    setText('')
    onImport(lines)
  }

  const quoteHint = i18n.language.startsWith('en')
    ? 'Use double quotes around names with spaces, e.g. "Property Manager".'
    : '名称中有空格时请加双引号，例如 "Property Manager"。'

  return (
    <ModalFrame title={title} icon={ClipboardPaste} onClose={onClose} subtitle={t('quickImport.hint') + (i18n.language.startsWith('en') ? '. ' : '。') + quoteHint}
      footer={<>
        <button className="dm-button" onClick={() => { setText(''); onClose() }}>{t('editor.cancel')}</button>
        <button className="dm-button dm-primary" onClick={handleImport} disabled={!text.trim()}>{t('quickImport.import')}</button>
      </>}>
      <textarea className="dm-input min-h-36 font-mono text-sm" aria-label={title}
        placeholder={example} value={text} onChange={e => setText(e.target.value)} />
      <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-500">
        {t('quickImport.formatExample')}{example}
      </p>
    </ModalFrame>
  )
}
