import type { Field, Five, Intent } from './lineup'
import type { Pack, Role } from './pack'
import { current, isShowcase, nextTurn, showcaseGame, type SeriesState } from './series'

/** What the recorded team locked at this turn, and whether it won that game. */
export type Stage = { roles: Role[]; picks: string[]; won: boolean }

/** Only while the draft on the board still follows the record, and only at our own pick. */
export function onStage(pack: Pack, series: SeriesState, us: string): Stage | null {
  if (!isShowcase(pack, series)) return null
  const game = current(series)
  const real = showcaseGame(pack, series.games.length)
  const turn = nextTurn(series)
  if (!real || real.first !== game.first || turn?.team !== us || turn.kind !== 'pick') return null
  if (!game.actions.every((a, i) => real.draft[i]?.[0] === a.team && real.draft[i][2] === a.champion)) return null
  const picks: string[] = []
  for (let i = game.actions.length; real.draft[i]?.[0] === us && real.draft[i][1] === 'pick'; i++) picks.push(real.draft[i][2])
  const played = Object.values(real.players)
  const roles = picks.map(c => played.find(([team, , champion]) => team === us && champion === c)?.[1])
  if (!picks.length || roles.some(r => !r)) return null
  return { roles: roles as Role[], picks, won: real.winner === us }
}

export const pinsOf = (stage: Stage): Five => Object.fromEntries(stage.roles.map((r, i) => [r, stage.picks[i]]))

/** The smallest change to the coach's plan that lets the recorded picks run: none, then one choice, then both. */
export function nearestPlan(intent: Intent, stage: Stage, legal: (intent: Intent) => boolean): Partial<Intent> | null {
  const pins = { ...intent.pins, ...pinsOf(stage) }
  const changes: Partial<Intent>[] = [{}, { through: 'open' }, { style: 'open', custom: '' }, { through: 'open', style: 'open', custom: '' }]
  const change = changes.find(c => legal({ ...intent, ...c, pins }))
  return change ? { ...change, pins } : null
}

/** Why the call ranks another pick first: the stage games each player has on both. */
export function experience(field: Field, stage: Stage, call: Five) {
  return stage.roles.flatMap((role, i) => {
    const games = (c?: string) => field.lists[role].find(o => o.c === c)?.stage
    const mine = games(stage.picks[i]), other = games(call[role])
    return mine === undefined || other === undefined || call[role] === stage.picks[i] ? []
      : [{ role, picked: stage.picks[i], games: mine, call: call[role]!, callGames: other }]
  })
}
