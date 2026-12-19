import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import type { DiagramType } from '../../types/diagram'
import type { ERState } from '../../utils/erEditor'
import type { FlowState } from '../../utils/flowSteps'
import type { TreeNode, EntityState } from '../../utils/hierarchyEditor'
import type { ActivityState } from '../../utils/mermaidActivity'
import type { SequenceState, DeploymentState } from '../../utils/mermaidUml'
import type { ClassState } from '../../utils/umlEditor'
import type { UseCaseState } from '../../utils/useCaseEditor'
import { flowchartToJson } from '../../utils/umlEditor'
import UseCaseEditor from './UseCaseEditor'

export type { SequenceState, DeploymentState } from '../../utils/mermaidUml'
export type { ActivityState } from '../../utils/mermaidActivity'
export type { UseCaseState } from '../../utils/useCaseEditor'
export type { ERState } from '../../utils/erEditor'

export type { TreeNode, EntityState } from '../../utils/hierarchyEditor'
export type { ClassState } from '../../utils/umlEditor'
export type { FlowState } from '../../utils/flowSteps'
export type { DiagramType } from '../../types/diagram'

const StructureEditor = lazy(() => import('./StructureEditor'))
const FlowStepsEditor = lazy(() => import('./FlowStepsEditor'))
const EntityEditor = lazy(() => import('./EntityEditor'))
const EREditor = lazy(() => import('./EREditor'))
const SequenceEditor = lazy(() => import('./SequenceEditor'))
const ClassEditor = lazy(() => import('./ClassEditor'))
const ActivityEditor = lazy(() => import('./ActivityEditor'))
const DeploymentEditor = lazy(() => import('./DeploymentEditor'))

interface Props {
  type: DiagramType
  useCase?: UseCaseState
  /** 功能结构图现在是「森林」：允许多个根并存（原单根假设会把额外根/环丢成白屏） */
  tree?: { roots: TreeNode[] }
  entity?: EntityState
  er?: ERState
  attributeMode?: boolean
  localModel?: boolean
  onLocalModelChange?: (enabled: boolean) => void
  mergeMn?: boolean
  onMergeMnChange?: (enabled: boolean) => void
  sequence?: SequenceState
  classState?: ClassState
  activity?: ActivityState
  deployment?: DeploymentState
  flow?: FlowState
  selectedFlowStep?: string | null
  onSelectFlowStep?: (id: string) => void
  onApply: (json: string, options?: { keepEditorOpen: boolean }) => boolean
}

export default function NodeEditor({ type, useCase, tree, entity, er, attributeMode, localModel, onLocalModelChange, mergeMn, onMergeMnChange, sequence, classState, activity, deployment, flow, selectedFlowStep, onSelectFlowStep, onApply }: Props) {
  const { t } = useTranslation()
  const title = type === 'flowchart' ? 'flowSteps.title' : type === 'er' ? 'toolbar.sqlEditor' : 'toolbar.nodeEditor'
  const hint = type === 'flowchart' ? 'flowSteps.live' : type === 'er' ? 'editor.sqlImportHint' : 'editor.hint'
  return (
    <div className="editor-panel" data-diagram={type}>
      <div className="editor-title">
        <h2>{t(title)}</h2>
        <p>{t(hint)}</p>
      </div>
      <div className="editor-scroll">
        <Suspense fallback={<div role="status" className="py-6 text-center text-sm text-gray-500">{t('toolbar.loading')}</div>}>
          {type === 'usecase' && useCase && <UseCaseEditor state={useCase} onApply={onApply} />}
          {type === 'structure' && tree && <StructureEditor roots={tree.roots} onApply={onApply} />}
          {type === 'entity' && entity && <EntityEditor state={entity} onApply={onApply} />}
          {type === 'er' && <EREditor state={er} onApply={onApply} attributeMode={attributeMode} mergeMn={mergeMn} onMergeMnChange={onMergeMnChange}
            localModel={localModel} onLocalModelChange={onLocalModelChange} />}
          {type === 'sequence' && <SequenceEditor state={sequence} onApply={onApply} />}
          {type === 'class' && <ClassEditor state={classState} onApply={onApply} />}
          {type === 'activity' && <ActivityEditor state={activity} onApply={onApply} />}
          {type === 'deployment' && <DeploymentEditor state={deployment} onApply={onApply} />}
          {type === 'flowchart' && <FlowStepsEditor state={flow ?? { nodes: [], edges: [] }}
            onChange={next => onApply(flowchartToJson(next))} selected={selectedFlowStep} onSelect={onSelectFlowStep} />}
        </Suspense>
      </div>
    </div>
  )
}
