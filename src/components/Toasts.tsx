import { useCallback, useEffect, useState } from 'react'

export type Toast = { id: number; text: string; action?: { label: string; run: () => void } }

/** Short confirmations ("Filed pick for Game 4"), read out by screen readers, gone after a few seconds. */
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((text: string, action?: Toast['action']) => {
    setToasts(list => [...list.slice(-2), { id: Date.now() + Math.random(), text, action }])
  }, [])
  const dismiss = useCallback((id: number) => setToasts(list => list.filter(t => t.id !== id)), [])
  return { toasts, push, dismiss }
}

export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map(t => <ToastItem key={t.id} toast={t} dismiss={dismiss} />)}
    </div>
  )
}

function ToastItem({ toast, dismiss }: { toast: Toast; dismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(toast.id), toast.action ? 7000 : 3800)
    return () => window.clearTimeout(timer)
  }, [toast, dismiss])
  return (
    <p className="toast">
      <span>{toast.text}</span>
      {toast.action && <button type="button" className="link" onClick={() => { toast.action!.run(); dismiss(toast.id) }}>{toast.action.label}</button>}
    </p>
  )
}
