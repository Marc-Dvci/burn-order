import type { Cell, Inputs } from '../core/board'
import { depth, type Order } from '../core/burn'
import { bansWord } from '../core/call'
import { ROLES } from '../core/pack'
import { carriers, EVIDENCE, type Plan } from '../core/plans'
import { mixOf } from '../core/builds'
import { BAN_PHASE, OFF_PROVEN, type PlayerRow } from '../core/players'
import { ROLE_LABEL } from '../core/scout'
import { Portrait } from './Portrait'

const EVIDENCE_SHORT = { pro: 'checked on pro games', soloq: 'solo queue', tag: 'champion class' } as const
const games = (n: number) => `${n} stage ${n === 1 ? 'game' : 'games'}`

type PlayerProps = {
  player: PlayerRow
  side: 'us' | 'them'
  team: string
  other: string
  game: number
  now: number
  usual?: number
  /** Put these champions in the ban what-if. */
  onTry?: (champions: string[]) => void
  /** The other team's own record against players this thin. */
  chances?: { drafts: number; open: number } | null
  onChances?: () => void
}

/** One player: what is left, what the series has burned, and whether one ban phase covers it. */
export function PlayerDetail({ player, side, team, other, game, now, usual, onTry, chances, onChances }: PlayerProps) {
  const here = player.games[game - 1]
  const left = here.left
  const gone = player.gone.filter(g => g.game < game)
  const dry = !here.picked && left.length > 0 && left.length <= BAN_PHASE
  return (
    <>
      <p className="eyebrow"><span className={side}>{team}</span> · {ROLE_LABEL[player.role]} · Game {game}</p>
      <h2 id="detail-title">{player.name}</h2>
      <p className="detail-lede">
        {here.picked ? `Locked in on ${here.picked}.`
          : left.length === 0 ? 'No proven champion left: whatever comes next is a first on stage, or close to it.'
            : <><b>{left.length} of {player.proven.length}</b> proven champions {game > now ? 'left today' : 'left'}.{dry ? ` One ban phase from ${other} covers them all.` : ''}</>}
        {usual !== undefined && game > now && ` Usually ${usual} by the start of Game ${game}.`}
      </p>
      {dry && player.established && (
        <p className="detail-worth">When a player this thin ends up off the proven champions, the other team wins {OFF_PROVEN.points} points more often in an even game <span className="muted">(95% interval {OFF_PROVEN.interval[0]} to {OFF_PROVEN.interval[1]}, {OFF_PROVEN.teamGames.toLocaleString('en-US')} team-games since July 2025)</span>.</p>
      )}
      {dry && player.established && chances && chances.drafts > 0 && (
        <p className="detail-worth"><b>{other}</b> started {chances.drafts} {chances.drafts === 1 ? 'draft' : 'drafts'} with an opponent this thin since July 2025. In {chances.open} the player still had a proven champion open when the turn to pick came. <button type="button" className="link inline" onClick={onChances}>See {chances.drafts === 1 ? 'it' : 'each one'}</button></p>
      )}
      {left.length > 0 && (
        <div className="detail-block">
          <h3>Still open</h3>
          <ul className="pool-list">
            {left.slice(0, 12).map(c => <li key={c.champion}><Portrait champion={c.champion} size={40} decorative /><span>{c.champion}<small>{c.stage ? games(c.stage) : 'practice pick'}</small></span></li>)}
          </ul>
          {left.length > 12 && <p className="muted small">and {left.length - 12} more</p>}
        </div>
      )}
      {gone.length > 0 && (
        <div className="detail-block">
          <h3>Burned</h3>
          <span className="need-who">{gone.map(g => <Portrait key={g.champion} champion={g.champion} size={30} state="burned" tag={`G${g.game}`} label={`${g.champion}, played in Game ${g.game}`} />)}</span>
        </div>
      )}
      {onTry && side === 'them' && game === now && dry && <button type="button" className="primary" onClick={() => onTry(left.map(c => c.champion))}>Try banning {left.length === 1 ? 'it' : `all ${left.length}`}</button>}
    </>
  )
}

type PlanProps = {
  plan: Plan
  cell: Cell
  inputs: Inputs
  side: 'us' | 'them'
  team: string
  other: string
  now: number
  usual?: number
  order: Order
  finished: boolean
  onOrder: (game: number, plan: string | null) => void
}

/** One plan in one game: what holds it up, the draft it would use, and the bans that close it. */
export function PlanDetail({ plan, cell, inputs, side, team, other, now, usual, order, finished, onOrder }: PlanProps) {
  const d = depth(cell)
  const filed = order[cell.game] === plan.id
  const mix = cell.open ? mixOf(cell.best) : null
  return (
    <>
      <p className="eyebrow"><span className={side}>{team}</span> · Game {cell.game}</p>
      <h2 id="detail-title">{plan.name}</h2>
      <p className="detail-lede">
        {d === 0 ? 'No draft from proven champions is left for it.' : <>{other} needs <b>{bansWord(d)}</b> to close it{cell.game > now ? ' today' : ''}.</>}
        {usual !== undefined && cell.game > now && ` Usually ${usual === 0 ? 'closed' : usual >= 6 ? 'still more than five' : bansWord(usual)} by the start of Game ${cell.game}.`}
      </p>
      {side === 'us' && cell.game >= now && !(cell.game === now && finished) && (
        filed ? <button type="button" className="ghost" onClick={() => onOrder(cell.game, null)}>Unfile from Game {cell.game}</button>
          : <button type="button" className="primary" onClick={() => onOrder(cell.game, plan.id)}>File for Game {cell.game}</button>
      )}
      {cell.open && cell.bans !== null && (
        <div className="detail-block">
          <h3>The bans that close it</h3>
          <span className="closing">{cell.closing.map(c => <span key={c} className="named"><Portrait champion={c} size={40} state="banned" decorative /><small>{c}</small></span>)}</span>
        </div>
      )}
      <div className="detail-block">
        <h3>What it needs</h3>
        <p className="muted small">{plan.does}</p>
        <ul className="needs">
          {plan.requires.map(req => {
            const who = carriers(req, inputs.candidates)
            return (
              <li key={req.id}>
                <p><b>{req.label}</b>{req.count > 1 ? <span className="need-count"> ×{req.count}</span> : null} <span className={`evidence e-${req.evidence}`} title={EVIDENCE[req.evidence]}>{EVIDENCE_SHORT[req.evidence]}</span></p>
                <span className="need-who">
                  {who.length ? who.slice(0, 9).map(w => <Portrait key={`${w.role}-${w.champion}`} champion={w.champion} size={28} label={`${w.champion}, ${ROLE_LABEL[w.role]}`} />) : <em>No proven champion left</em>}
                  {who.length > 9 && <small>+{who.length - 9}</small>}
                </span>
              </li>
            )
          })}
        </ul>
      </div>
      {cell.open && (
        <div className="detail-block">
          <h3>Most comfortable draft{mix ? ` · ${mix.text}` : ''}</h3>
          <ol className="best-draft">
            {ROLES.map(role => cell.best[role] && (
              <li key={role}><Portrait champion={cell.best[role]!} size={40} decorative /><span><b>{cell.best[role]}</b><small>{inputs.players[role] ?? ROLE_LABEL[role]}</small></span></li>
            ))}
          </ol>
        </div>
      )}
    </>
  )
}
