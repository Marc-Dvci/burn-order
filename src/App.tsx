import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { BrandMark, PRODUCT } from './components/Brand'
import { BriefView } from './components/BriefView'
import { Palette, type Command } from './components/Palette'
import { PlanEditor } from './components/PlanEditor'
import { PlansView } from './components/PlansView'
import { PoolEditor } from './components/PoolEditor'
import { ScoutView } from './components/ScoutView'
import { SeriesView } from './components/SeriesView'
import { SetupDialog, type SetupMode } from './components/SetupDialog'
import { Shortcuts } from './components/Shortcuts'
import { Toasts, useToasts } from './components/Toasts'
import { Tour, Welcome } from './components/Tour'
import { ourBansLeft } from './core/advice'
import { loadPlayed } from './core/archive'
import { basisFor, wikiNameOf } from './core/asof'
import { boardFor, inputsFor } from './core/board'
import { burnOrder, firstOpenGame, likelyBurns, suggest, suggestAny, withOurBans, type Order } from './core/burn'
import { parse } from './core/constraints'
import { forecast } from './core/forecast'
import { allChampions, augment, blankTeam, teamOptions, twinOf, type LibraryTeam, type PoolEdit } from './core/library'
import { tallyOf } from './core/digest'
import { openingsOf, type Opening } from './core/openings'
import type { Extra } from './core/outlook.worker'
import type { Shipped } from './core/outlook'
import { ROLES, type Pack, type Role } from './core/pack'
import { PLANS, type Plan } from './core/plans'
import { asShared, decodeShared, emptyPrep, encodeShared, fileName, keepLoaded, loadStore, matchKey, remember, saveStore, type Prep, type Shared, type Store } from './core/prep'
import { longDate } from './core/scout'
import { searchChampions } from './core/search'
import { act, current, decision, fromShowcase, isOver, isShowcase, nextTurn, open, otherTeam, record, replay, showcaseGame, unavailable, type SeriesState } from './core/series'
import { displayName, type Loaded, type WikiMatch } from './core/wiki'
import { BAN_PHASE, dryPlayer, playersOver } from './core/players'
import { useBans, useDrafts, useOutlook, usePack } from './data'
import { fieldFor, initialIntent, solve, type Intent } from './core/lineup'
import { partnersBefore } from './core/partners'
import { PlayerPage, useInvites } from './components/CheckIn'
import { DraftDesk } from './components/DraftDesk'
import { useDraftChoice } from './useDraftChoice'

type View = 'plan' | 'draft' | 'scout' | 'brief'
const VIEWS: { id: View; label: string; key: string }[] = [
  { id: 'plan', label: 'Plan', key: '1' },
  { id: 'draft', label: 'Draft', key: '2' },
  { id: 'scout', label: 'Scout', key: '3' },
  { id: 'brief', label: 'Brief', key: '4' },
]
const VIEW_OF: Record<string, View> = { plan: 'plan', plans: 'plan', draft: 'draft', series: 'draft', scout: 'scout', brief: 'brief' }
const SESSION_KEY = 'burnorder.session'
type Session = { series: SeriesState; us: string; view: View }

const params = new URLSearchParams(window.location.search)

function readSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null
    return s && s.series?.games?.length && s.us ? s : null
  } catch {
    return null
  }
}

/** A first visit opens a real two-pick decision. Preserve explicit links and the last session. */
function initialState(pack: Pack): Session {
  const show = pack.showcase!
  const defaultUs = show.teams.find(t => show.names[t] === 'Cloud9 Kia') ?? show.teams[0]
  const view = VIEW_OF[params.get('view') ?? ''] ?? 'draft'
  const opening = view === 'draft' && !params.has('game') && !params.has('slot')
  const session = readSession()
  if (session && !params.has('game') && !params.has('slot')) return { ...session, view: VIEW_OF[params.get('view') ?? ''] ?? session.view }
  const game = Math.min(Math.max(Number(params.get('game') ?? (opening ? 2 : 4)) || 4, 1), show.games.length)
  const slot = Math.min(Math.max(Number(params.get('slot') ?? (opening ? 7 : 0)) || 0, 0), 20)
  const us = params.get('us') ?? defaultUs
  return { series: fromShowcase(pack, game, slot), us: show.teams.includes(us) ? us : defaultUs, view }
}

const typing = (target: EventTarget | null) => {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}

export function App() {
  if (window.location.hash.startsWith('#player=')) return <PlayerPage />
  return <CoachApp />
}

function CoachApp() {
  const { data, error } = usePack()
  const archive = useDrafts()
  if (error) return <main className="loading"><p>The data pack did not load: {error} <button type="button" className="link" onClick={() => window.location.reload()}>Try again</button></p></main>
  if (!data) return <main className="loading" aria-busy="true"><BrandMark size={40} /><p>Loading the scouting data…</p></main>
  return <Workspace base={data.pack} shipped={data.shipped} archive={archive} />
}

function Workspace({ base, shipped, archive }: { base: Pack; shipped: Shipped; archive: ReturnType<typeof useDrafts> }) {
  const show = base.showcase!
  const start = useMemo(() => initialState(base), [base])
  const toasts = useToasts()
  const pushToast = toasts.push
  const [view, setView] = useState<View>(start.view)
  const [us, setUs] = useState(start.us)
  const [history, setHistory] = useState<{ past: SeriesState[]; now: SeriesState; future: SeriesState[] }>(() => ({ past: [], now: start.series, future: [] }))
  const series = history.now
  const them = otherTeam(series, us)
  const [store, setStore] = useState<Store>(() => loadStore(localStorage, matchKey(start.us, otherTeam(start.series, start.us))))
  useEffect(() => saveStore(localStorage, store), [store])
  useEffect(() => {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify({ series, us, view })) } catch { /* private window: this visit only */ }
  }, [series, us, view])

  const [dialog, setDialog] = useState<null | 'palette' | 'setup' | 'pools' | 'plans' | 'keys' | 'manual'>(null)
  const [setupMode, setSetupMode] = useState<SetupMode>('load')
  const [touring, setTouring] = useState(false)
  const [poolTeam, setPoolTeam] = useState<string>(us)
  const [draftTeam, setDraftTeam] = useState<LibraryTeam | null>(null)
  const [scoutTeam, setScoutTeam] = useState(params.get('team') ?? them)
  const [notice, setNotice] = useState<string | null>(null)
  const [suggesting, setSuggesting] = useState(false)

  // every series but those between two teams of the pack is read from the draft file, as of its own day
  const beyond = series.teams.some(t => !base.memory.teams[t])
  const { drafts, library, failed: draftsFailed, retry: retryDrafts } = archive
  // Never swap the opening recommendation under a coach's cursor. A slow connection
  // may opt into pack-only drafting, then enable the downloaded evidence explicitly.
  const [withoutArchive, setWithoutArchive] = useState(false)
  const directory = beyond ? library : null
  const extraTeams = useMemo(() => {
    const ids = new Set(series.teams)
    return [...store.teams.filter(t => !t.source || ids.has(t.id)), ...(directory?.teams.filter(t => ids.has(t.id)) ?? [])]
  }, [store.teams, directory, series.teams])
  // a series loaded from Leaguepedia replays like the showcase: its games, sides and drafts are the record
  const loadedRecord = series.record ? store.records[series.record] : undefined
  const day = loadedRecord?.date ?? extraTeams.flatMap(t => t.asOf ?? []).sort().at(-1) ?? drafts?.asOf ?? ''
  const basis = useMemo(() => (beyond && drafts && day ? basisFor(drafts, day, extraTeams) : null), [beyond, drafts, day, extraTeams])
  const pack = useMemo(() => {
    const merged = augment(base, extraTeams, store.pools, store.proven, basis)
    return loadedRecord ? { ...merged, showcase: loadedRecord } : merged
  }, [base, extraTeams, store.pools, store.proven, basis, loadedRecord])
  const unedited = useMemo(() => augment(base, extraTeams, {}, 1, basis), [base, extraTeams, basis])
  const plans = useMemo<Plan[]>(() => [...PLANS.filter(p => !store.hidden.includes(p.id)), ...store.plans], [store.hidden, store.plans])
  const name = useCallback((team: string) => pack.memory.teams[team]?.name ?? show.names[team] ?? team, [pack, show])
  const loadingPairs = view === 'draft' && !beyond && !withoutArchive && !drafts && !draftsFailed
  const waiting = series.teams.some(t => !pack.memory.teams[t]) || (beyond && !basis && !draftsFailed)

  const key = matchKey(us, them)
  const prep = useMemo(() => store.preps[key] ?? emptyPrep(), [store.preps, key])
  const setPrep = useCallback((f: (p: Prep) => Prep) => setStore(s => ({ ...s, preps: { ...s.preps, [key]: { ...f(s.preps[key] ?? emptyPrep()), updated: Date.now() } } })), [key])
  const players = useMemo(() => Object.fromEntries(ROLES.map(r => [r, pack.plans?.pools[us]?.[r]?.name ?? ''])), [pack, us])
  const champions = useMemo(() => allChampions(base), [base])
  const typed = useDeferredValue(prep.constraints)
  const parsed = useMemo(() => parse(typed, players, champions), [typed, players, champions])
  const projectFor = useMemo(() => ({ [us]: parsed.constraints }), [us, parsed])
  const ownPlans = store.plans.length > 0 || store.hidden.length > 0
  const extra = useMemo<Extra>(() => ({ teams: extraTeams, pools: store.pools, plans: ownPlans ? plans : [], proven: store.proven, basis: basis?.key }), [extraTeams, store.pools, store.proven, ownPlans, plans, basis])
  const asked = view === 'scout' || waiting ? null : series
  const { outlook, pending } = useOutlook(asked, projectFor, extra, basis, shipped)
  const bansNow = useMemo(() => (current(series).winner ? 0 : Math.min(BAN_PHASE, ourBansLeft(series, us).length)), [series, us])
  const bans = useBans(view === 'plan' || view === 'brief' ? asked : null, them, bansNow, extra, basis, shipped)
  const likely = useMemo(() => likelyBurns(outlook?.burnsBefore?.[them]), [outlook, them])
  // the bans the app recommends now: the last champions of a player who has run dry, else the set that hurts most
  // Game-only responses never enter prep exports or forecast requests.
  const [rooms, setRooms] = useState<Record<string, Intent>>({})
  const [instance, setInstance] = useState(0)
  const room = JSON.stringify([instance, us, series.games.length, ROLES.map(r => players[r])])
  const invites = useInvites(room)
  const filed = prep.auto ? '' : prep.order[series.games.length] ?? ''
  const intent = useMemo(() => {
    const saved = rooms[room]
    if (saved) return saved.custom && !plans.some(p => p.id === saved.custom) ? { ...saved, custom: '' } : saved
    const start = initialIntent()
    if (filed && plans.some(p => p.id === filed)) return { ...start, through: 'open' as const, custom: filed }
    return isShowcase(pack, series) && !series.record ? start : { ...start, through: 'open' as const, style: 'open' as const }
  }, [rooms, room, filed, plans, series, pack])
  const skipPairs = withoutArchive && !beyond
  const partners = useMemo(() => partnersBefore(skipPairs ? null : drafts, pack.asOf), [drafts, pack.asOf, skipPairs])
  const baseField = useMemo(() => fieldFor(pack, series, us, parsed.constraints, plans, intent, partners),
    [pack, series, us, parsed, plans, intent, partners])
  const choice = useDraftChoice(baseField, series, us, intent)
  const { line, field } = choice
  const briefLive = view === 'brief' && !current(series).winner && !!(rooms[room] || field.locks.length || choice.active || choice.options.length)
  const { dry, recommended } = useMemo(() => {
    const target = waiting ? null : dryPlayer(playersOver(pack, series, them, [], store.proven), series.games.length, bansNow)
    const preferred = target?.champions.map(c => c.champion) ?? []
    const chosen: string[] = []
    for (const c of new Set([...preferred, ...(bans?.best ?? [])])) {
      if (chosen.length >= bansNow) break
      if (briefLive && Object.values(line.best).includes(c)) continue
      if (!choice.skipped?.includes(c) && line.count && solve(field, [...chosen, c]).count) chosen.push(c)
    }
    return { dry: preferred.every(c => chosen.includes(c)) ? target : null, recommended: chosen }
  }, [waiting, pack, series, them, store.proven, bansNow, bans, field, line, choice.skipped, briefLive])
  const [trial, setTrial] = useState<string[] | null>(null)
  useEffect(() => setTrial(null), [series, us, store.proven])
  const ourBans = trial ?? recommended
  const planned = useMemo(() => withOurBans(likely, series.games.length, recommended), [likely, series, recommended])
  const theirBurns = useMemo(() => withOurBans(likely, series.games.length, ourBans), [likely, series, ourBans])
  const steps = useMemo(() => (waiting || (view !== 'plan' && view !== 'brief') ? [] : burnOrder(pack, series, us, prep.order, parsed.constraints, plans, {
    theirBurns, projected: briefLive ? Object.values(line.best) : undefined,
  })), [waiting, view, pack, series, us, prep.order, parsed, plans, theirBurns, briefLive, line])

  // the draft's history
  const push = useCallback((next: SeriesState) => setHistory(h => ({ past: [...h.past, h.now], now: next, future: [] })), [])
  const play = (actions: string[]) => {
    try { if (actions.length) push(actions.reduce(act, series)); setNotice(null) }
    catch (error) { setNotice((error as Error).message) }
  }
  const commit = useCallback((champion: string) => {
    try {
      const real = isShowcase(pack, history.now) ? showcaseGame(pack, history.now.games.length)?.draft[current(history.now).actions.length] : undefined
      push(real?.[2] === champion ? replay(history.now, champion) : act(history.now, champion))
      setNotice(null)
    } catch (reason) {
      setNotice((reason as Error).message)
    }
  }, [history.now, pack, push])
  const undo = useCallback(() => setHistory(h => (h.past.length ? { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], future: [h.now, ...h.future] } : h)), [])
  const redo = useCallback(() => setHistory(h => (h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) } : h)), [])

  const startSeries = useCallback((next: SeriesState, team: string, quiet = false) => {
    setInstance(i => i + 1)
    setRooms({})
    setUs(team)
    setScoutTeam(otherTeam(next, team))
    setHistory({ past: [], now: next, future: [] })
    setStore(s => remember(s, { us: team, them: otherTeam(next, team), bestOf: next.bestOf }))
    setDialog(null)
    if (!quiet) pushToast('New series started.')
  }, [pushToast])
  /** The library's team behind a team of the pack or of a loaded series: today's line-up and pools. */
  const asToday = useCallback((id: string) => {
    const typedOrKnown = store.teams.find(t => t.id === id)
    const full = base.scout[id]?.name ?? (typedOrKnown ? wikiNameOf(typedOrKnown) : null)
    const twin = full && library ? twinOf(full, library.teams.map(t => t.name)) : null
    return library?.teams.find(t => t.name === twin)?.id ?? id
  }, [base, store.teams, library])
  const versus = useCallback((opponent: string, mine = asToday(us)) => startSeries({ bestOf: 5, teams: [mine, opponent], games: [{ blue: opponent, first: mine, actions: [], winner: null }] }, mine), [startSeries, asToday, us])
  const showcase = useCallback(() => {
    const c9 = show.teams.find(t => show.names[t] === 'Cloud9 Kia') ?? show.teams[0]
    startSeries(fromShowcase(base, 2, 7), c9, true)
    setView('draft')
  }, [base, show, startSeries])

  // a series from Leaguepedia: a finished one opens before its last game, a live one on the game about to be drafted
  const loadRecord = useCallback((loaded: Loaded, usName: string, game?: number) => {
    const rec = loaded.record
    const mine = loaded.teams.find(t => t.name === displayName(usName))?.id ?? rec.teams[0]
    const theirs = rec.teams.find(t => t !== mine) ?? rec.teams[1]
    setStore(s => keepLoaded(s, loaded.teams, rec))
    const played = { ...base, showcase: rec }
    const n = rec.games.length
    let next: SeriesState
    if (!n) {
      next = { bestOf: rec.bestOf, teams: [rec.teams[0], rec.teams[1]], games: [{ blue: theirs, first: mine, actions: [], winner: null }], replay: true }
    } else {
      const decided = record(fromShowcase(played, n, 20), rec.games[n - 1].winner)
      const loser = otherTeam(decided, rec.games[n - 1].winner)
      next = game && game <= n ? fromShowcase(played, game, 0) : isOver(decided) ? fromShowcase(played, n, 0) : open(decided, otherTeam(decided, loser), loser)
    }
    startSeries({ ...next, record: rec.seriesId }, mine, true)
    setView('plan')
    const score = `${rec.names[rec.teams[0]]} vs ${rec.names[rec.teams[1]]}`
    pushToast(`Loaded ${score} as of that morning: ${n} game${n === 1 ? '' : 's'}, pools from the players' ${loaded.stageGames.toLocaleString('en-US')} stage games before ${longDate(rec.date)}.`)
  }, [base, startSeries, pushToast])
  // an opening of the record: its game on the board, seen from the team that had the chance
  const openOpening = useCallback((o: Opening) => {
    const loaded = drafts && loadPlayed(drafts, o.match)
    if (loaded) loadRecord(loaded, o.other, o.game)
    else pushToast('This series has no draft order on record, so it cannot be replayed.')
  }, [drafts, loadRecord, pushToast])
  const prepareMatch = useCallback((teams: [LibraryTeam, LibraryTeam], match: WikiMatch, usName: string) => {
    const mine = teams.find(t => t.name === displayName(usName)) ?? teams[0]
    const other = teams.find(t => t !== mine) ?? teams[1]
    setStore(s => keepLoaded(s, teams))
    startSeries({ bestOf: match.bestOf, teams: [mine.id, other.id], games: [{ blue: other.id, first: mine.id, actions: [], winner: null }] }, mine.id, true)
    setView('plan')
    pushToast(`${mine.name} vs ${other.name}, ${match.event}: both line-ups and pools as of today, from Leaguepedia.`)
  }, [startSeries, pushToast])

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

  const setOrder = useCallback((game: number, plan: string | null) => {
    if (game === series.games.length && plan) {
      setRooms(old => old[room] ? { ...old, [room]: { ...old[room], through: 'open', custom: plan } } : old)
    }
    setPrep(p => {
      const order = { ...p.order }
      if (plan) order[game] = plan
      else delete order[game]
      return { ...p, order, auto: false }
    })
    if (plan) pushToast(`Filed ${plans.find(p => p.id === plan)?.short.toLowerCase() ?? plan} for Game ${game}.`)
  }, [setPrep, plans, pushToast, room, series.games.length])

  const runSuggest = useCallback(async () => {
    if (suggesting || waiting) return
    setSuggesting(true)
    const before = prep.order
    try {
      const found = await suggest(pack, series, us, parsed.constraints, plans, { theirBurns, distinct: !prep.repeats })
      if (!found) {
        pushToast('No order keeps every game open with these pools and limits.')
        return
      }
      const first = firstOpenGame(series)
      setPrep(p => ({ ...p, order: { ...Object.fromEntries(Object.entries(p.order).filter(([g]) => Number(g) < first)), ...found.order }, auto: true }))
      const weakest = found.floor === 6 ? 'every game needs more than five bans to close' : `the weakest game needs ${found.floor} ban${found.floor === 1 ? '' : 's'} to close`
      pushToast(`Suggested an order after ${found.explored} plan checks: ${weakest}.`, { label: 'Undo', run: () => setPrep(p => ({ ...p, order: before, auto: false })) })
    } finally {
      setSuggesting(false)
    }
  }, [suggesting, waiting, prep.order, prep.repeats, pack, series, us, parsed, plans, theirBurns, setPrep, pushToast])

  // a matchup with no order of the coach's own gets a suggested one, worked out again for each game of the series
  const suggestedFor = useRef('')
  const autoSuggest = params.get('suggest') !== '0'
  const untouched = !store.preps[key] || prep.auto === true
  const ahead = firstOpenGame(series)
  const played0 = current(series).actions.length === 0
  const needsOrder = (view === 'plan' || view === 'brief') && autoSuggest && !waiting && untouched && ahead <= series.bestOf && (played0 || !Object.keys(prep.order).length)
  const question = JSON.stringify([key, ahead, series.games.slice(0, ahead - 1).map(g => g.actions.map(a => a.champion)), store.proven, plans.map(p => p.id), parsed.constraints])
  const ready = (ahead === series.bestOf || !!outlook?.burnsBefore) && (!bansNow || !!dry || !!bans)
  useEffect(() => {
    if (!needsOrder || !ready || suggestedFor.current === question) return
    let live = true
    void suggestAny(pack, series, us, parsed.constraints, plans, { theirBurns: planned, distinct: !prep.repeats }).then(order => {
      if (!live) return
      suggestedFor.current = question
      setStore(st => ({ ...st, preps: { ...st.preps, [key]: { ...(st.preps[key] ?? emptyPrep()), order, auto: true, updated: Date.now() } } }))
    })
    return () => { live = false }
  }, [needsOrder, ready, question, pack, series, us, parsed, plans, planned, prep.repeats, key])
  const working = needsOrder && !Object.keys(prep.order).some(g => Number(g) >= ahead) && suggestedFor.current !== question

  // share, export, import
  const shared = useCallback((): Shared => ({
    v: 1, us, them, series, prep, view, proven: store.proven, record: loadedRecord,
    pools: Object.fromEntries(Object.entries(store.pools).filter(([t]) => t === us || t === them)),
    plans: store.plans,
    teams: store.teams.filter(t => series.teams.includes(t.id)),
  }), [us, them, series, prep, view, store, loadedRecord])
  const applyShared = useCallback((s: Shared, how: string) => {
    setStore(st => ({
      ...st,
      preps: { ...st.preps, [matchKey(s.us, s.them)]: s.prep },
      pools: { ...st.pools, ...(s.pools ?? {}) },
      plans: [...st.plans.filter(p => !(s.plans ?? []).some(q => q.id === p.id)), ...(s.plans ?? [])],
      teams: [...st.teams.filter(t => !(s.teams ?? []).some(q => q.id === t.id)), ...(s.teams ?? [])],
      proven: s.proven ?? st.proven,
      records: s.record ? { ...st.records, [s.record.seriesId]: s.record } : st.records,
    }))
    setUs(s.us)
    setScoutTeam(s.them)
    setInstance(i => i + 1)
    setRooms({})
    setHistory({ past: [], now: s.series, future: [] })
    if (s.view && VIEW_OF[s.view]) setView(VIEW_OF[s.view])
    setDialog(null)
    pushToast(`Opened the ${how} prep.`)
  }, [pushToast])
  const shareLink = useCallback(async () => {
    const code = await encodeShared(shared())
    const url = `${window.location.origin}${window.location.pathname}#p=${code}`
    try {
      await navigator.clipboard.writeText(url)
      pushToast('Link copied. The whole prep travels inside the link; nothing is stored on a server.')
    } catch {
      window.prompt('Copy this link', url)
    }
  }, [shared, pushToast])
  const exportFile = useCallback(() => {
    const blob = new Blob([JSON.stringify(shared(), null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = fileName(name(us), name(them))
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    pushToast(`Saved ${a.download}.`)
  }, [shared, name, us, them, pushToast])
  const fileInput = useRef<HTMLInputElement>(null)
  const importFile = useCallback(async (file: File) => {
    let read: Shared | null = null
    try { read = asShared(JSON.parse(await file.text())) } catch { read = null }
    if (read) applyShared(read, 'imported')
    else pushToast(`${file.name} is not a Burn Order prep.`)
  }, [applyShared, pushToast])
  const arrived = useRef(false)
  useEffect(() => {
    if (arrived.current) return
    arrived.current = true
    const hash = window.location.hash
    if (!hash.startsWith('#p=')) return
    void decodeShared(hash.slice(3)).then(s => {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      if (s) applyShared(s, 'shared')
      else pushToast('This link is cut or damaged: the prep could not be read.')
    })
  }, [applyShared, pushToast])

  // pools and typed teams
  const editPools = useCallback((team: string) => { setPoolTeam(team); setDraftTeam(null); setDialog('pools') }, [])
  const newTeam = useCallback(() => {
    setDraftTeam(blankTeam('My team', [...store.teams.map(t => t.id), ...Object.keys(base.memory.teams)]))
    setDialog('pools')
  }, [store.teams, base])
  const customTeam = draftTeam ?? store.teams.find(t => t.id === poolTeam && t.custom)
  const poolBase = useMemo(() => {
    const out: Partial<Record<Role, { name: string; pool: [string, number, number][] }>> = {}
    if (customTeam) {
      for (const role of ROLES) out[role] = { name: customTeam.players[role]?.name ?? '', pool: (customTeam.players[role]?.pool ?? []).map(([c, n]) => [c, n, 0]) }
      return out
    }
    const block = unedited.plans?.pools[poolTeam] ?? {}
    for (const role of ROLES) if (block[role]) out[role] = { name: block[role]!.name, pool: block[role]!.pool }
    return out
  }, [customTeam, unedited, poolTeam])
  const poolEdits = useMemo(() => (customTeam ? {} : store.pools[poolTeam] ?? {}), [customTeam, store.pools, poolTeam])

  // practice: the opponent drafts itself from the forecast
  useEffect(() => {
    if (!store.practice || view !== 'draft' || waiting || loadingPairs || dialog) return
    const turn = nextTurn(series)
    if (!turn || turn.team !== them) return
    const state = decision(series)
    if (!state) return
    const takeTurn = () => {
      if (document.querySelector('dialog[open]')) {
        timer = window.setTimeout(takeTurn, 700)
        return
      }
      const top = forecast(pack, state).slice(0, 5)
      const total = top.reduce((sum, c) => sum + c.p, 0)
      let r = Math.random() * total
      const choice = top.find(c => (r -= c.p) <= 0) ?? top[0]
      if (choice) commit(choice.champion)
    }
    let timer = window.setTimeout(takeTurn, 700)
    return () => window.clearTimeout(timer)
  }, [store.practice, view, waiting, loadingPairs, dialog, series, them, pack, commit])

  // URL: the showcase is a deep link; other series live in this browser
  useEffect(() => {
    const url = new URL(window.location.href)
    url.search = ''
    url.searchParams.set('view', view)
    if (isShowcase(pack, series) && !series.record && series.games.every((g, i) => g.actions.every((a, j) => a.champion === pack.showcase?.games[i]?.draft[j]?.[2]))) {
      url.searchParams.set('game', String(series.games.length))
      url.searchParams.set('slot', String(current(series).actions.length))
      url.searchParams.set('us', us)
    }
    if (view === 'scout') url.searchParams.set('team', scoutTeam)
    window.history.replaceState(null, '', url)
  }, [view, series, scoutTeam, us, pack])

  const title = `${PRODUCT} · ${name(us)} vs ${name(them)}`
  useEffect(() => { document.title = title }, [title])

  const options = useMemo(() => teamOptions(base, library, store.teams), [base, library, store.teams])
  const todayUs = useMemo(() => asToday(us), [asToday, us])
  const todayThem = useMemo(() => asToday(them), [asToday, them])
  const firstGame = firstOpenGame(series)
  const teamName = useCallback((id: string) => pack.memory.teams[id]?.name ?? store.teams.find(t => t.id === id)?.name ?? options.find(o => o.id === id)?.name ?? id, [pack, store.teams, options])

  const startTour = useCallback(() => {
    setStore(s => ({ ...s, guided: true }))
    setTouring(true)
  }, [])
  const endTour = useCallback(() => setTouring(false), [])

  // the palette
  const chances = useMemo(() => {
    if (view !== 'plan') return null
    const mine = drafts && (extraTeams.find(t => t.id === us) ? wikiNameOf(extraTeams.find(t => t.id === us)!) : base.scout[us] ? twinOf(base.scout[us].name, drafts.teams) : null)
    return drafts && mine ? tallyOf(openingsOf(drafts, mine).faced) : null
  }, [view, drafts, extraTeams, us, base])

  const commands = useMemo<Command[]>(() => [
    ...VIEWS.map(v => ({ id: `view-${v.id}`, group: 'Views', label: `${v.label}${v.id === 'plan' ? ' board and burn order' : v.id === 'brief' ? ': one printable page' : ''}`, keys: v.key, run: () => setView(v.id) })),
    { id: 'new', group: 'Series', label: 'New series', keys: 'N', keywords: 'matchup opponent team', run: () => { setSetupMode('plan'); setDialog('setup') } },
    { id: 'load', group: 'Series', label: 'Load a series: played, live or coming', keys: 'L', keywords: 'leaguepedia wiki import replay today rosters line-ups', run: () => { setSetupMode('load'); setDialog('setup') } },
    { id: 'showcase', group: 'Series', label: 'Open the showcase: Cloud9 Kia vs FlyQuest, LCS 2026', run: showcase },
    { id: 'swap', group: 'Series', label: `View the series as ${name(them)}`, run: () => { setUs(them); setScoutTeam(us) } },
    { id: 'practice', group: 'Series', label: store.practice ? 'Practice off: draft both teams yourself' : `Practice on: ${name(them)} drafts itself`, keywords: 'scrim mock opponent auto', run: () => setStore(s => ({ ...s, practice: !s.practice })) },
    { id: 'undo', group: 'Series', label: 'Undo the last draft action', keys: 'Ctrl Z', run: undo },
    { id: 'suggest', group: 'Burn order', label: 'Suggest a burn order', keys: 'S', run: () => { setView('plan'); void runSuggest() } },
    { id: 'clear', group: 'Burn order', label: 'Clear the burn order', run: () => setPrep(p => ({ ...p, order: {}, auto: false })) },
    ...plans.flatMap(p => Array.from({ length: Math.max(0, series.bestOf - firstGame + 1) }, (_, i) => firstGame + i).map(g => ({
      id: `file-${p.id}-${g}`, group: 'Burn order', label: `File ${p.short.toLowerCase()} for Game ${g}`, keywords: p.name, run: () => setOrder(g, p.id),
    }))),
    { id: 'pools-us', group: 'Pools and plans', label: `Edit ${name(us)}'s pools`, keywords: 'champions practice', run: () => editPools(us) },
    { id: 'pools-them', group: 'Pools and plans', label: `Edit ${name(them)}'s pools`, keywords: 'champions', run: () => editPools(them) },
    { id: 'plans', group: 'Pools and plans', label: 'Edit plans', keywords: 'library custom', run: () => setDialog('plans') },
    { id: 'team', group: 'Pools and plans', label: 'Type in a new team', keywords: 'custom amateur academy', run: newTeam },
    { id: 'share', group: 'Share', label: 'Copy a link to this prep', keywords: 'share url', run: () => void shareLink() },
    { id: 'export', group: 'Share', label: 'Save the prep as a file', keywords: 'export download json', run: exportFile },
    { id: 'import', group: 'Share', label: 'Open a prep file', keywords: 'import upload', run: () => fileInput.current?.click() },
    { id: 'print', group: 'Share', label: 'Print the brief or save it as PDF', keywords: 'pdf', run: () => { setView('brief'); window.setTimeout(() => window.print(), 300) } },
    { id: 'keys', group: 'Help', label: 'Keyboard shortcuts', keys: '?', run: () => setDialog('keys') },
    { id: 'tour', group: 'Help', label: 'Take the one-minute tour', keywords: 'guide how help', run: () => startTour() },
    ...store.recent.filter(r => r.us !== us || r.them !== them).map(r => ({
      id: `recent-${r.us}-${r.them}`, group: 'Recent', label: `${teamName(r.us)} vs ${teamName(r.them)}`,
      run: () => { startSeries({ bestOf: r.bestOf, teams: [r.us, r.them], games: [{ blue: r.them, first: r.us, actions: [], winner: null }] }, r.us) },
    })),
    ...options.filter(o => o.id !== us && o.id !== them && o.id !== todayUs).map(o => ({
      id: `team-${o.id}`, group: 'Teams', label: o.name, hint: `${o.league} · new series against ${name(us)}`, keywords: o.league, run: () => versus(o.id),
    })),
  ], [plans, series.bestOf, firstGame, name, teamName, us, them, store.practice, store.recent, options, showcase, undo, runSuggest, setPrep, setOrder, editPools, newTeam, shareLink, exportFile, startSeries, versus, todayUs, startTour])
  const searchCommands = useCallback((q: string): Command[] => {
    const state = decision(series)
    if (!state || view !== 'draft') return []
    const gone = unavailable(series)
    const legal = champions.filter(c => !gone.has(c))
    const verb = state.kind === 'pick' ? 'Pick' : 'Ban'
    return searchChampions(q, legal, 4).map(c => ({ id: `champ-${c}`, group: `${name(state.team)} to ${state.kind}`, label: `${verb} ${c}`, run: () => commit(c) }))
  }, [series, view, champions, name, commit])

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog !== 'palette' && document.querySelector('dialog[open]')) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setDialog(d => (d === 'palette' ? null : 'palette')); return }
      if (typing(e.target) || dialog || e.altKey) return
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return }
      if (mod) return
      const v = VIEWS.find(x => x.key === e.key)
      if (v) { setView(v.id); return }
      if (e.key === '?') { setDialog('keys'); return }
      if (e.key === 'n' || e.key === 'N') { setSetupMode('plan'); setDialog('setup'); return }
      if (e.key === 'l' || e.key === 'L') { setSetupMode('load'); setDialog('setup'); return }
      if ((e.key === 's' || e.key === 'S') && view === 'plan') { void runSuggest(); return }
      if (e.key === '/' && view === 'draft' && !loadingPairs && !waiting && nextTurn(series)) {
        e.preventDefault()
        setDialog('manual')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dialog, undo, redo, view, runSuggest, loadingPairs, waiting, series])

  const played = useMemo(() => {
    if (waiting || view !== 'plan') return []
    const rows = boardFor(pack, series, us, parsed.constraints, plans)
    return series.games.slice(0, firstGame - 1).map((g, i) => ({ game: i + 1, won: g.winner === us, ran: g.winner ? plans.filter((_, k) => rows[k][i]?.ran).map(p => p.id) : [] }))
  }, [waiting, view, pack, series, us, parsed, plans, firstGame])
  const editorCandidates = useMemo(() => (waiting ? {} : inputsFor(pack, series, us, series.games.length - 1, parsed.constraints).candidates), [waiting, pack, series, us, parsed])
  const openSetup = () => { setDialog('setup') }
  const wikiName = useMemo(() => options.find(o => o.id === todayUs && !o.grid && !o.custom)?.name ?? '', [todayUs, options])
  const openGame = (n: number) => {
    if (n === series.games.length || !isShowcase(pack, series)) return
    push({ ...fromShowcase(pack, n, 0), ...(series.record ? { record: series.record } : {}) })
    pushToast(n === 1 ? 'Replaying Game 1 from the start.' : 'Replaying Game ' + n + ' with the original earlier games. Use Undo to return to your draft.')
  }

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to the content</a>
      <header className="topbar">
        <a className="brand" href="./" aria-label={`${PRODUCT} home`}><BrandMark />{PRODUCT}</a>
        <nav aria-label="Views">
          {VIEWS.map(v => (
            <button key={v.id} type="button" className={view === v.id ? 'is-on' : ''} aria-current={view === v.id ? 'page' : undefined}
              aria-keyshortcuts={v.key} onClick={() => setView(v.id)}>{v.label}</button>
          ))}
        </nav>
        <div className="topbar-tools">
          <button type="button" className="matchup" onClick={openSetup} aria-label={`${name(us)} vs ${name(them)}, best of ${series.bestOf}. New series`}>
            <span className="us">{name(us)}</span><i>vs</i><span className="them">{name(them)}</span><small>Bo{series.bestOf}</small>
          </button>
          <button type="button" className="kbd-button" onClick={() => { setDialog('palette') }} aria-keyshortcuts="Control+K"><span>Search</span><kbd>Ctrl K</kbd></button>
          <button type="button" className="help-button" onClick={startTour} aria-label="Take the one-minute tour" title="Take the one-minute tour">?</button>
        </div>
      </header>
      {!store.guided && !touring && !series.record && isShowcase(pack, series) && <Welcome onTour={startTour} onLoad={() => { setSetupMode('load'); setDialog('setup') }} onDismiss={() => setStore(s => ({ ...s, guided: true }))} />}
      {notice && <p className="notice" role="alert">{notice}</p>}
      <main id="main">
        {waiting ? (
          <p className="loading-inline" aria-busy={!draftsFailed}>
            {draftsFailed ? 'The draft file did not load. ' : 'Reading every pro draft before this match…'}
            {draftsFailed && <><button type="button" className="link" onClick={retryDrafts}>Try again</button> or <button type="button" className="link" onClick={showcase}>open the showcase</button></>}
          </p>
        ) : <>
          {view === 'plan' && (
            <PlansView key={key} pack={pack} series={series} us={us} outlook={outlook} plans={plans} limits={parsed}
              constraints={prep.constraints} onConstraints={text => setPrep(p => ({ ...p, constraints: text }))}
              notes={prep.notes} onNotes={text => setPrep(p => ({ ...p, notes: text }))}
              order={prep.order} onOrder={setOrder} bans={bans} dry={trial ? null : dry} recommended={ourBans} ourBans={ourBans} onOurBans={setTrial} chances={chances} onChances={() => { setScoutTeam(us); setView('scout'); window.setTimeout(() => document.getElementById('openings-title')?.scrollIntoView({ block: 'start' }), 60) }} proven={store.proven} onProven={stage => setStore(st => ({ ...st, proven: stage }))}
              burn={{ steps, played, theirBurns, suggesting, working, onSuggest: () => void runSuggest(), onClear: () => setPrep(p => ({ ...p, order: {} as Order, auto: false })),
                repeats: prep.repeats, onRepeats: on => setPrep(p => ({ ...p, repeats: on })) }}
              onOpenGame={openGame} onEditPools={editPools} onEditPlans={() => setDialog('plans')} />
          )}
          {loadingPairs && <div className="archive-state" role="status">Reading champion pair history…
            <button type="button" className="link" onClick={() => setWithoutArchive(true)}>Start with team pools</button>
          </div>}
          {view === 'draft' && !beyond && (skipPairs || draftsFailed) && <div className="archive-state" role="status">
            Using team pools without pairing or matchup history.
            {draftsFailed ? <button className="link" onClick={() => { setWithoutArchive(true); retryDrafts() }}>Retry</button>
              : drafts && <button className="link" onClick={() => setWithoutArchive(false)}>Use match history</button>}
          </div>}
          {view === 'draft' && !loadingPairs && (
            <SeriesView pack={pack} series={series} us={us} outlook={outlook} pending={pending}
              manual={dialog === 'manual'} closeManual={() => setDialog(null)}
              desk={<DraftDesk key={room} {...{ pack, series, us, intent, choice, partners, plans, play, invites }} field={baseField}
                manual={() => setDialog('manual')}
                undo={history.past.length ? undo : undefined} redo={history.future.length ? redo : undefined}
                limits={parsed.constraints} change={next => setRooms(old => ({ ...old, [room]: next }))}
                editPools={() => editPools(us)} onPlans={() => setView('plan')} />}
              choice={choice}
              onCommit={commit} onResult={w => push(record(series, w))} onNextGame={nextGame}
              onOpenGame={openGame} proven={store.proven}
              onSwap={() => { setUs(them); setScoutTeam(us) }}
              practice={store.practice} onPractice={on => setStore(s => ({ ...s, practice: on }))}
              onScout={() => setView('scout')}
              constraints={parsed.constraints} order={prep.order} plans={plans} onPlans={() => setView('plan')} />
          )}
          {view === 'scout' && <ScoutView pack={pack} team={scoutTeam} us={us} them={them} plans={plans} drafts={drafts} library={library} teams={extraTeams} onTeam={setScoutTeam} onOpening={openOpening} />}
          {view === 'brief' && <BriefView pack={pack} series={series} us={us} outlook={outlook} plans={plans} steps={steps} notes={prep.notes} bans={ourBans} dry={trial ? null : dry} limits={parsed.constraints} proven={store.proven}
            choice={choice} live={briefLive ? { intent, field, line } : undefined} />}
        </>}
      </main>
      <footer className="legal">
        <p>{PRODUCT} reads every pro draft since January 2025 from Leaguepedia (CC BY-SA 3.0){drafts ? `: ${drafts.size.toLocaleString('en-US')} games to ${longDate(drafts.asOf)}` : ''}, GRID official match data ({base.source.games.toLocaleString('en-US')} games before {longDate(base.asOf)}) under the Sky's The Limit hackathon licence, as aggregates only, and ranked solo queue from the Riot Games API; champion classes from Meraki Analytics (MIT); champion images from Riot Games Data Dragon. Your prep stays in this browser.</p>
        <p>{PRODUCT} isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</p>
      </footer>

      <input ref={fileInput} type="file" accept="application/json,.json" hidden aria-hidden tabIndex={-1}
        onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = '' }} />
      <Palette open={dialog === 'palette'} onClose={() => setDialog(null)} commands={commands} search={searchCommands} />
      <SetupDialog open={dialog === 'setup'} onClose={() => setDialog(null)} options={options} drafts={drafts} failed={draftsFailed} loading={!library && !draftsFailed}
        us={todayUs} them={todayThem} onStart={startSeries} onShowcase={showcase} onNewTeam={newTeam}
        mode={setupMode} onMode={setSetupMode} wikiName={wikiName} today={new Date().toISOString().slice(0, 10)} onLoaded={loadRecord} onPrepared={prepareMatch} />
      <PoolEditor open={dialog === 'pools'} onClose={() => { setDialog(null); setDraftTeam(null) }}
        teamName={customTeam?.name ?? name(poolTeam)} base={poolBase} edits={poolEdits} proven={store.proven} champions={champions} custom={customTeam}
        onSave={(edits: Partial<Record<Role, PoolEdit>>) => {
          setStore(s => {
            const pools = { ...s.pools }
            if (Object.keys(edits).length) pools[poolTeam] = edits
            else delete pools[poolTeam]
            return { ...s, pools }
          })
          setDialog(null)
          pushToast(`Saved ${name(poolTeam)}'s pools. Every board now uses them.`)
        }}
        onSaveTeam={team => {
          const isNew = !store.teams.some(t => t.id === team.id)
          setStore(s => ({ ...s, teams: [...s.teams.filter(t => t.id !== team.id), team] }))
          setDraftTeam(null)
          setDialog(null)
          if (isNew) versus(them, team.id)
          else pushToast(`Saved ${team.name}.`)
        }}
        onDeleteTeam={customTeam && !draftTeam ? () => {
          setStore(s => ({ ...s, teams: s.teams.filter(t => t.id !== customTeam.id) }))
          setDialog(null)
          if (series.teams.includes(customTeam.id)) showcase()
          pushToast(`Deleted ${customTeam.name}.`)
        } : undefined} />
      <PlanEditor open={dialog === 'plans'} onClose={() => setDialog(null)} builtIn={PLANS} custom={store.plans} hidden={store.hidden}
        candidates={editorCandidates} teamName={name(us)}
        onSave={(custom, hidden) => { setStore(s => ({ ...s, plans: custom, hidden })); setDialog(null); pushToast('Saved the plans. The boards and the burn order use them now.') }} />
      <Tour open={touring} onView={setView} onClose={endTour} />
      <Shortcuts open={dialog === 'keys'} onClose={() => setDialog(null)} />
      <Toasts toasts={toasts.toasts} dismiss={toasts.dismiss} />
    </div>
  )
}
