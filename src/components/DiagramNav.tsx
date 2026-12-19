import { useTranslation } from 'react-i18next'
import {
  Box, Boxes, CircleUserRound, Database, GitFork, Group, Network, Orbit,
  Settings2, Workflow, type LucideIcon,
} from 'lucide-react'
import type { DiagramType } from '../types/diagram'
import { TAB_KEYS } from '../utils/configSerialize'
import { pagePath } from '../seo/pages'
import { useEffect, useRef } from 'react'

const icons: Record<DiagramType, LucideIcon> = {
  usecase: CircleUserRound, structure: Network, flowchart: Workflow,
  entity: Orbit, er: Database, sequence: Group, class: Box, activity: GitFork, deployment: Boxes,
}

export function DiagramIcon({ type, size = 18 }: { type: DiagramType; size?: number }) {
  const Icon = icons[type]
  return <Icon size={size} strokeWidth={1.8} aria-hidden />
}

interface Props {
  base: string
  mobile: boolean
  active: DiagramType
  onChange: (type: DiagramType) => void
  onSettings: () => void
}

/** Vertical diagram switcher on desktop, horizontal strip when editing on a phone. */
export default function DiagramNav({ active, mobile, base, onChange, onSettings }: Props) {
  const { t } = useTranslation()
  const rail = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = rail.current
    const tab = nav?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!nav || !tab) return
    // Reveal a directly linked tab without scrolling away from a guide anchor.
    const area = nav.getBoundingClientRect(), item = tab.getBoundingClientRect()
    if (mobile) nav.scrollLeft += Math.min(0, item.left - area.left) + Math.max(0, item.right - area.right)
    else nav.scrollTop += Math.min(0, item.top - area.top) + Math.max(0, item.bottom - area.bottom)
  }, [active, mobile])
  return (
    <div className="diagram-rail">
      <nav ref={rail} aria-label={t('toolbar.diagramTypes')} role="tablist"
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
          event.currentTarget.querySelectorAll('a')[next].focus()
          onChange(TAB_KEYS[next])
        }}>
        {TAB_KEYS.map(key => {
          const Icon = icons[key]
          return (
            <a key={key} href={base + pagePath(key)} role="tab" id={'diagram-' + key}
              aria-selected={active === key} aria-controls="diagram-workspace"
              tabIndex={active === key ? 0 : -1}
              onKeyDown={e => {
                if (e.key === ' ') {
                  e.preventDefault()
                  onChange(key)
                }
              }}
              onClick={e => {
                if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
                e.preventDefault()
                onChange(key)
              }}>
              <Icon aria-hidden size={21} strokeWidth={active === key ? 2.15 : 1.75} />
              <span>{t(`app.${key}`)}</span>
            </a>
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
