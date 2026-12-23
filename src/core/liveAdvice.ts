import { optionFor, type Option, type Slots, type Want } from './advice'
import { solve, type Field, type Line } from './lineup'
import type { Kind } from './pack'

export type Projection = { field: Field; line: Line; skipped?: string[]; options?: { picks: string[] }[] }

// The opponent can still want a champion that our coach has vetoed, pinned or
// reserved. Show that evidence, but only offer actions compatible with our five.
export function liveOption(w: Want, next: Kind | null, slots: Slots, projection: Projection): Option {
  const { field, line, skipped } = projection
  if (!next) return { kind: 'expect', label: 'No action left' }
  if (!line.count) return { kind: 'watch', label: 'Resolve plan first' }
  const c = w.champion
  const takeable = !!(w.takeable && w.ours && slots.picks.length &&
    (line.best[w.ours.role] === c || solve(field, [], { [w.ours.role]: c }).count))
  if (takeable && next === 'pick') {
    const label = projection.options?.[0]?.picks.includes(c) ? 'Next pick'
      : Object.values(line.best).includes(c) ? 'In the five' : 'Alternative pick'
    return { kind: 'take', label }
  }
  const canBan = slots.bans.length && !(next === 'ban' && skipped?.includes(c)) &&
    (!Object.values(line.best).includes(c) || solve(field, [c]).count)
  if (!canBan && takeable && next === 'ban') return { kind: 'take', label: 'Save for slot ' + slots.picks[0] }
  if (!canBan && !takeable && slots.bans.length) return { kind: 'watch', label: 'Leave open' }
  return optionFor({ ...w, takeable }, next, slots)
}
