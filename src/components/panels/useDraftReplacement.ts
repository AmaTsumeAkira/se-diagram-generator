import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { EditorDraftContext } from '../../hooks/useEditorDraft'

/** Check the actual drawing draft at click time. Pasted source text alone is not a pending edit. */
export function useDraftReplacement() {
  const scope = useContext(EditorDraftContext)
  const { t } = useTranslation()
  return () => !scope?.store.get(scope.id) || window.confirm(t('workspace.loseDraft'))
}
