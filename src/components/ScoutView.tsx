import { useMemo, useState, type ReactNode } from 'react'
import { reportFor, wikiNameOf } from '../core/asof'
import { answers } from '../core/digest'
import type { Drafts } from '../core/drafts'
import { twinOf, type Library, type LibraryTeam } from '../core/library'
import { openingsOf, type Opening } from '../core/openings'
import { ROLES, type Pack, type PlanHabit, type SideMacro } from '../core/pack'
import type { Plan } from '../core/plans'
import { comfortCurve, fearlessShift, longDate, percent, repeatedBans, repeatedPicks, ROLE_LABEL } from '../core/scout'
import { Dialog } from './Dialog'
import { Openings } from './Openings'
import { Portrait } from './Portrait'
import { RiftMap } from './RiftMap'
import { byLeague, TeamPicker } from './TeamPicker'

type Props = {
  pack: Pack
  team: string
  us: string
  them: string
  plans: Plan[]
  drafts: Drafts | null
  library: Library | null
  /** The teams of the series, with the line-ups the app uses for them. */
  teams: readonly LibraryTeam[]
  onTeam: (team: string) => void
  onOpening: (opening: Opening) => void
}

const count = (n: number, of: number) => `${n} of ${of}`

/** A team's report: three answers first, then what repeats, what changes in Games 3 to 5, who ran dry and the first fifteen minutes. */
export function ScoutView({ pack, team, us, them, plans, drafts, library, teams, onTeam, onOpening }: Props) {
  const [side, setSide] = useState<'blue' | 'red'>('blue')
  const [layer, setLayer] = useState<'kills' | 'jungle'>('jungle')
  const [picking, setPicking] = useState(false)
  const held = pack.scout[team]
  const entry = teams.find(t => t.id === team) ?? library?.teams.find(t => t.id === team)
  // the team's full name on Leaguepedia: what its drafts are filed under
  const full = useMemo(() => (entry ? wikiNameOf(entry) : held && drafts ? twinOf(held.name, drafts.teams) : null), [entry, held, drafts])
  const counted = useMemo(() => (!held && drafts && full ? reportFor(drafts, pack.asOf, full, plans, entry) : null), [held, drafts, full, pack.asOf, plans, entry])
  const found = useMemo(() => (drafts && full ? openingsOf(drafts, full) : null), [drafts, full])
  const leagueHabits = useMemo(() => counted?.league() ?? pack.plans?.habits.league, [counted, pack])
  const scout = held ?? counted?.scout
  const name = (id: string) => pack.memory.teams[id]?.name ?? library?.teams.find(t => t.id === id)?.name ?? id
  const options = useMemo(() => (library?.teams ?? []).map(t => ({ id: t.id, name: t.name, league: t.league, grid: false, custom: false, games: t.games })).sort(byLeague), [library])
  const self = team === us
  const chooser = (
    <div className="scout-teams">
      <div className="roles" role="group" aria-label="Team">
        {[them, us].map(id => <button key={id} type="button" aria-pressed={team === id} className={team === id ? 'is-on' : ''} onClick={() => onTeam(id)}>{name(id)}{id === us ? ' (you)' : ''}</button>)}
        {team !== us && team !== them && <button type="button" aria-pressed className="is-on">{name(team)}</button>}
        <button type="button" onClick={() => setPicking(true)} disabled={!library}>{library ? 'Another team…' : 'Reading the drafts…'}</button>
      </div>
      <Dialog open={picking} onClose={() => setPicking(false)} title="Scout a team" lede={`Any of ${options.length} teams, from its games in the year before ${longDate(pack.asOf)}.`}>
        <TeamPicker label="Team" options={options} value={team} onChange={id => { onTeam(id); setPicking(false) }} />
      </Dialog>
    </div>
  )
  if (!scout) return <PoolsOnly pack={pack} team={team} chooser={chooser} reading={!drafts} />
  const habits = pack.plans?.habits[team] ?? counted?.habits
  const bans = repeatedBans(scout)
  const picks = repeatedPicks(scout)
  const shift = fearlessShift(scout)
  const curve = comfortCurve(scout.comfortByGame)
  const league = comfortCurve(pack.league.comfortByGame)
  const five = comfortCurve(pack.league.comfortByGameFive)
  const macro = scout.macro?.[side]
  const period = scout.days ? `the year before ${longDate(pack.asOf)}` : `2026 games before ${longDate(pack.asOf)}`
  const lineup = ROLES.map(r => entry?.players[r]?.name ?? pack.plans?.pools[team]?.[r]?.name ?? '').filter(Boolean)
  const digest = answers({ report: scout, habits, plans, own: found?.own ?? [], lineup, self })
  return (
    <div className="scout">
      <header className="scout-head">
        <div>
          <p className="eyebrow">{self ? 'Self-scout: what opponents see' : 'Opponent report'} · {scout.region} · {period}</p>
          <h1>{scout.name}</h1>
          <p className="scout-record">
            <b>{scout.record.wins}–{scout.record.games - scout.record.wins}</b> in {scout.record.games} games
            <span>Blue {scout.record.blue[1]}–{scout.record.blue[0] - scout.record.blue[1]}</span>
            <span>Red {scout.record.red[1]}–{scout.record.red[0] - scout.record.red[1]}</span>
          </p>
        </div>
        {chooser}
      </header>

      <section className={`scout-answers ${self ? 'is-us' : ''}`} aria-label="The report in three answers">
        {digest.filter(a => a.id !== 'dry' || found).map((a, i) => (
          <div key={a.id}>
            <p className="eyebrow">{['What repeats', 'Games 3 to 5', 'Who runs dry'][i]}</p>
            <h2>{a.headline}</h2>
            <p>{a.detail}</p>
          </div>
        ))}
      </section>

      <section className="scout-block" aria-labelledby="repeat-title">
        <h2 id="repeat-title">What repeats</h2>
        <div className="scout-columns">
          <div>
            <h3>Bans they keep making</h3>
            <ol className="tally">
              {bans.map(b => (
                <li key={b.champion}>
                  <Portrait champion={b.champion} size={32} decorative />
                  <span className="tally-name">{b.champion}<small>{b.first ? `first ban ${b.first}×` : ''}{b.phase1 === b.n ? ' · always opening phase' : ''}</small></span>
                  <span className="tally-bar"><span style={{ width: percent(b.rate) }} /></span>
                  <span className="tally-n">{count(b.n, b.games)}</span>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3>Picks they keep making</h3>
            <ol className="tally">
              {picks.map(p => (
                <li key={p.champion}>
                  <Portrait champion={p.champion} size={32} decorative />
                  <span className="tally-name">{p.champion}<small>{p.role ? ROLE_LABEL[p.role] : ''} · {p.wins}–{p.n - p.wins}{p.first ? ` · first pick ${p.first}×` : ''}</small></span>
                  <span className="tally-bar"><span style={{ width: percent(p.rate) }} /></span>
                  <span className="tally-n">{count(p.n, p.games)}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="scout-block" aria-labelledby="late-title">
        <h2 id="late-title">Games 3 to 5</h2>
        <div className="scout-columns three">
          <figure className="curve">
            <ComfortChart team={curve} league={league} />
            <figcaption>
              Share of picks from the player's five most-played champions, by game number: {scout.name} in colour, every 2025–26 GRID
              series in grey. In the {pack.league.fiveGameSeries} series that went to Game 5, the same players went
              from {percent(five[0].rate)} in Game 1 to {percent(five[4].rate)} in Game 5.
            </figcaption>
          </figure>
          {shift.g3Games ? <>
            <div>
              <h3>Game 1 favourites</h3>
              <ShiftList rows={shift.early} first />
              <p className="hint">{shift.g1Games} Game 1s and {shift.g3Games} Games 3 to 5 on record.</p>
            </div>
            <div>
              <h3>What they turn to later</h3>
              <ShiftList rows={shift.late} />
            </div>
          </> : <p className="empty">No Games 3 to 5 in the data yet.</p>}
        </div>
      </section>

      <PlanHabits own={habits} league={leagueHabits} plans={plans} />

      {found && drafts && <Openings key={team} name={scout.name} self={self} own={found.own} faced={found.faced} series={found.series} until={drafts.dayOf(drafts.size - 1)} onOpen={onOpening} />}

      {macro && <section className="scout-block" aria-labelledby="map-title">
        <div className="scout-block-head">
          <h2 id="map-title">First fifteen minutes</h2>
          <div className="toggles">
            <div className="roles" role="group" aria-label="Side">
              {(['blue', 'red'] as const).map(s => <button key={s} type="button" aria-pressed={side === s} className={side === s ? 'is-on' : ''} onClick={() => setSide(s)}>{s === 'blue' ? 'Blue side' : 'Red side'}</button>)}
            </div>
            <div className="roles" role="group" aria-label="Map layer">
              <button type="button" aria-pressed={layer === 'jungle'} className={layer === 'jungle' ? 'is-on' : ''} onClick={() => setLayer('jungle')}>Jungler at 3:15</button>
              <button type="button" aria-pressed={layer === 'kills'} className={layer === 'kills' ? 'is-on' : ''} onClick={() => setLayer('kills')}>Kills before 10:00</button>
            </div>
          </div>
        </div>
        <div className="scout-map">
          <RiftMap grid={pack.grid} cells={layer === 'jungle' ? macro.jungle315 : macro.killCells} tone={self ? 'us' : 'them'} side={side}
            startTop={macro.startSide.top} startBot={macro.startSide.bot}
            label={`${scout.name} on ${side} side, ${macro.games} games: ${layer === 'jungle' ? 'where the jungler stood at 3:15' : 'where they scored kills before 10:00'}`} />
          <MacroFacts macro={macro} />
        </div>
      </section>}

      <section className="scout-block" aria-labelledby="pool-title">
        <h2 id="pool-title">Who plays what</h2>
        <ul className="pools">
          {Object.entries(scout.players).sort((a, b) => order(a[1].role) - order(b[1].role)).filter(([, p]) => p.games >= 3).map(([id, p]) => (
            <li key={id}>
              <span className="ledger-who"><span className="ledger-role">{ROLE_LABEL[p.role]}</span>{p.name ?? pack.memory.players[id]?.name ?? id}<small>{p.games} games</small></span>
              <span className="ledger-pool">
                {p.pool.slice(0, 9).map(([c, n, w]) => <Portrait key={c} champion={c} size={34} tag={`${w}–${n - w}`} label={`${c}, ${w}–${n - w}`} />)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

type Habits = Partial<Record<'early' | 'late', PlanHabit>>

/** How often the team's drafts could execute each plan, early and late in a series, against the league. */
function PlanHabits({ own, league, plans }: { own?: Habits; league?: Habits; plans: Plan[] }) {
  if (!own) return null
  const phases = [['early', 'Games 1 and 2'], ['late', 'Games 3 to 5']] as const
  return (
    <section className="scout-block" aria-labelledby="habits-title">
      <h2 id="habits-title">The plans they run</h2>
      <p className="hint">Share of their drafts that executed each plan; the line marks the league.</p>
      <div className="scout-columns">
        {phases.map(([phase, label]) => (
          <div key={phase}>
            <h3>{label} · {own[phase]?.n ?? 0} drafts</h3>
            <ul className="habits">
              {plans.filter(p => league?.[phase]?.share[p.id] !== undefined).map(plan => {
                const mine = own[phase]?.share[plan.id] ?? 0
                const all = league?.[phase]?.share[plan.id] ?? 0
                return (
                  <li key={plan.id}>
                    <span>{plan.short}</span>
                    <span className="habit-bar"><i style={{ width: percent(mine) }} /><em style={{ left: percent(all) }} /></span>
                    <small>{percent(mine)}<span className="muted"> league {percent(all)}</span></small>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

const order = (role: string) => ['top', 'jungle', 'mid', 'bot', 'support'].indexOf(role)

function ShiftList({ rows, first = false }: { rows: ReturnType<typeof fearlessShift>['early']; first?: boolean }) {
  if (!rows.length) return <p className="empty">No champion moves by two games or more.</p>
  return (
    <ol className="tally compact">
      {rows.map(r => (
        <li key={r.champion}>
          <Portrait champion={r.champion} size={28} decorative />
          <span className="tally-name">{r.champion}<small>{r.role ? ROLE_LABEL[r.role] : ''}</small></span>
          <span className="tally-n">{first ? `G1 ${r.g1.hits}/${r.g1.total} · G3+ ${r.g3.hits}/${r.g3.total}` : `G3+ ${r.g3.hits}/${r.g3.total} · G1 ${r.g1.hits}/${r.g1.total}`}</span>
        </li>
      ))}
    </ol>
  )
}

function ComfortChart({ team, league }: { team: ReturnType<typeof comfortCurve>; league: ReturnType<typeof comfortCurve> }) {
  const w = 320
  const h = 170
  const x = (g: number) => 30 + (g - 1) * ((w - 50) / 4)
  const y = (r: number) => h - 26 - r * (h - 46)
  const path = (rows: typeof team) => rows.filter(r => r.total >= 5).map((r, i) => `${i ? 'L' : 'M'}${x(r.game)},${y(r.rate)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="comfort" role="img"
      aria-label={`Comfort share by game: ${team.filter(r => r.total).map(r => `Game ${r.game} ${percent(r.rate)}`).join(', ')}`}>
      {[0, 0.25, 0.5, 0.75].map(r => <g key={r}><line x1="30" x2={w - 20} y1={y(r)} y2={y(r)} className="grid" /><text x="24" y={y(r) + 4} textAnchor="end">{r * 100}%</text></g>)}
      {[1, 2, 3, 4, 5].map(g => <text key={g} x={x(g)} y={h - 8} textAnchor="middle">G{g}</text>)}
      <path d={path(league)} className="line league" />
      <path d={path(team)} className="line team" />
      {team.filter(r => r.total >= 5).map(r => <circle key={r.game} cx={x(r.game)} cy={y(r.rate)} r="3.5" className="dot"><title>{`${r.hits} of ${r.total}`}</title></circle>)}
    </svg>
  )
}

function MacroFacts({ macro }: { macro: SideMacro }) {
  const n = macro.games
  const fo = macro.firstObjective
  const top = Object.entries(macro.byJungler).slice(0, 5)
  return (
    <dl className="facts">
      <div><dt>Jungle start</dt><dd><b>{macro.startSide.top ?? 0}</b> top side, <b>{macro.startSide.bot ?? 0}</b> bot side{Object.keys(macro.startCamp).length ? ` · most often ${Object.entries(macro.startCamp)[0][0].replace('-', ' ')}` : ''}</dd></div>
      <div><dt>First scuttle</dt><dd><b>{macro.scuttle.top ?? 0}</b> top, <b>{macro.scuttle.bot ?? 0}</b> bot of {n}</dd></div>
      <div><dt>First epic monster</dt><dd>Dragon <b>{fo.dragon ?? 0}</b>, grubs <b>{fo.grubs ?? 0}</b> · theirs in <b>{macro.firstObjectiveOurs}</b> of {n}</dd></div>
      <div><dt>First blood</dt><dd><b>{macro.firstBlood}</b> of {n}{Object.keys(macro.firstBloodLane).length ? ` · ${Object.entries(macro.firstBloodLane).sort((a, b) => b[1] - a[1]).map(([l, c]) => `${l} ${c}`).join(', ')}` : ''}</dd></div>
      <div><dt>Gold at 15:00</dt><dd>{macro.gold15.n ? <>ahead in <b>{macro.gold15.ahead}</b> of {macro.gold15.n} · middle half {signed(macro.gold15.q25!)} to {signed(macro.gold15.q75!)}</> : 'no games'}</dd></div>
      <div><dt>By jungler</dt><dd className="by-jungler">{top.map(([c, v]) => <span key={c}><Portrait champion={c} size={24} decorative /> <b className="plain">{c}</b> {v.n} {v.n === 1 ? 'game' : 'games'} · top-side start {v.top} · {v.wins}–{v.n - v.wins}</span>)}</dd></div>
    </dl>
  )
}

const signed = (n: number) => `${n > 0 ? '+' : ''}${(n / 1000).toFixed(1)}k`

/** A team with no game on record in the year: the pools the boards and the draft use. */
function PoolsOnly({ pack, team, chooser, reading }: { pack: Pack; team: string; chooser: ReactNode; reading: boolean }) {
  const name = pack.memory.teams[team]?.name ?? team
  const pools = pack.plans?.pools[team] ?? {}
  return (
    <div className="scout">
      <header className="scout-head">
        <div>
          <p className="eyebrow">Player pools · as typed in</p>
          <h1>{name}</h1>
          <p className="muted">{reading ? 'Reading every pro draft…' : `The plan board, the burn order, the draft forecast and the Brief for ${name} run on these pools.`}</p>
        </div>
        {chooser}
      </header>
      <section className="scout-section">
        <h2>Player pools</h2>
        <ul className="ledger-list">
          {ROLES.map(role => {
            const entry = pools[role]
            if (!entry) return null
            return (
              <li key={role} className="ledger-row">
                <span className="ledger-who"><span className="ledger-role">{ROLE_LABEL[role]}</span>{entry.name}<small>{entry.pool.reduce((n, [, g]) => n + g, 0)} games</small></span>
                <span className="ledger-pool">
                  {entry.pool.slice(0, 12).map(([c, g, q]) => <Portrait key={c} champion={c} size={34} tag={g ? String(g) : q ? 'sq' : '+'} label={`${c}: ${g} stage games${q ? `, ${q} solo queue` : ''}`} />)}
                </span>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
