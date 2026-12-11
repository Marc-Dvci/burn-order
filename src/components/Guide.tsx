import { useState } from 'react'
import { Dialog } from './Dialog'

const STEPS = [
  {
    title: 'Read the board',
    body: 'Rows are game plans, columns are the games of the series. Each number is how many bans the other team needs to take that plan away from your five players. Red cells close with one or two bans: one ban phase is enough.',
    figure: ['5+', '4', '3', '1'],
  },
  {
    title: 'Spend your plans in order',
    body: 'Under hard Fearless your own picks burn too. File a plan for each game in the burn order and every later game is counted with your earlier drafts gone. Burn Order steers each draft away from champions a later plan needs, or suggests the whole order.',
    figure: ['G1', 'G2', 'G3', 'G4', 'G5'],
  },
  {
    title: 'Tell it what your players will play',
    body: 'Type limits the way you say them: “Thanatos: melee only”, “mid: no assassins”, “save Azir for Game 5”. Add practice picks or drop champions in the pools. Every number follows.',
    figure: ['melee only', 'save Azir'],
  },
  {
    title: 'Draft with the plan in view',
    body: 'In the Draft view the filed plan is followed live: which ban would close it and which pick to take now so it cannot be banned away. Ctrl+K finds any view, team, plan or action; ? lists the shortcuts.',
    figure: ['Ctrl', 'K'],
  },
]

/** Four short steps on first visit, reopened from the palette or the help button. */
export function Guide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0)
  const s = STEPS[step]
  const last = step === STEPS.length - 1
  return (
    <Dialog open={open} onClose={() => { setStep(0); onClose() }} title={`${step + 1} of ${STEPS.length} · ${s.title}`}
      footer={<>
        <span className="guide-dots" aria-hidden>{STEPS.map((_, i) => <i key={i} className={i === step ? 'is-on' : ''} />)}</span>
        <span className="grow" />
        {step > 0 && <button type="button" className="ghost" onClick={() => setStep(step - 1)}>Back</button>}
        <button type="button" className="primary" onClick={() => (last ? (setStep(0), onClose()) : setStep(step + 1))}>{last ? 'Start' : 'Next'}</button>
      </>}>
      <div className="guide">
        <p className="guide-figure" aria-hidden>{s.figure.map((f, i) => <span key={f} className={`gf gf-${i}`}>{f}</span>)}</p>
        <p>{s.body}</p>
      </div>
    </Dialog>
  )
}

export const SHORTCUTS: [string, string][] = [
  ['Ctrl K', 'Command palette: views, teams, plans, champions, actions'],
  ['1 2 3 4', 'Plan, Draft, Scout, Brief'],
  ['←↑→↓', 'Move between cells of the plan board'],
  ['F', 'File the selected plan for its game'],
  ['/', 'Find a champion in the draft'],
  ['Enter', 'Commit the first champion found'],
  ['Ctrl Z / Ctrl Y', 'Undo and redo a draft action'],
  ['N', 'New series'],
  ['S', 'Suggest a burn order'],
  ['?', 'This list'],
]

export function Shortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts">
      <dl className="shortcuts">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k}><dt>{k.split(' ').map((x, i) => (x === '/' && k.length > 1 ? <span key={i}> / </span> : <kbd key={i}>{x}</kbd>))}</dt><dd>{v}</dd></div>
        ))}
      </dl>
    </Dialog>
  )
}
