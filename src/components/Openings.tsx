import { useState } from 'react'
import { tallyOf } from '../core/digest'
import { closed, type Opening } from '../core/openings'
import { eventName } from '../core/wiki'
import { ROLE_LABEL, shortDate } from '../core/scout'
import { Portrait } from './Portrait'

type Props = {
  name: string
  /** The report is the coach's own team's. */
  self: boolean
  own: Opening[]
  faced: Opening[]
  series: number
  until: string
  onOpen: (opening: Opening) => void
}

const SHOWN = 8

/**
 * Every draft since Fearless began that started with a player one ban phase from empty: a team's own players, and the
 * players across from it. A row opens that game on the board.
 */
export function Openings({ name, self, own, faced, series, until, onOpen }: Props) {
  // a coach reads the chances their own team had, and an opponent's weak spots
  const [side, setSide] = useState<'own' | 'faced'>(self ? 'faced' : 'own')
  const [all, setAll] = useState(false)
  const list = side === 'own' ? own : faced
  const t = tallyOf(list)
  const rows = all ? list : list.slice(0, SHOWN)
  const who = self ? 'You' : name
  return (
    <section className="scout-block" aria-labelledby="openings-title">
      <div className="scout-block-head">
        <div>
          <h2 id="openings-title">Openings</h2>
          <p className="hint">Drafts that started with an established player on three proven champions or fewer, one ban phase from empty. {series} Fearless series, 1 July 2025 to {shortDate(until)}.</p>
        </div>
        <div className="roles" role="group" aria-label="Whose players ran dry">
          <button type="button" aria-pressed={side === 'own'} className={side === 'own' ? 'is-on' : ''} onClick={() => { setSide('own'); setAll(false) }}>{self ? 'Your players' : `${name}'s players`} · {own.length}</button>
          <button type="button" aria-pressed={side === 'faced'} className={side === 'faced' ? 'is-on' : ''} onClick={() => { setSide('faced'); setAll(false) }}>Players across from {self ? 'you' : 'them'} · {faced.length}</button>
        </div>
      </div>
      {list.length === 0
        ? <p className="empty">{side === 'own' ? `No ${self ? 'player of yours' : `${name} player`} has started a Fearless draft this thin.` : `No opponent of ${self ? 'yours' : name} has started a Fearless draft this thin.`}</p>
        : <>
          <p className="openings-sum">
            {side === 'faced'
              ? <><b>{who} had {t.drafts} {t.drafts === 1 ? 'opening' : 'openings'} and left {t.open} of them open.</b> Open: a proven champion was still there when that player's turn to pick came.</>
              : <><b>{name} left {t.drafts} {t.drafts === 1 ? 'opening' : 'openings'} in {t.series} series; opponents left {t.open} of them open.</b> Open: a proven champion was still there when that player's turn to pick came.</>}
          </p>
          <table className="openings">
            <thead><tr><th scope="col">Date</th><th scope="col">Series</th><th scope="col">Player</th><th scope="col">Proven champions left</th><th scope="col">Played</th><th scope="col">{self ? 'You' : name}</th></tr></thead>
            <tbody>
              {rows.map(o => (
                <tr key={`${o.match}|${o.game}|${o.team}`}>
                  <td className="openings-date">{shortDate(o.day)}</td>
                  <td>
                    <button type="button" className="link openings-go" onClick={() => onOpen(o)} aria-label={`Open Game ${o.game} of ${o.other} vs ${o.team}, ${shortDate(o.day)}`}>
                      vs {(side === 'own' ? o.other : o.team).split(' (')[0]}, Game {o.game}
                    </button>
                    <small>{eventName(o.page)}</small>
                  </td>
                  <td><b>{o.player}</b><small>{ROLE_LABEL[o.role]}</small></td>
                  <td>
                    <span className="openings-left">
                      {o.champions.map(c => <Portrait key={c} champion={c} size={30} state={(o.open ? !o.open.includes(c) : o.taken.includes(c)) ? 'banned' : null}
                        label={`${c}${o.open ? (o.open.includes(c) ? ', still open at the pick' : ', gone before the pick') : o.taken.includes(c) ? ', banned' : ''}`} />)}
                      <small>{closed(o) ? <b>closed</b> : o.open ? `${o.open.length} still open` : `${o.taken.length} banned`}</small>
                    </span>
                  </td>
                  <td><span className="openings-left"><Portrait champion={o.picked} size={30} decorative /><small>{o.picked}</small></span></td>
                  <td className={(side === 'faced') === o.otherWon ? 'is-won' : ''}>{(side === 'faced') === o.otherWon ? 'won' : 'lost'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length > SHOWN && !all && <button type="button" className="link" onClick={() => setAll(true)}>Show all {list.length}</button>}
          <p className="hint">Across every league, 86% are still open in Games 3 to 5. Dimmed champions were gone by then. A row opens that game on the board.</p>
        </>}
    </section>
  )
}
