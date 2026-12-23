import { wanted } from '../core/advice'
import { solve } from '../core/lineup'
import { liveOption, type Projection } from '../core/liveAdvice'
import type { Pack } from '../core/pack'
import { banCall, planCall } from '../core/call'
import type { Constraint } from '../core/constraints'
import { banEffects } from '../core/openers'
import { BAN_PHASE, playersOver, type DryPlayer } from '../core/players'
import { fearlessShift, longDate, percent, repeatedBans, ROLE_LABEL } from '../core/scout'
import { burned, current, otherTeam, unavailable, wins, type SeriesState } from '../core/series'
import type { Outlook } from '../core/simulate'
import { Portrait } from './Portrait'
import { ourBansLeft } from '../core/advice'
import { bansAgainst } from '../core/board'
import { depth, depthText, type BurnStep } from '../core/burn'
import { ROLES } from '../core/pack'
import type { Plan } from '../core/plans'
import { PRODUCT } from './Brand'
import { Tactics, type Live } from './Tactics'

type Props = { pack: Pack; series: SeriesState; us: string; outlook: Outlook | null; plans: Plan[]; steps: BurnStep[]; notes: string; bans: string[]; dry: DryPlayer | null; limits: readonly Constraint[]; proven: number }

/** One printable page for the next game: what is gone, what they want with one option each, who runs thin. */
export function BriefView({ pack, series, us, outlook, plans, steps, notes, bans: set, dry, limits, proven, live, choice }: Props & { live?: Live; choice: Projection }) {
  const them = otherTeam(series, us)
  const name = (team: string) => pack.memory.teams[team]?.name ?? team
  const game = current(series)
  const gone = unavailable(series)
  const lockouts = [...burned(series).entries()]
  const score = wins(series)
  const scout = pack.scout[them]
  const side = game.blue === them ? 'blue' : 'red'
  const macro = scout?.macro?.[side]
  const now = series.games.length
  const rows = { [us]: playersOver(pack, series, us, limits, proven), [them]: playersOver(pack, series, them, [], proven) }
  const thin = (team: string) => rows[team].filter(r => !r.games[now - 1].picked).sort((a, b) => a.games[now - 1].left.length - b.games[now - 1].left.length).slice(0, 3)
  const left = game.winner ? 0 : ourBansLeft(series, us).length
  const invalidBans = left > 0 && set.length > 0 && (set.length > left || set.some(c => choice.skipped?.includes(c) || (live && Object.values(live.line.best).includes(c))) || !solve(choice.field, set).count)
  const ban = left && !invalidBans ? banCall({ other: name(them), game: now, rows: rows[them], dry, best: set.length ? banEffects(pack, series, them, set, plans) : null, typicalLeft: live ? undefined : outlook?.typicalLeft?.[them], short: id => plans.find(p => p.id === id)?.short ?? id }) : null
  const play = steps.some(st => st.plan) ? planCall(steps, name(them)) : null
  const bans = scout ? repeatedBans(scout, 60).filter(b => !gone.has(b.champion)).slice(0, 5) : []
  const filed = live && !live.line.count ? [] : steps.filter(st => st.plan && st.cell)
  const want = outlook ? wanted(pack, series, outlook, us, filed.length ? 6 : 8) : null
  const closers = bansAgainst(pack, series, them, game.winner ? 5 : ourBansLeft(series, us).length, plans, 2)
  const short = (id: string) => plans.find(p => p.id === id)?.short ?? id
  const later = scout ? fearlessShift(scout, 12).late.filter(r => !gone.has(r.champion)).slice(0, 5) : []
  const games = (n: number) => `${n} ${n === 1 ? 'game' : 'games'}`
  return (
    <article className="brief" aria-label="Brief">
      <div className="brief-actions">
        <button type="button" className="primary" onClick={() => window.print()}>Print or save as PDF</button>
      </div>
      <header>
        <p className="eyebrow">Game {series.games.length} brief · data to {longDate(pack.asOf)}</p>
        <h1>{name(us)} {score[us]}–{score[them]} {name(them)}</h1>
        <p>{name(game.first)} drafts first · {name(game.blue)} on blue · {lockouts.length} champions burned</p>
      </header>
      {live && <Tactics live={live} next={choice.options?.[0]?.picks} />}
      {invalidBans && <p>Review the trial bans on the Plan board before using this brief. They conflict with the current draft.</p>}
      {(ban || (play && !live)) && (
        <section className="brief-call">
          {ban && <p><b>{want?.next === 'pick' && ban.champions.length > 0 && 'Next ban phase · '}{ban.headline}</b> {ban.reason}</p>}
          {play && !live && <p><b>{play.headline}</b> {play.reason}</p>}
        </section>
      )}
      {lockouts.length > 0 && (
        <section>
          <h2>Burned</h2>
          <p className="brief-burned">{lockouts.map(([c, g]) => <span key={c}><Portrait champion={c} size={20} state="burned" decorative />{c} <small>G{g}</small></span>)}</p>
        </section>
      )}
      {filed.length > 0 && (
        <section>
          <h2>{live ? 'Later games after this five' : 'Burn order'} · bans {name(them)} needs to close each</h2>
          <table className="brief-wants brief-burn">
            <tbody>
              {filed.map(st => (
                <tr key={st.game}>
                  <th scope="row">Game {st.game}</th>
                  <td><b>{st.plan!.short}</b></td>
                  <td>{depth(st.cell) === 0 ? 'no draft left' : `${depthText(depth(st.cell))} bans`}</td>
                  <td>{ROLES.map(r => st.cell!.best[r]).filter(Boolean).join(' · ')}</td>
                  <td>{st.costs[0] ? `takes ${st.costs[0].champions.join(', ') || 'champions'} from G${st.costs[0].game}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <section>
        <h2>What {name(them)} wants{want?.next ? ` · your next action is a ${want.next}` : ''}</h2>
        {want ? (
          <table className="brief-wants">
            <thead>
              <tr><th scope="col">Champion</th><th scope="col">Their player</th><th scope="col">This game</th><th scope="col">Series</th><th scope="col">Option</th></tr>
            </thead>
            <tbody>
              {want.rows.map(w => {
                const option = liveOption(w, want.next, want.slots, choice)
                return (
                  <tr key={w.champion}>
                    <th scope="row">{w.champion}</th>
                    <td>{w.theirs ? `${w.theirs.player}, ${games(w.theirs.games)}` : 'not in their pools'}</td>
                    <td>{percent(w.thisGame)}</td>
                    <td>{percent(w.restOfSeries)}</td>
                    <td><b>{option.label}</b>{(option.kind === 'take' || option.kind === 'ban or take') && w.ours ? ` · ${w.ours.player}, ${games(w.ours.games)}` : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : <p>Playing out the rest of the series…</p>}
      </section>
      <div className="brief-columns">
        <section>
          <h2>Their repeated bans, still open</h2>
          {scout && <ol>{bans.map(b => <li key={b.champion}><b>{b.champion}</b> {b.n} of {b.games}</li>)}</ol>}
        </section>
        {scout && (
          <section>
            <h2>What they turn to in Games 3 to 5, still open</h2>
            {later.length
              ? <ol>{later.map(r => <li key={r.champion}><b>{r.champion}</b> {r.g3.hits} of {r.g3.total} in G3+, {r.g1.hits} of {r.g1.total} in G1</li>)}</ol>
              : <p>No late-series pick of theirs is still available.</p>}
          </section>
        )}
        {closers.length > 0 && (
          <section>
            <h2>Bans that close their plans</h2>
            <ol>{closers.map(c => <li key={c.champions.join()}><b>{c.champions.join(' + ')}</b> closes {c.closes.length >= plans.length - 1 ? 'every plan they have left' : c.closes.map(short).join(', ')}</li>)}</ol>
          </section>
        )}
        {notes.trim() && (
          <section>
            <h2>Notes</h2>
            <p className="brief-notes">{notes.trim()}</p>
          </section>
        )}
        <section>
          <h2>Who runs thin</h2>
          {[them, us].map(team => (
            <ol key={team} className="brief-thin">
              {thin(team).map(row => <li key={row.role}><b>{row.name}</b> ({name(team)}, {ROLE_LABEL[row.role]}) {row.games[now - 1].left.length} of {row.proven.length} proven left{row.games[now - 1].left.length <= BAN_PHASE ? `: ${row.games[now - 1].left.map(c => c.champion).join(', ')}` : ''}</li>)}
            </ol>
          ))}
        </section>
        {macro && (
          <section>
            <h2>On {side} side, first 15 minutes</h2>
            <ol>
              <li>Jungler starts top side <b>{macro.startSide.top ?? 0}</b>, bot side <b>{macro.startSide.bot ?? 0}</b> of {macro.games}</li>
              <li>First scuttle top <b>{macro.scuttle.top ?? 0}</b>, bot <b>{macro.scuttle.bot ?? 0}</b></li>
              <li>First epic monster theirs in <b>{macro.firstObjectiveOurs}</b> of {macro.games}</li>
              <li>First blood theirs in <b>{macro.firstBlood}</b> of {macro.games}</li>
            </ol>
          </section>
        )}
      </div>
      <footer>{PRODUCT} · {pack.source.provider === 'GRID' ? 'GRID official match data' : 'Leaguepedia drafts (CC BY-SA 3.0)'}, {pack.source.games.toLocaleString('en-US')} games before {longDate(pack.asOf)}</footer>
    </article>
  )
}
