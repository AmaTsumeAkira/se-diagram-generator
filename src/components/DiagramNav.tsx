import { useTranslation } from 'react-i18next'
import {
  Box, Boxes, CircleUserRound, Database, GitFork, Group, Network, Orbit,
  Settings2, Workflow, type LucideIcon,
} from 'lucide-react'
import type { DiagramType } from '../types/diagram'
import { TAB_KEYS } from '../utils/configSerialize'

const icons: Record<DiagramType, LucideIcon> = {
  usecase: CircleUserRound, structure: Network, flowchart: Workflow,
  entity: Orbit, er: Database, sequence: Group, class: Box, activity: GitFork, deployment: Boxes,
}

interface Props {
  mobile: boolean
  active: DiagramType
  onChange: (type: DiagramType) => void
  onSettings: () => void
}

/** Vertical diagram switcher on desktop, horizontal strip when editing on a phone. */
export default function DiagramNav({ active, mobile, onChange, onSettings }: Props) {
  const { t } = useTranslation()
  return (
    <div className="diagram-rail">
      <nav aria-label={t('toolbar.diagramTypes')} role="tablist"
        aria-orientation={mobile ? 'horizontal' : 'vertical'}
        onKeyDown={event => {
          const current = TAB_KEYS.indexOf(active)
          const index = ({
            ArrowDown: current + 1, ArrowRight: current + 1, ArrowUp: current - 1,
            ArrowLeft: current - 1, Home: 0, End: TAB_KEYS.length - 1,
          } as Record<string, number>)[event.key]
          if (index === undefined) return
          event.preventDefault()
          const next = (index + TAB_KEYS.length) % TAB_KEYS.length
          event.currentTarget.querySelectorAll('button')[next].focus()
          onChange(TAB_KEYS[next])
        }}>
        {TAB_KEYS.map(key => {
          const Icon = icons[key]
          return (
            <button key={key} type="button" role="tab" id={'diagram-' + key}
              aria-selected={active === key} aria-controls="diagram-workspace"
              tabIndex={active === key ? 0 : -1}
              onClick={e => {
                e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                onChange(key)
              }}>
              <Icon aria-hidden size={21} strokeWidth={active === key ? 2.15 : 1.75} />
              <span>{t(`app.${key}`)}</span>
            </button>
          )
        })}
      </nav>
      <button className="rail-settings" onClick={onSettings}>
        <Settings2 aria-hidden size={20} strokeWidth={1.8} />
        <span>{t('toolbar.settings')}</span>
      </button>
    </div>
  )
}
