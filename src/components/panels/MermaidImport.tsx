import { useTranslation } from 'react-i18next'
import { ClipboardPaste } from 'lucide-react'
import { useEditorInput } from '../../hooks/useEditorDraft'
import { parseMermaidInput, type MermaidStates } from '../../utils/mermaidInput'
import { confirmMermaidWarnings } from './mermaidConfirmation'
import ModalFrame from './ModalFrame'
import { useDraftReplacement } from './useDraftReplacement'

type ImportType = Exclude<keyof MermaidStates, 'flowchart'>

const titleKeys = {
  sequence: 'editor.mermaid',
  class: 'editor.mermaidClass',
  activity: 'editor.mermaidActivity',
  deployment: 'editor.mermaidDeployment',
}

export default function MermaidImport<T extends ImportType>({ type, onImport, onClose }: {
  type: T
  onImport: (state: MermaidStates[T]) => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const [text, setText] = useEditorInput('mermaid', '')
  const confirmReplacement = useDraftReplacement()
  const prefix = titleKeys[type]
  const title = t(prefix + 'Title')
  const clearAndClose = () => {
    setText('')
    onClose()
  }
  const handleImport = () => {
    const result = parseMermaidInput(type, text, i18n.language)
    if (!result) {
      alert(t('editor.mermaidError'))
      return
    }
    if (!confirmMermaidWarnings(result.warnings, i18n.language)) return
    if (!confirmReplacement()) return
    onImport(result.state)
    clearAndClose()
  }

  return (
    <ModalFrame title={title} icon={ClipboardPaste} onClose={onClose}
      footer={<>
        <button className="dm-button" onClick={clearAndClose}>{t('quickImport.cancel')}</button>
        <button className="dm-button dm-primary" onClick={handleImport} disabled={!text.trim()}>{t('quickImport.import')}</button>
      </>}>
      <textarea className="dm-input min-h-40 font-mono text-sm" placeholder={t(prefix + 'Placeholder')}
        aria-label={title} value={text} onChange={e => setText(e.target.value)} />
      <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-500">{t(prefix + 'Hint')}</pre>
    </ModalFrame>
  )
}
