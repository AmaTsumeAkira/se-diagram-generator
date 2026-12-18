import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { X, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import './modal.css'

interface Props {
  open?: boolean
  title: string
  icon: LucideIcon
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
  subtitle?: string
  className?: string
  bodyClassName?: string
}

export default function ModalFrame({
  open = true, title, icon: Icon, onClose, children, footer, width = 520, subtitle, className = '', bodyClassName = '',
}: Props) {
  const { i18n } = useTranslation()
  const close = i18n.language.startsWith('en') ? 'Close' : '关闭'
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  // Native modal dialogs contain tab navigation, make the background inert and
  // restore focus to the opener when closed.
  useLayoutEffect(() => {
    if (!open) return
    const dialog = dialogRef.current!
    // Menu actions hide their own button before opening the dialog.
    const menu = document.activeElement?.closest('details:not([open])')
    menu?.querySelector('summary')?.focus({ preventScroll: true })
    dialog.showModal()
    headingRef.current?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [open])

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className={`diagram-modal ${className}`} style={{ width }}
      onCancel={onClose} onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      <header className="dm-heading">
        <span className="dm-symbol"><Icon size={19} strokeWidth={1.8} aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
          {subtitle && <p className="dm-caption">{subtitle}</p>}
        </div>
        <button type="button" className="dm-icon-button" onClick={onClose}
          title={close} aria-label={close}>
          <X size={19} aria-hidden />
        </button>
      </header>
      <div className={`dm-body ${bodyClassName}`}>{children}</div>
      {footer && <footer className="dm-footer">{footer}</footer>}
    </dialog>
  )
}
