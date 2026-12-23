import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export type TourView = 'plan' | 'draft' | 'scout' | 'brief'
type Stop = { view: TourView; target: string; title: string; body: string }

const STOPS: Stop[] = [
  { view: 'draft', target: '.desk-tools', title: 'Change the game plan',
    body: 'Set Play through to Mid + jungle. Watch the picks change. Choose Catch under How we win to see who can start a fight and who can follow up.' },
  { view: 'draft', target: '.five-lines', title: 'Check in with your players',
    body: 'Open your top laner, choose Play a tank and confirm. A preference changes the ranking. A veto rules a champion out. Select a champion to see how it fits.' },
  { view: 'draft', target: '.draft-call', title: 'Swipe for another pick',
    body: 'Swipe a champion left or press Replace to see another legal five. Pin one player’s champion to keep it. Only a lock records your pick.' },
  { view: 'draft', target: '.response', title: 'Test their reply',
    body: 'Select a reply to play both sides. A denial test deliberately takes a champion you wanted. Undo reverses the sequence.' },
  { view: 'plan', target: '.burn', title: 'Plan across games',
    body: 'Fearless removes each pick for the rest of the series. File a plan for a later game to see what your earlier picks cost.' },
  { view: 'scout', target: '.scout-answers', title: 'Scout any team',
    body: 'See the opponent’s habits and replay an opening from its point in time.' },
  { view: 'brief', target: '.brief', title: 'Take one page to the stage',
    body: 'Bring the call, the game plan and the pools. Your players’ original words stay off the sheet.' },
]

type Props = { open: boolean; onView: (view: TourView) => void; onClose: () => void }

/** A walk through the real app: each stop opens its view, marks the part it talks about and leaves everything usable. */
export function Tour({ open, onView, onClose }: Props) {
  const [at, setAt] = useState(0)
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const stop = STOPS[at]
  useEffect(() => { if (open) { setAt(0); onView(STOPS[0].view) } }, [open, onView])
  useLayoutEffect(() => {
    if (!open) return
    let frame = 0
    let shown = false
    const follow = () => {
      const el = document.querySelector<HTMLElement>(stop.target)
      if (el) {
        if (!shown) {
          shown = true
          const top = el.getBoundingClientRect().top + window.scrollY
          window.scrollTo({ top: Math.max(0, top - 96), behavior: 'auto' })
          card.current?.focus({ preventScroll: true })
        }
        const r = el.getBoundingClientRect()
        setBox(b => (b && Math.abs(b.top - r.top) < 0.5 && Math.abs(b.height - r.height) < 0.5 && Math.abs(b.left - r.left) < 0.5 && Math.abs(b.width - r.width) < 0.5 ? b : { top: r.top, left: r.left, width: r.width, height: r.height }))
      }
      frame = window.requestAnimationFrame(follow)
    }
    setBox(null)
    follow()
    return () => window.cancelAnimationFrame(frame)
  }, [open, stop])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  const go = (i: number) => { setAt(i); onView(STOPS[i].view) }
  return (
    <>
      {box && <div className="tour-ring" aria-hidden style={{ top: box.top - 8, left: box.left - 10, width: box.width + 20, height: box.height + 16 }} />}
      <div className="tour" role="region" aria-label="Tour" ref={card} tabIndex={-1}>
        <p className="eyebrow" aria-live="polite">{at + 1} of {STOPS.length}</p>
        <h2>{stop.title}</h2>
        <p>{stop.body}</p>
        <div className="tour-foot">
          <button type="button" className="link" onClick={onClose}>End the tour</button>
          <span className="grow" />
          {at > 0 && <button type="button" className="ghost" onClick={() => go(at - 1)}>Back</button>}
          <button type="button" className="primary" onClick={() => (at === STOPS.length - 1 ? onClose() : go(at + 1))}>{at === STOPS.length - 1 ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </>
  )
}

/** One line for a first visit, out of the way of the work. */
export function Welcome({ onTour, onLoad, onDismiss }: { onTour: () => void; onLoad: () => void; onDismiss: () => void }) {
  return (
    <div className="welcome" role="region" aria-label="First visit">
      <p><b>Call any game plan. The draft adapts.</b><span> Switch Play through to Mid + jungle and watch the next picks change.</span></p>
      <button type="button" className="primary" onClick={onTour}>One-minute tour</button>
      <button type="button" className="ghost" onClick={onLoad}>Load any series</button>
      <button type="button" className="link" aria-label="Not now" onClick={onDismiss}><span>Not now</span></button>
    </div>
  )
}
