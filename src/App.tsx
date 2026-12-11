import { useCallback, useEffect, useMemo, useState } from 'react'
import { BriefView } from './components/BriefView'
import { PlansView } from './components/PlansView'
import { ScoutView } from './components/ScoutView'
import { SeriesView } from './components/SeriesView'
import type { Pack } from './core/pack'
import { act, current, fromShowcase, isShowcase, open, otherTeam, record, showcaseGame, type SeriesState } from './core/series'
import { usePack, useOutlook } from './data'
import { parse } from './core/constraints'
import { ROLES } from './core/pack'

type View = 'plans' | 'series' | 'scout' | 'brief'
const VIEWS: { id: View; label: string }[] = [
  { id: 'plans', label: 'Plans' },
  { id: 'series', label: 'Series' },
  { id: 'scout', label: 'Scout' },
  { id: 'brief', label: 'Brief' },
]

const params = new URLSearchParams(window.location.search)

function initialSeries(pack: Pack) {
  const game = Math.min(Math.max(Number(params.get('game') ?? 4) || 4, 1), pack.showcase?.games.length ?? 1)
  const slot = Math.min(Math.max(Number(params.get('slot') ?? 0) || 0, 0), 20)
  return fromShowcase(pack, game, slot)
}

export function App() {
  const { pack, error } = usePack()
  if (error) return <main className="loading"><p>{error}</p></main>
  if (!pack) return <main className="loading" aria-busy="true"><p>Loading GRID scouting data…</p></main>
  return <Workspace pack={pack} />
}

function Workspace({ pack }: { pack: Pack }) {
  const show = pack.showcase!
  const defaultUs = show.teams.find(t => show.names[t] === 'Cloud9 Kia') ?? show.teams[0]
  const [view, setView] = useState<View>((params.get('view') as View) ?? 'plans')
  const [us, setUs] = useState(params.get('us') ?? defaultUs)
  const [history, setHistory] = useState<{ past: SeriesState[]; now: SeriesState; future: SeriesState[] }>(() => ({ past: [], now: initialSeries(pack), future: [] }))
  const [scoutTeam, setScoutTeam] = useState(params.get('team') ?? show.teams.find(t => t !== us) ?? us)
  const [notice, setNotice] = useState<string | null>(null)
  const [constraints, setConstraints] = useState(() => localStorage.getItem('fogless.constraints') ?? '')
  const [filed, setFiled] = useState<Record<number, string>>(() => JSON.parse(localStorage.getItem('fogless.filed') ?? '{}') as Record<number, string>)
  useEffect(() => { localStorage.setItem('fogless.constraints', constraints) }, [constraints])
  useEffect(() => { localStorage.setItem('fogless.filed', JSON.stringify(filed)) }, [filed])
  const parsedConstraints = useMemo(() => parse(constraints, Object.fromEntries(ROLES.map(r => [r, pack.plans?.pools[us]?.[r]?.name ?? ''])), pack.champions).constraints, [constraints, pack, us])
  const file = useCallback((game: number, plan: string | null) => setFiled(f => {
    const next = { ...f }
    if (plan) next[game] = plan
    else delete next[game]
    return next
  }), [])
  const series = history.now
  const projectFor = useMemo(() => ({ [us]: parsedConstraints }), [us, parsedConstraints])
  const { outlook, pending } = useOutlook(view === 'scout' ? null : series, 400, projectFor)

  const push = useCallback((next: SeriesState) => setHistory(h => ({ past: [...h.past, h.now], now: next, future: [] })), [])
  const commit = useCallback((champion: string) => {
    try {
      push(act(history.now, champion))
      setNotice(null)
    } catch (reason) {
      setNotice((reason as Error).message)
    }
  }, [history.now, push])
  const undo = useCallback(() => setHistory(h => h.past.length ? { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], future: [h.now, ...h.future] } : h), [])
  const redo = useCallback(() => setHistory(h => h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) } : h), [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || (event.target as HTMLElement).tagName === 'INPUT') return
      if (event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo() }
      if (event.key.toLowerCase() === 'y') { event.preventDefault(); redo() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  useEffect(() => {
    const url = new URL(window.location.href)
    url.searchParams.set('view', view)
    url.searchParams.set('game', String(series.games.length))
    url.searchParams.set('slot', String(current(series).actions.length))
    url.searchParams.set('us', us)
    if (view === 'scout') url.searchParams.set('team', scoutTeam)
    else url.searchParams.delete('team')
    window.history.replaceState(null, '', url)
  }, [view, series, scoutTeam, us])

  const nextGame = () => {
    const finished = current(series)
    const recorded = isShowcase(pack, series) ? showcaseGame(pack, series.games.length + 1) : undefined
    const loser = otherTeam(series, finished.winner!)
    if (recorded) {
      const blue = Object.entries(recorded.sides).find(([, s]) => s === 'blue')?.[0] ?? loser
      push(open(series, blue, recorded.first))
    } else {
      push(open(series, otherTeam(series, loser), loser))
    }
  }

  const them = otherTeam(series, us)
  const title = useMemo(() => `Fogless · ${pack.memory.teams[us]?.name ?? us} vs ${pack.memory.teams[them]?.name ?? them}`, [pack, us, them])
  useEffect(() => { document.title = title }, [title])

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="./" aria-label="Fogless home">
          <svg viewBox="0 0 32 32" aria-hidden><circle cx="16" cy="16" r="13" className="brand-ring" /><path d="M7 13c3-2.5 6 2.5 9 0s6-2.5 9 0M7 19c3-2.5 6 2.5 9 0s6-2.5 9 0" className="brand-fog" /></svg>
          Fogless
        </a>
        <nav aria-label="Views">
          {VIEWS.map(v => (
            <button key={v.id} type="button" className={view === v.id ? 'is-on' : ''} aria-current={view === v.id ? 'page' : undefined} onClick={() => setView(v.id)}>{v.label}</button>
          ))}
        </nav>
        <p className="source">GRID official match data · {pack.source.games.toLocaleString('en-US')} games before {pack.asOf}</p>
      </header>
      {notice && <p className="notice" role="alert">{notice}</p>}
      <main>
        {view === 'plans' && <PlansView pack={pack} series={series} us={us} outlook={outlook} constraints={constraints} onConstraints={setConstraints} filed={filed} onFile={file} />}
        {view === 'series' && (
          <SeriesView pack={pack} series={series} us={us} outlook={outlook} pending={pending}
            onCommit={commit} onResult={w => push(record(series, w))} onNextGame={nextGame}
            onOpenGame={n => { if (isShowcase(pack, series)) push(fromShowcase(pack, n, 0)) }}
            onStart={(next, team) => { setUs(team); setScoutTeam(otherTeam(next, team)); push(next) }}
            onSwap={() => { setUs(them); setScoutTeam(us) }}
            onUndo={undo} onRedo={redo} onScout={() => setView('scout')} canUndo={history.past.length > 0} canRedo={history.future.length > 0}
            constraints={parsedConstraints} filed={filed} onPlans={() => setView('plans')} />
        )}
        {view === 'scout' && <ScoutView pack={pack} team={scoutTeam} us={us} onTeam={setScoutTeam} />}
        {view === 'brief' && <BriefView pack={pack} series={series} us={us} outlook={outlook} />}
      </main>
      <footer className="legal">
        <p>Fogless reads GRID official match data under the Sky's The Limit hackathon licence and ships only aggregates. Player pools draw on Leaguepedia scoreboards (CC BY-SA 3.0) and ranked solo queue from the Riot Games API; champion classes from Meraki Analytics (MIT); champion images from Riot Games Data Dragon.</p>
        <p>Fogless isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</p>
      </footer>
    </div>
  )
}
