import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export type TourView = 'plan' | 'draft' | 'scout' | 'brief'
type Stop = { view: TourView; target: string; title: string; body: string }

const STOPS: Stop[] = [
  { view: 'plan', target: '.call', title: 'Start with the call',
    body: 'Two answers before any number: what to ban, and which plan to play. Here FlyQuest’s support is down to three proven champions, so one ban phase covers them all.' },
  { view: 'plan', target: '.team-board.is-them .players', title: 'Whose pool runs dry',
    body: 'Fearless empties one player at a time. Each number is the proven champions a player has left; games ahead show where they usually stand by then. Click any cell to see the champions behind it.' },
  { view: 'plan', target: '.burn', title: 'Spend your plans in order',
    body: 'Your own picks burn too. One plan per game: each game counts your earlier drafts as gone and says what a draft takes from a later one. Change any of them and the rest follows.' },
  { view: 'plan', target: '.whatif', title: 'Try a ban',
    body: 'Click champions in and out. The table shows what each of their plans still takes to close, and how many of its drafts are gone.' },
  { view: 'draft', target: '.col-next', title: 'Draft with it',
    body: 'On your turn, your best bans or picks with the reason for each. On theirs, what they are likely to do. “Play the real ban” replays the series as it happened.' },
  { view: 'scout', target: '.scout-answers', title: 'Scout any team',
    body: 'What a team repeats, what changes from Game 3 on, and who runs dry. Further down, Openings lists every draft that started with a player this thin, and opens each one on the board.' },
  { view: 'brief', target: '.brief', title: 'Take one page to the stage',
    body: 'The call, the order and the pools on a single A4 page. Press L to open any of 6,866 series as of its own morning, or N to plan any matchup of 512 teams with today’s line-ups.' },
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
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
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
      <p><b>Burn Order</b> tells a coaching staff whose champion pool runs dry in a Fearless series, what to ban, and which game plan to keep.</p>
      <button type="button" className="primary" onClick={onTour}>One-minute tour</button>
      <button type="button" className="ghost" onClick={onLoad}>Load any series</button>
      <button type="button" className="link" onClick={onDismiss}>Not now</button>
    </div>
  )
}
