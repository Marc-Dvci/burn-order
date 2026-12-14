import { useEffect, useMemo, useRef, useState } from 'react'
import { loadPlayed, merged, playedSeries } from '../core/archive'
import type { Drafts } from '../core/drafts'
import type { LibraryTeam, TeamOption } from '../core/library'
import { openingsIn } from '../core/openings'
import { longDate, shortDate } from '../core/scout'
import { displayName, loadSeries, schedule, teamsToday, type Loaded, type WikiMatch } from '../core/wiki'
import { byLeague, TeamPicker } from './TeamPicker'

type Props = {
  open: boolean
  options: TeamOption[]
  /** Every pro draft up to `drafts.asOf`; the matches since are read from Leaguepedia. */
  drafts: Drafts | null
  failed: boolean
  /** The Leaguepedia name of the team the coach is on now, if it has one. */
  initial: string
  today: string
  onLoaded: (loaded: Loaded, us: string) => void
  onPrepared: (teams: [LibraryTeam, LibraryTeam], match: WikiMatch, us: string) => void
}

type Busy = { id: string; text: string }
const SHOWN = 40

const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`
const shiftDay = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/**
 * Any team's Bo3 and Bo5 series. Those played before the draft file was built are in it and open at once, offline;
 * the matches since then, live and coming ones included, are read from Leaguepedia.
 */
export function LoadSeries({ open, options, drafts, failed, initial, today, onLoaded, onPrepared }: Props) {
  const teams = useMemo(() => options.filter(o => !o.grid && !o.custom).sort(byLeague), [options])
  const [team, setTeam] = useState('')
  const [live, setLive] = useState<{ team: string; matches: WikiMatch[] } | null>(null)
  const [checking, setChecking] = useState<string | null>(null)
  const [busy, setBusy] = useState<Busy | null>(null)
  const [missed, setMissed] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [all, setAll] = useState(false)
  const stop = useRef<AbortController | null>(null)
  const name = teams.find(o => o.id === team)?.name ?? ''
  const file = useMemo(() => (drafts && name ? playedSeries(drafts, name) : []), [drafts, name])
  const matches = useMemo(() => merged(file, live?.team === name ? live.matches : []), [file, live, name])
  // the thinnest player each team in the list faced, for the series the file holds
  const thin = useMemo(() => new Map(drafts ? file.slice(0, all ? file.length : SHOWN).flatMap(m => {
    const [first] = openingsIn(drafts, drafts.gamesOfMatch(m.id)).filter(o => o.other === name).sort((a, b) => a.champions.length - b.champions.length || a.game - b.game)
    return first ? [[m.id, first] as const] : []
  }) : []), [drafts, file, name, all])
  const since = drafts?.asOf ?? shiftDay(today, -400)

  useEffect(() => {
    if (open && !team) {
      const start = teams.find(o => o.name === initial)
      if (start) setTeam(start.id)
    }
  }, [open, team, teams, initial])
  useEffect(() => () => stop.current?.abort(), [])
  useEffect(() => { if (!open) { stop.current?.abort(); setBusy(null) } }, [open])
  useEffect(() => setAll(false), [name])

  // what has been played, is live or is coming since the file was built
  useEffect(() => {
    if (!open || !name || (!drafts && !failed)) return
    const control = new AbortController()
    setMissed(null)
    setError(null)
    setChecking(`Checking Leaguepedia for matches since ${longDate(since)}…`)
    schedule(name, shiftDay(since, -2), { signal: control.signal, onWait: s => setChecking(`Leaguepedia asks for a pause: checking for newer matches in ${s} s…`) })
      .then(found => { setLive({ team: name, matches: found }); setChecking(null) }, (reason: Error) => {
        if (reason.name === 'AbortError') return
        setMissed(reason.message)
        setChecking(null)
      })
    return () => control.abort()
  }, [open, name, since, drafts, failed, attempt])

  const run = async (match: WikiMatch) => {
    setError(null)
    const kept = drafts && file.includes(match) ? loadPlayed(drafts, match.id) : null
    if (kept) { onLoaded(kept, name); return }
    stop.current?.abort()
    const control = new AbortController()
    stop.current = control
    const say = (text: string) => setBusy({ id: match.id, text })
    const reading = { signal: control.signal, onWait: (s: number) => say(`Leaguepedia asks for a pause: trying again in ${s} s…`) }
    try {
      if (match.state === 'coming') {
        say('Reading both line-ups…')
        const { teams: both } = await teamsToday(match.teams, today, reading)
        onPrepared([both[0], both[1]], match, name)
      } else {
        say('Reading the drafts…')
        const loaded = await loadSeries(match, reading, (step, n) => say(step === 'drafts' ? 'Reading the drafts…' : `Reading the pools of ${plural(n ?? 10, 'player')} before ${longDate(match.start.slice(0, 10))}…`))
        if (!loaded.record.games.length && match.state === 'played') throw new Error('Leaguepedia has no drafts for this series yet.')
        onLoaded(loaded, name)
      }
      setBusy(null)
    } catch (reason) {
      if ((reason as Error).name === 'AbortError') return
      setError((reason as Error).message)
      setBusy(null)
    }
  }

  const played = matches.filter(m => m.state === 'played')
  const groups = [
    { title: 'Live now', list: matches.filter(m => m.state === 'live') },
    { title: 'Coming', list: matches.filter(m => m.state === 'coming').reverse() },
    { title: 'Played', list: all ? played : played.slice(0, SHOWN) },
  ].filter(g => g.list.length)

  return (
    <div className="load">
      <div className="load-team">
        <TeamPicker label="Team" options={teams} value={team} onChange={setTeam} loading={!teams.length}
          placeholder="Search 512 teams by name or league" />
      </div>
      <div className="load-matches" aria-busy={!!busy}>
        {!name && <p className="load-note">Choose a team to see its series: played ones load with their drafts and every player's pool as it stood that day; a live one loads the games so far; a coming one opens with today's line-ups.</p>}
        {error && <p className="load-error" role="alert">{error}</p>}
        <p className="load-check" role="status">
          {checking}
          {missed && <>{missed} {drafts && <>Series played before {longDate(since)} are below. </>}<button type="button" className="link" onClick={() => setAttempt(a => a + 1)}>Try again</button></>}
        </p>
        {name && !checking && !missed && !matches.length && <p className="load-note">No Bo3 or Bo5 series of {name} on record.</p>}
        {groups.map(g => (
          <section key={g.title} aria-label={g.title}>
            <h3 className="load-group">{g.title}</h3>
            <ul className="load-list">
              {g.list.map(m => {
                const mine = m.teams[0] === name ? 0 : 1
                const other = displayName(m.teams[1 - mine])
                const working = busy?.id === m.id
                return (
                  <li key={m.id}>
                    <button type="button" className={`load-match ${working ? 'is-working' : ''}`} disabled={!!busy} onClick={() => void run(m)}
                      aria-label={`${m.state === 'coming' ? 'Prepare' : 'Load'} ${name} vs ${m.teams[1 - mine]}, ${m.event}, ${longDate(m.start.slice(0, 10))}`}>
                      <span className="load-when">{shortDate(m.start.slice(0, 10))}</span>
                      <span className="load-vs"><b>vs {other}</b>{m.state !== 'coming' && <span className="load-score">{m.score[mine]}–{m.score[1 - mine]}</span>}</span>
                      <span className="load-event">{m.event}{m.round ? ` · ${m.round}` : ''} · Bo{m.bestOf}{thin.has(m.id) && <span className="load-thin"> · {thin.get(m.id)!.player} ran dry by Game {thin.get(m.id)!.game}</span>}</span>
                      <span className="load-go">{working ? busy!.text : m.state === 'coming' ? 'Prepare' : m.state === 'live' ? 'Load the games so far' : 'Load'}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {g.title === 'Played' && played.length > g.list.length && <button type="button" className="link load-more" onClick={() => setAll(true)}>Show all {played.length} series</button>}
          </section>
        ))}
      </div>
    </div>
  )
}
