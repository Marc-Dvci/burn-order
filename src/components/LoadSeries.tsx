import { useEffect, useMemo, useRef, useState } from 'react'
import type { LibraryTeam, TeamOption } from '../core/library'
import { longDate } from '../core/scout'
import { displayName, loadSeries, schedule, teamToday, type Loaded, type WikiMatch } from '../core/wiki'
import { TeamPicker } from './TeamPicker'

/** The leagues listed before a coach types anything, in this order. */
const FEATURED = [
  'League of Legends Championship Series', 'LoL Champions Korea', 'LoL EMEA Championship', 'Tencent LoL Pro League',
  'League of Legends Championship Pacific', 'Circuit Brazilian League of Legends',
]
const featured = (o: TeamOption) => FEATURED.includes(o.league) && o.games >= 30

type Props = {
  open: boolean
  options: TeamOption[]
  /** The Leaguepedia name of the team the coach is on now, if it has one. */
  initial: string
  today: string
  onLoaded: (loaded: Loaded, us: string) => void
  onPrepared: (teams: [LibraryTeam, LibraryTeam], match: WikiMatch, us: string) => void
}

type Busy = { id: string; text: string }

const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`
const shiftDay = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/**
 * Any team's Bo3 and Bo5 matches, read live from Leaguepedia: a played or live series loads with its drafts
 * and each player's pool as it stood that day; a coming match opens with both teams' latest line-ups.
 */
export function LoadSeries({ open, options, initial, today, onLoaded, onPrepared }: Props) {
  const teams = useMemo(() => options.filter(o => !o.grid && !o.custom)
    .sort((a, b) => Number(featured(b)) - Number(featured(a)) || FEATURED.indexOf(a.league) - FEATURED.indexOf(b.league)), [options])
  const [team, setTeam] = useState('')
  const [matches, setMatches] = useState<WikiMatch[] | null>(null)
  const [busy, setBusy] = useState<Busy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const stop = useRef<AbortController | null>(null)
  const name = teams.find(o => o.id === team)?.name ?? ''

  useEffect(() => {
    if (open && !team) {
      const start = teams.find(o => o.name === initial)
      if (start) setTeam(start.id)
    }
  }, [open, team, teams, initial])
  useEffect(() => () => stop.current?.abort(), [])
  useEffect(() => { if (!open) { stop.current?.abort(); setBusy(null) } }, [open])

  useEffect(() => {
    if (!open || !name) return
    stop.current?.abort()
    const control = new AbortController()
    stop.current = control
    setMatches(null)
    setError(null)
    setBusy({ id: '', text: `Reading ${name}'s matches from Leaguepedia…` })
    schedule(name, shiftDay(today, -400), { signal: control.signal, onWait: s => setBusy({ id: '', text: `Leaguepedia asks for a pause: trying again in ${s} s…` }) })
      .then(found => { setMatches(found); setBusy(null) }, (reason: Error) => {
        if (reason.name === 'AbortError') return
        setError(reason.message)
        setBusy(null)
      })
    return () => control.abort()
  }, [open, name, today, attempt])

  const run = async (match: WikiMatch) => {
    stop.current?.abort()
    const control = new AbortController()
    stop.current = control
    setError(null)
    const say = (text: string) => setBusy({ id: match.id, text })
    const reading = { signal: control.signal, onWait: (s: number) => say(`Leaguepedia asks for a pause: trying again in ${s} s…`) }
    try {
      if (match.state === 'coming') {
        say('Reading both line-ups…')
        const both = [] as LibraryTeam[]
        for (const t of match.teams) both.push((await teamToday(t, today, reading)).team)
        onPrepared([both[0], both[1]], match, name)
      } else {
        say('Reading the drafts…')
        const loaded = await loadSeries(match, reading, (step, n) => say(step === 'drafts' ? 'Reading the drafts…' : `Reading the stage games of ${plural(n ?? 10, 'player')} before ${longDate(match.start.slice(0, 10))}…`))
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

  const groups: { title: string; list: WikiMatch[] }[] = matches ? [
    { title: 'Live now', list: matches.filter(m => m.state === 'live') },
    { title: 'Coming', list: matches.filter(m => m.state === 'coming').reverse() },
    { title: 'Played', list: matches.filter(m => m.state === 'played').slice(0, 40) },
  ].filter(g => g.list.length) : []

  return (
    <div className="load">
      <div className="load-team">
        <TeamPicker label="Team" options={teams} value={team} onChange={setTeam} loading={!teams.length}
          featured={featured} placeholder="Search 500+ teams on Leaguepedia" />
      </div>
      <div className="load-matches" aria-live="polite" aria-busy={!!busy}>
        {!name && <p className="load-note">Choose a team to see its series: played ones load with their drafts and every player's pool as it stood that day; a live one loads the games so far; a coming one opens with today's line-ups.</p>}
        {busy && !busy.id && <p className="load-note">{busy.text}</p>}
        {error && <p className="load-error" role="alert">{error} <button type="button" className="link" onClick={() => setAttempt(a => a + 1)}>Try again</button></p>}
        {matches && !matches.length && <p className="load-note">Leaguepedia lists no Bo3 or Bo5 match for {name} since {longDate(shiftDay(today, -400))}.</p>}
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
                      aria-label={`${m.state === 'coming' ? 'Prepare' : 'Load'} ${m.teams[0]} vs ${m.teams[1]}, ${m.event}, ${longDate(m.start.slice(0, 10))}`}>
                      <span className="load-when">{longDate(m.start.slice(0, 10))}</span>
                      <span className="load-vs"><b>vs {other}</b>{m.state !== 'coming' && <span className="load-score">{m.score[mine]}–{m.score[1 - mine]}</span>}</span>
                      <span className="load-event">{m.event}{m.round ? ` · ${m.round}` : ''} · Bo{m.bestOf}</span>
                      <span className="load-go">{working ? busy!.text : m.state === 'coming' ? 'Prepare' : m.state === 'live' ? 'Load the games so far' : 'Load'}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
