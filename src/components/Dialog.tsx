import { useLayoutEffect, useId, useRef, type ReactNode } from 'react'

type Props = {
  open: boolean
  onClose: () => void
  title: string
  /** Shown under the title. */
  lede?: ReactNode
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  className?: string
}

/** A modal on the native <dialog>: focus stays inside, Escape and the backdrop close it. */
export function Dialog({ open, onClose, title, lede, children, footer, wide = false, className = '' }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      d.querySelector<HTMLElement>('[data-initial-focus]')?.focus({ preventScroll: true })
    }
    // Close before React detaches a conditional dialog so the browser restores
    // focus to its opener, including on Escape and a successful selection.
    return () => { if (d.open) d.close() }
  }, [open])
  return (
    <dialog ref={ref} className={`dialog ${wide ? 'is-wide' : ''} ${className}`} aria-labelledby={`${id}-title`}
      onCancel={e => { e.preventDefault(); onClose() }}
      onClick={e => { if (e.target === ref.current) onClose() }}>
      {open && (
        <div className="dialog-body">
          <header className="dialog-head">
            <h2 id={`${id}-title`}>{title}</h2>
            {lede && <p className="dialog-lede">{lede}</p>}
            <button type="button" className="dialog-x" onClick={onClose} aria-label="Close">×</button>
          </header>
          <div className="dialog-main">{children}</div>
          {footer && <footer className="dialog-foot">{footer}</footer>}
        </div>
      )}
    </dialog>
  )
}
