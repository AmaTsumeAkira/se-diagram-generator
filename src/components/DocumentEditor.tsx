import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { ComponentProps } from 'react'
import { EditorDraftContext } from '../hooks/useEditorDraft'
import type { DiagramConfig, DiagramType } from '../types/diagram'
import { configToUseCaseState } from '../utils/useCaseEditor'
import { configToTreeState, configToEntityState } from '../utils/hierarchyEditor'
import { configToSequenceState, configToClassState, configToActivityState, configToDeploymentState, configToFlowState } from '../utils/umlEditor'
import { restoreERForm } from '../utils/erEditor'
import { parseEditorDiagram } from '../utils/editorInput'
import type { EditorScope } from '../workspace/drafts'
import NodeEditor from './panels/NodeEditor'

interface Props extends Omit<ComponentProps<typeof NodeEditor>, 'type'> {
  scope: EditorScope
  config: DiagramConfig
}

function formValues(type: DiagramType, config: DiagramConfig, fields?: Record<string, string>, base?: DiagramConfig) {
  switch (type) {
    case 'usecase': return { useCase: configToUseCaseState(config) }
    case 'structure': return { tree: configToTreeState(config) }
    case 'entity': return { entity: configToEntityState(config) }
    case 'flowchart': return { flow: configToFlowState(config) }
    case 'class': return { classState: configToClassState(config) }
    case 'activity': return { activity: configToActivityState(config) }
    case 'deployment': return { deployment: configToDeploymentState(config) }
    case 'sequence': return { sequence: configToSequenceState(config) }
    case 'er': return { er: restoreERForm(config, fields, base) }
  }
}

/** Read the draft only on entry or a committed revision. Feeding each keystroke back as initial
 * would reset caret position and cancel in-flight SQL previews. */
export default function DocumentEditor({ config, scope, ...props }: Props) {
  const { id, type, store, base } = scope
  // An async SQL request can outlive a rename, a copy or a whole editor.
  // Commit through the latest workbench, but only for the revision it started from.
  const applyRef = useRef<{ id: string; base: string; apply: Props['onApply'] } | null>(null)
  const onApply = props.onApply
  useLayoutEffect(() => {
    applyRef.current = { id, base, apply: onApply }
    return () => { applyRef.current = null }
  }, [id, base, onApply])
  const apply = useCallback<Props['onApply']>((json, options) => {
    const current = applyRef.current
    if (!current || current.id !== id || current.base !== base) return false
    return current.apply(json, options)
  }, [id, base])
  const initial = useMemo(() => {
    const draft = store.get(id)
    if (draft) {
      try {
        const saved = draft.base === base ? config : undefined
        return formValues(type, parseEditorDiagram(type, draft.json), draft.fields, saved)
      } catch { /* Preserve the invalid copy and allow discarding it explicitly. */ }
    }
    return formValues(type, config)
  }, [id, type, store, base, config])
  return <EditorDraftContext.Provider value={scope}>
    <NodeEditor type={type} {...props} {...initial} onApply={apply} />
  </EditorDraftContext.Provider>
}
