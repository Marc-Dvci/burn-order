import { fightCall, jobs, type Field, type Intent, type Line } from '../core/lineup'
import { ROLES } from '../core/pack'
import { mixOf } from '../core/builds'

export type Live = { intent: Intent; field: Field; line: Line }

export function Tactics({ live, next }: { live: Live; next?: string[] }) {
  const { field, intent, line } = live
  if (!line.count) return <p>No complete five fits {field.plan.name}. Review the draft before sending a call.</p>
  const fight = fightCall(field, line)
  const weak = intent.through === 'bot' ? 'Top can give ground while jungle covers bot.' :
    intent.through === 'topside' || intent.through === 'side' ? 'Bot can give ground while jungle covers top.' :
    intent.through === 'mid-jungle' ? 'Push mid before contesting river.' :
    intent.through === 'jungle' ? 'Cover jungle entrances before the next camp rotation.' :
    intent.through === 'dual' ? 'Set up both carries before committing to an objective.' : ''
  return <section className="tactics">
    <h2>{next?.length ? 'Pick ' + next.join(' + ') : field.locks.length === 5 ? 'Execution brief' : 'Projected five'} · {field.plan.name}</h2>
    <p>{ROLES.map(r => [line.best[r], ...jobs(field, r, line.best[r]!)].join(' / ')).join('  ·  ')}</p>
    <p>{mixOf(line.best)?.text}{fight && ' · ' + fight}</p>
    <p>{intent.instruction.trim() || [weak, 'Contest with priority in both adjacent lanes. Otherwise trade across the map.'].filter(Boolean).join(' ')}</p>
  </section>
}
