import type { KeyboardEvent } from 'react'
import { tier, type Cell } from '../core/board'
import { depth, type Order } from '../core/burn'
import type { Plan } from '../core/plans'
import { BAN_PHASE, type PlayerRow } from '../core/players'
import { percent, ROLE_LABEL } from '../core/scout'

export type Selection = { side: 'us' | 'them'; kind: 'player' | 'plan'; row: number; game: number }
type Usual = Record<number, Record<string, number>> | undefined

type Props = {
  side: 'us' | 'them'
  name: string
  other: string
  bestOf: number
  now: number
  players: PlayerRow[]
  plans: Plan[]
  cells: Cell[][]
  /** Where each plan and each player usually stands when a later game starts (the middle simulated finish). */
  usualPlans: Usual
  usualPlayers: Usual
  order: Order
  /** For our side: the bans to close each filed plan as the burn order plays it, which is the number the strip shows. */
  filedDepth?: Record<number, number>
  /** How often the team runs each plan at this stage, for a team with drafts on record. */
  runs: Record<string, number> | null
  selection: Selection
  onSelect: (s: Selection) => void
  onFile: (game: number, plan: string) => void
  onEditPools: () => void
}

const bansTier = (d: number) => tier({ open: d > 0, bans: d >= 6 ? null : d })
const leftTier = (n: number) => (n <= 0 ? 'closed' : n <= 2 ? 'thin' : n <= BAN_PHASE ? 'phase' : 'deep')
const bansText = (d: number) => (d <= 0 ? '×' : d >= 6 ? '5+' : String(d))

/**
 * One team across the series: what each player can still be counted on for, and what each plan still
 * takes to close. Played games and today's are exact; games ahead show where the row usually stands by then.
 */
export function TeamBoard(props: Props) {
  const { side, name, other, bestOf, now, players, plans, cells, order, selection } = props
  const games = Array.from({ length: bestOf }, (_, i) => i + 1)
  const when = (game: number) => (game === now ? 'is-now' : game < now ? 'is-past' : 'is-later')
  const on = (kind: Selection['kind'], row: number, game: number) => selection.side === side && selection.kind === kind && selection.row === row && selection.game === game

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (selection.side !== side) return
    if ((e.key === 'f' || e.key === 'F') && side === 'us' && selection.kind === 'plan' && selection.game >= now) {
      props.onFile(selection.game, plans[selection.row].id)
      return
    }
    const step: [number, number] | undefined = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key] as [number, number] | undefined
    if (!step) return
    e.preventDefault()
    const rows = players.length + plans.length
    const at = (selection.kind === 'player' ? selection.row : players.length + selection.row) + step[0]
    const row = Math.max(0, Math.min(rows - 1, at))
    const next: Selection = { side, kind: row < players.length ? 'player' : 'plan', row: row < players.length ? row : row - players.length, game: Math.max(1, Math.min(bestOf, selection.game + step[1])) }
    const board = e.currentTarget
    props.onSelect(next)
    window.requestAnimationFrame(() => (board.querySelector(`[data-cell="${next.kind}-${next.row}-${next.game}"]`) as HTMLElement | null)?.focus())
  }

  const cellButton = (kind: Selection['kind'], row: number, game: number, text: string, tone: string, label: string, extra?: { filed?: boolean; ran?: boolean }) => {
    const selected = on(kind, row, game)
    return (
      <button type="button" data-cell={`${kind}-${row}-${game}`} className={`cell t-${tone} ${selected ? 'is-selected' : ''} ${extra?.filed ? 'is-filed' : ''}`}
        tabIndex={selected || (selection.side !== side && kind === 'player' && row === 0 && game === now) ? 0 : -1} aria-pressed={selected} aria-label={label}
        onClick={() => props.onSelect({ side, kind, row, game })}>
        {text}{extra?.ran && <span className="ran-dot" aria-hidden />}
      </button>
    )
  }

  const head = (title: string, first: boolean) => (
    <thead>
      <tr>
        <th scope="col">{title}</th>
        {side === 'them' && props.runs && <th scope="col" className="runs">{first ? '' : 'Runs'}</th>}
        {games.map(g => (
          <th key={g} scope="col" className={when(g)}>
            {first ? <>G{g}{g > now && <small>usual</small>}</> : side === 'us' && order[g] ? <small className="filed-mark">{plans.find(p => p.id === order[g])?.short}</small> : <span className="sr-only">Game {g}</span>}
          </th>
        ))}
      </tr>
    </thead>
  )

  return (
    <div className={`team-board is-${side}`} onKeyDown={move}>
      <header className="team-board-head">
        <h3 className={side}>{name}</h3>
        <button type="button" className="link small" onClick={props.onEditPools}>Edit pools</button>
      </header>
      <div className="team-board-scroll">
        <table className="grid-table players">
          <caption className="sr-only">{name}: proven champions each player has left, by game</caption>
          {head('Proven champions left', true)}
          <tbody>
            {players.map((p, i) => (
              <tr key={p.role}>
                <th scope="row"><span className="role-tag">{ROLE_LABEL[p.role]}</span> {p.name}</th>
                {side === 'them' && props.runs && <td className="runs" />}
                {p.games.map(g => {
                  const usual = g.game > now ? props.usualPlayers?.[g.game]?.[p.role] : undefined
                  const n = usual ?? g.left.length
                  const label = g.picked ? `${p.name}, Game ${g.game}: picked ${g.picked}`
                    : `${p.name}, Game ${g.game}: ${usual === undefined ? '' : 'usually '}${n} proven champion${n === 1 ? '' : 's'} left`
                  return <td key={g.game} className={when(g.game)}>{cellButton('player', i, g.game, g.picked ? '✓' : String(n), g.picked ? 'deep' : leftTier(n), label)}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <table className="grid-table plan-board">
          <caption className="sr-only">{name}: bans {other} needs to close each plan, by game</caption>
          {head('Bans to close it', false)}
          <tbody>
            {cells.map((row, i) => (
              <tr key={plans[i].id}>
                <th scope="row">{plans[i].short}</th>
                {side === 'them' && props.runs && <td className="runs" title={`Share of their drafts at this stage of a series that executed the plan`}>{percent(props.runs[plans[i].id] ?? 0)}</td>}
                {row.map(cell => {
                  const usual = cell.game > now ? props.usualPlans?.[cell.game]?.[plans[i].id] : undefined
                  const filed = side === 'us' && order[cell.game] === plans[i].id
                  const planned = filed && cell.game >= now ? props.filedDepth?.[cell.game] : undefined
                  const d = planned ?? usual ?? depth(cell)
                  const state = d === 0 ? 'closed' : d >= 6 ? `${other} would need more than five bans to close it` : `${other} closes it with ${d} ban${d === 1 ? '' : 's'}`
                  return (
                    <td key={cell.game} className={when(cell.game)}>
                      {cellButton('plan', i, cell.game, bansText(d), bansTier(d),
                        `${plans[i].short}, Game ${cell.game}: ${planned !== undefined ? 'in your order ' : usual === undefined ? '' : 'usually '}${state}${cell.ran ? '; ran it' : ''}`,
                        { filed, ran: cell.ran })}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
