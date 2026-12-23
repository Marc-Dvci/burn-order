import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { ROLES, type Pack, type Role } from '../core/pack'
import { act, current, nextTurn, ORDER, otherTeam, type SeriesState } from '../core/series'
import { assignRoles, poolsOf } from '../core/board'
import type { Plan } from '../core/plans'
import type { Constraint } from '../core/constraints'
import type { Pair, PairId, Partners } from '../core/partners'
import { WISH, type CheckIn } from '../core/checkin'
import { mixOf } from '../core/builds'
import { diagnosis, fieldFor, fightCall, jobs, solve, STYLE, THROUGH, type Field, type Five, type Intent } from '../core/lineup'
import { useReviews } from '../useReviews'
import { forecastWindow, safeBans, type Review } from '../core/turns'
import { experience, nearestPlan, onStage } from '../core/stage'
import type { useDraftChoice } from '../useDraftChoice'
import { Portrait } from './Portrait'
import { Dialog } from './Dialog'
import { PlayerDialog, type useInvites } from './CheckIn'
import { Faces, PartnersPanel } from './Partners'
import { Tactics } from './Tactics'

type Props = {
  field: Field; intent: Intent; choice: ReturnType<typeof useDraftChoice>
  pack: Pack; series: SeriesState; us: string; plans: Plan[]; limits: Constraint[]; partners: Partners | null
  change: (intent: Intent) => void; play: (actions: string[]) => void; editPools: () => void; onPlans: () => void
  invites: ReturnType<typeof useInvites>
  manual: () => void
  undo?: () => void
  redo?: () => void
}

function summary(h?: CheckIn) {
  if (!h) return 'Check in +'
  const items = [h.wish !== 'open' && WISH[h.wish], h.melee && 'Melee only', h.late && 'Late', h.stars.length && '★ ' + h.stars.join(' / '),
    h.avoid && 'Avoid ' + h.avoid, h.veto && 'No ' + h.veto]
  return items.filter(Boolean).join(' · ') || 'Pool confirmed'
}

const labels = <T extends string>(choices: Record<T, string>) => (Object.keys(choices) as T[]).map(k => <option key={k} value={k}>{choices[k]}</option>)
const fmt = (n: number) => n.toLocaleString('en-US')

function openLog() {
  const log = document.querySelector<HTMLDetailsElement>('#draft-log')
  if (!log) return
  log.open = true
  log.querySelector('summary')?.focus({ preventScroll: true })
  log.scrollIntoView({ block: 'start' })
}

function TurnTrack({ series, us, width }: { series: SeriesState; us: string; width: number }) {
  const game = current(series)
  const at = game.actions.length
  return <button className="turn-track" aria-label={'Open draft log, ' + at + ' of 20 actions recorded'}
    onClick={openLog} aria-controls="draft-log">
    {ORDER.map(([kind, side], i) => {
      const mine = (side === 'F') === (us === game.first)
      const a = game.actions[i]
      const current = i >= at && i < at + Math.max(1, width)
      return <span key={i} className={(mine ? 'us' : 'them') + (a ? ' past' : current ? ' active' : '')}
        title={(i + 1) + ' · ' + (mine ? 'Our ' : 'Their ') + kind + (a ? ' · ' + a.champion : '')} />
    })}
  </button>
}

export function DraftDesk(props: Props) {
  const { pack, series, us, plans, limits, partners, intent, change } = props
  const desk = useRef<HTMLElement>(null)
  const returnToCall = () => {
    const node = desk.current
    if (node && node.getBoundingClientRect().top < -80) {
      node.focus({ preventScroll: true })
      node.scrollIntoView({ block: 'start' })
    }
  }
  const play = (actions: string[]) => { props.play(actions); returnToCall() }
  const game = current(series), turn = nextTurn(series), them = otherTeam(series, us)
  const opponent = pack.memory.teams[them]?.name ?? them, teamName = pack.memory.teams[us]?.name ?? us
  const ours = turn?.team === us
  const picking = ours && turn?.kind === 'pick'
  const banning = ours && turn?.kind === 'ban'
  const player = (role: Role) => pack.plans?.pools[us]?.[role]?.name || role
  const patch = (p: Partial<Intent>) => change({ ...intent, ...p })
  const [dialog, open] = useState<'duos' | 'why' | 'settings' | Role | null>(null)
  const [panel, setPanel] = useState<{ series: SeriesState; showFive: boolean }>()
  const showFive = panel?.series === series ? panel.showFive : ours || !turn
  const [detail, setDetail] = useState<Role | null>(null)
  const [duoTab, setDuoTab] = useState<{ lane: PairId; filter: string }>({ lane: 'bottom', filter: '' })
  const duoFinder = (lane: PairId = 'bottom', pair?: Pair) => {
    setDuoTab({ lane, filter: pair ? pair.a + ' + ' + pair.b : '' })
    open('duos')
  }
  const invites = props.invites
  const { active, skipped, field, line, options, setBrowse } = props.choice
  const query = useMemo(() => options.length ? { field, line, series, options, intent, us, selected: !!active?.preferred } : null,
    [field, line, series, options, intent, us, active?.preferred])
  const result = useReviews(pack, query)
  // The worker compares pressure on today's field. Reassign enemy flex picks and reprice
  // lane evidence for the visible branches, exactly as if the coach had played them.
  // Keep the priced version only as long as its simulation is in the worker cache.
  const priced = useMemo(() => new WeakMap<Review, Review>(), [pack, partners, limits, plans])
  const review = useMemo(() => {
    const preview = result?.primary
    if (!preview || preview.refuge) return preview
    const saved = priced.get(preview)
    if (saved) return saved
    const after = preview.window.picks.reduce(act, series)
    const branches = preview.branches.map(b => {
      const position = b.actions.reduce(act, after)
      const answer = solve(fieldFor(pack, position, us, limits, plans, intent, partners))
      return { ...b, line: answer, changed: ROLES.filter(r => answer.best[r] !== line.best[r]) }
    })
    return { ...preview, branches, lost: branches.filter(b => !b.stress && !b.line.count).length }
  }, [result, series, pack, us, limits, plans, intent, partners, line, priced])
  useEffect(() => {
    if (result?.primary && review) priced.set(result.primary, review)
  }, [priced, result, review])
  const bans = useMemo(() => banning && line.count ? safeBans(pack, series, us, field, line) : [], [banning, pack, series, us, field, line])
  const ban = bans.find(b => !skipped?.includes(b.c))
  const replies = useMemo(() => turn && !ours ? forecastWindow(pack, series).slice(0, 5) : [], [series, pack, ours, turn?.kind])
  const call = options[0]
  // Even an incompatible plan must leave the recorded champions visible.
  const lockedRoles = useMemo(() => line.count ? {} : assignRoles(field.locks, poolsOf(pack, us), pack.priors),
    [line.count, field.locks, pack, us])
  const now = call?.picks ?? (ban ? [ban.c] : replies.length ? [replies[0].c] : [])
  const stage = useMemo(() => onStage(pack, series, us), [pack, series, us])
  const [beforeStage, setBeforeStage] = useState<Intent | null>(null)
  const staged = !!stage && picking && stage.picks.join() === now.join()
  // The recorded picks on the same board: keep the coach's plan when they fit it, change as little as possible when they don't.
  const compared = useMemo(() => stage && !staged ? nearestPlan(intent, stage, i => solve(fieldFor(pack, series, us, limits, plans, i, partners)).count > 0) : null,
    [stage, staged, intent, pack, series, us, limits, plans, partners])
  const swipeTarget = now.find(c => !Object.values(intent.pins).includes(c)) ?? now[0]
  const last = useRef<Five>({})
  const hasEvidence = useRef(!!partners)
  const [previous, setPrevious] = useState<Five>({})
  useEffect(() => {
    if (line.count && ROLES.some(r => line.best[r] !== last.current[r])) {
      setPrevious(hasEvidence.current === !!partners ? last.current : {})
      last.current = line.best
    }
    hasEvidence.current = !!partners
  }, [line, partners])
  const fits = useMemo(() => {
    if (line.count) return []
    const alternatives: { label: string; update: Partial<Intent>; count: number; five: string[]; missed: Role[] }[] = []
    function tryPlan(label: string, update: Partial<Intent>) {
      const candidate = fieldFor(pack, series, us, limits, plans, { ...intent, ...update }, partners)
      const { count, best, missed } = solve(candidate)
      if (count) alternatives.push({ label, update, count, five: ROLES.map(r => best[r]!), missed })
    }
    const styles = new Set([intent.fallback, ...Object.keys(STYLE) as Intent['style'][]])
    for (const style of styles) if (style) tryPlan(STYLE[style], { style, custom: '' })
    for (const through of Object.keys(THROUGH) as Intent['through'][]) tryPlan(THROUGH[through], { through })
    if (intent.ap) tryPlan('Allow no AP', { ap: false })
    if (Object.keys(intent.avoidInto).length) tryPlan('Clear matchup limits', { avoidInto: {} })
    if (Object.keys(intent.pins).length) tryPlan('Unpin roles', { pins: {} })
    if (!alternatives.length) tryPlan('Open strategy', { through: 'open', style: 'open', custom: '', ap: false })
    return alternatives.sort((a, b) => Number(b.update.style === intent.fallback) - Number(a.update.style === intent.fallback) || a.missed.length - b.missed.length)
  }, [line, pack, series, us, limits, plans, intent, partners])
  const repair = (update: Partial<Intent>) => {
    patch(update)
    setPanel(undefined)
    returnToCall()
  }
  const replace = (champion: string) => {
    const next = [...(skipped ?? []), champion]
    const ok = banning ? bans.some(b => !next.includes(b.c)) : solve(props.field, next).count > 0
    setBrowse({ source: props.field, skipped: ok ? next : skipped ?? [], error: ok ? '' : 'No legal replacement. Review pins or change the plan.' })
  }
  const restore = () => setBrowse({ source: props.field, skipped: skipped?.slice(0, -1) ?? [] })
  const drag = useRef<{ x: number; y: number; c: string; source: Field } | null>(null)
  function startDrag(e: PointerEvent<HTMLDivElement>, c: string) {
    if (!ours || e.button !== 0 || !e.isPrimary) return
    drag.current = { x: e.clientX, y: e.clientY, c, source: field }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function moveDrag(e: PointerEvent<HTMLDivElement>, c: string) {
    const pos = drag.current
    if (!pos || pos.c !== c || !e.isPrimary || pos.source !== field) return
    const dx = e.clientX - pos.x
    const active = Math.abs(dx) >= 48 && Math.abs(dx) >= Math.abs(e.clientY - pos.y) * 1.4
    e.currentTarget.style.translate = Math.max(-65, Math.min(65, dx)) + 'px'
    e.currentTarget.dataset.gesture = active ? dx < 0 ? 'Skip' : skipped?.length ? 'Restore' : '' : ''
  }
  function finishDrag(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary) return
    const pos = drag.current
    drag.current = null
    e.currentTarget.style.translate = ''
    delete e.currentTarget.dataset.gesture
    if (e.type !== 'pointerup' || !pos || pos.source !== field || !now.includes(pos.c)) return
    const dx = e.clientX - pos.x
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(e.clientY - pos.y) * 1.4) return
    if (dx < 0) replace(pos.c)
    else if (skipped?.length) restore()
  }
  const pin = (r: Role, c: string) => {
    const pins = { ...intent.pins }
    if (pins[r]) delete pins[r]
    else pins[r] = c
    patch({ pins })
  }
  const why = (r: Role | null) => { setDetail(r); open('why') }
  const mix = mixOf(line.best)
  const other = result?.strongest
  const showOther = other && other.window.picks.join() !== now.join() && (!intent.hold || !other.window.roles.includes(intent.hold))
  const bottom = partners?.pair('bottom', line.best.bot!, line.best.support!)
  const river = partners?.pair('river', line.best.jungle!, line.best.mid!)
  const duoLane = call?.roles[0] === 'bot' && call.roles[1] === 'support' ? 'bottom' :
    call?.roles[0] === 'jungle' && call.roles[1] === 'mid' ? 'river' : null
  const duo = duoLane && partners?.pair(duoLane, now[0], now[1])
  const otherLane = duoLane === 'bottom' ? 'river' : 'bottom'
  const showPair = otherLane === 'river' ? river : bottom
  const close = () => open(null)
  const total = Object.values(intent.checks).filter(Boolean).length
  const log = game.actions.filter(a => a.team === them && a.kind === 'pick').map(a => a.champion)
  const completed = !turn
  const mainAction = picking ? now.length === 2 ? 'Lock both' : 'Lock pick' : banning ? 'Confirm ban' : 'Record ' + turn?.kind
  const currentRole = dialog && ROLES.includes(dialog as Role) ? dialog as Role : null
  const nextRole = currentRole && [...ROLES.slice(ROLES.indexOf(currentRole) + 1), ...ROLES.slice(0, ROLES.indexOf(currentRole))]
    .find(r => !intent.checks[r])
  const replyTitle = !ours ? 'Their ' + turn?.kind + 's' : !line.count ? fits.length ? 'Compare plans' : 'Bans' : banning ? 'Ban options' : 'Test replies'
  return <section ref={desk} className="desk" aria-label="Adaptive draft" id="live-draft" tabIndex={-1} data-through={intent.through} data-style={intent.custom || intent.style}>
    <div className="desk-tools">
      <label>Play through<select aria-label="Play through" value={intent.through} onChange={e => patch({ through: e.target.value as Intent['through'] })}>{labels(THROUGH)}</select></label>
      <label>How we win<select aria-label="How we win" value={intent.custom ? 'file:' + intent.custom : intent.style} onChange={e => {
        const v = e.target.value
        patch(v.startsWith('file:') ? { custom: v.slice(5) } : { style: v as Intent['style'], custom: '' })
      }}>{labels(STYLE)}<optgroup label="Full templates">{plans.map(p => <option key={p.id} value={'file:' + p.id}>Plan · {p.name}</option>)}</optgroup></select></label>
      <button className="ghost plan-settings" aria-label="Plan settings" onClick={() => open('settings')}>
        <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M2 5h4m4 0h8M2 15h8m4 0h4"/><circle cx="8" cy="5" r="2"/><circle cx="12" cy="15" r="2"/></svg>
        <span>Plan settings</span>{intent.ap || intent.hold || Object.keys(intent.avoidInto).length ? ' •' : ''}</button>
      <button className="ghost find-duos" aria-label="Duo finder" onClick={() => duoFinder()}>
        <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m8 12 4-4M7 8l-3 3a3.54 3.54 0 0 0 5 5l3-3m-4-6 3-3a3.54 3.54 0 0 1 5 5l-3 3"/></svg>
        Duo finder</button>
      <button className="link quick-pick" onClick={props.manual} disabled={!turn} aria-keyshortcuts="/">Manual entry <kbd>/</kbd></button>
      <span className="history">
        <button type="button" onClick={props.undo} disabled={!props.undo} aria-keyshortcuts="Control+Z" aria-label="Undo">
          <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M8 3 3 8l5 5M3 8h9a5 5 0 0 1 0 10h-2"/></svg><span>Undo</span>
        </button>
        <button type="button" onClick={props.redo} disabled={!props.redo} aria-keyshortcuts="Control+Y" aria-label="Redo">
          <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m12 3 5 5-5 5m5-5H8a5 5 0 0 0 0 10h2"/></svg><span>Redo</span>
        </button>
      </span>
    </div>
    <div className="desk-grid" data-panel={showFive ? 'lineup' : 'replies'}>
      <div className="desk-main">
        <div className={'draft-call' + (!ours && turn ? ' their-call' : '')}>
          <TurnTrack series={series} us={us} width={now.length} />
          <div className="call-tag"><span>{completed ? 'Draft complete' : (ours ? 'Your ' : opponent + ' · ') + turn.kind + (now.length > 1 ? 's' : '') + ' · Slot ' + (game.actions.length + 1) + (now.length > 1 ? ' + ' + (game.actions.length + 2) : '')}</span>
            <span>{line.count ? fmt(line.count) + ' legal ' + (line.count === 1 ? 'lineup' : 'lineups') : 'Plan conflict'}</span></div>
          {!line.count && <div className="no-fit"><h2>No lineup fits this plan</h2><p role="status">{diagnosis(field)}</p>
            {fits.length > 0 && <p className="repair-label">Keep all locks and try</p>}
            <div className="wish-list">{fits.slice(0, 5).map(a => <button key={a.label} onClick={() => repair(a.update)}>{a.label}</button>)}
              <button onClick={props.editPools}>Edit player pools</button><button onClick={props.onPlans}>Review limits</button></div></div>}
          {completed && line.count > 0 && <Tactics live={{ field, line, intent }} />}
          {!completed && now.length > 0 && <>
            <div className="takes" aria-live="polite">
              {now.map((c, i) => <div key={c} className="take" onPointerDown={e => startDrag(e, c)}
                onPointerMove={e => moveDrag(e, c)} onPointerUp={finishDrag} onPointerCancel={finishDrag}>
                <Portrait champion={c} size={68} decorative /><div><small>{call ? call.roles[i] + ' · ' + player(call.roles[i]) : banning ? 'Ban target' : 'Forecast · ' + Math.round(100 * replies[0].p) + '%'}</small>
                  <strong>{c}</strong></div></div>)}
              {duoLane && duo && duo.games >= 10 && <button className="pair-evidence" onClick={() => duoFinder(duoLane, duo)}>
                <b>{fmt(duo.games)}</b> pro games together
                <small>{Math.round(100 * duo.games / duo.left)}% of {duo.a} drafts ↗</small>
              </button>}
            </div>
            {banning && ban?.target && <p className="subtle">{opponent} · {ban.target.role} has {ban.target.left} eligible {ban.target.left === 1 ? 'pick' : 'picks'} before this ban.</p>}
            {picking && <p className="subtle">{call.roles.map((r, i) => [now[i], jobs(field, r, now[i]).join(' + ') || 'Pool fit'].join(' · ')).join('     /     ')}</p>}
            <div className="take-actions">
              <button className="primary" onClick={() => play(now)}>{mainAction}</button>
              {now.length > 1 && now.map(c => <button key={c} className="ghost" onClick={() => play([c])}>{c} only</button>)}
              {ours && <button className="ghost swipe-action" title={'Skip ' + swipeTarget + ' for this turn. You can also drag a champion left.'} aria-keyshortcuts="ArrowLeft ArrowRight" onClick={() => replace(swipeTarget)}
                onKeyDown={e => {
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                  e.preventDefault()
                  if (e.key === 'ArrowLeft') replace(swipeTarget)
                  else if (skipped?.length) restore()
                }}>← Swipe</button>}
              {!!skipped?.length && <button className="link" onClick={restore}>Restore {skipped.at(-1)}</button>}
              <button className="link" onClick={() => why(null)}>{ours ? 'Why?' : 'Our plan'}</button>
            </div>
            {active?.error && <p className="limit-warning" role="status">{active.error}</p>}
          </>}
          {stage && picking && line.count > 0 && <p className="on-stage">
            {staged ? <>{teamName} locked {stage.picks.length > 1 ? 'this pair' : stage.picks[0]} on stage and {stage.won ? 'won' : 'lost'} the game.</>
              : <><span>On stage, {teamName} locked <b>{stage.picks.join(' + ')}</b> and {stage.won ? 'won' : 'lost'} the game.</span>
                {experience(field, stage, line.best).map(e => <span key={e.role}>{player(e.role)}: {e.picked} {e.games} stage {e.games === 1 ? 'game' : 'games'}, {e.call} {e.callGames}.</span>)}</>}
            {staged && beforeStage ? <button className="link" onClick={() => { change(beforeStage); setBeforeStage(null) }}>Back to my plan</button>
              : compared && <button className="link" onClick={() => { setBeforeStage(intent); patch(compared) }}>
                {compared.through || compared.style ? 'Open it with ' + [compared.through && THROUGH[compared.through], compared.style && STYLE[compared.style]].filter(Boolean).join(' · ') : 'Open it'}</button>}
          </p>}
        </div>
        {!completed && <div className="panel-toggle" role="group" aria-label="Draft panels">
          <button aria-pressed={showFive} onClick={() => setPanel({ series, showFive: true })}>Our five · {total}/5</button>
          <button aria-pressed={!showFive} onClick={() => setPanel({ series, showFive: false })}>{replyTitle}</button>
          <button onClick={openLog} aria-controls="draft-log">Log ↓</button>
        </div>}
        <div className="lineup-panel">
        <div className="five-head"><h2>{teamName}’s five</h2>
          <span>{total}/5 checked in · Game {series.games.length} only</span><button className="link" onClick={props.editPools}>Edit pools</button>
        </div>
        <div className="five-lines">
          {ROLES.map(r => {
            const c = line.best[r] ?? lockedRoles[r], h = intent.checks[r], locked = c && field.locks.includes(c), activePick = c && call?.picks.includes(c)
            const msg = invites.slots[r]?.incoming ? 'Review reply →' : summary(h)
            return <div key={r} className={'five-row' + (locked ? ' locked' : activePick ? ' queued' : '')}>
              <button className="check-name" onClick={() => open(r)} aria-label={'Check in ' + player(r) + ' ' + r}><small>{r}{locked ? ' · in' : activePick ? ' · now' : ''}</small><b>{player(r)}</b></button>
              {c ? <button className="role-pick" disabled={!line.count} onClick={() => why(r)} aria-label={'Why ' + c + ' ' + r}>
                <Portrait key={c} champion={c} size={37} decorative /><span><b>{c}</b><small>{!line.count ? 'Projected role' : previous[r] && previous[r] !== c ? 'was ' + previous[r] : jobs(field, r, c).join(' · ') || (field.lists[r].find(o => o.c === c)?.stage ?? 0) + ' stage games'}</small></span></button>
                : <span className="subtle">{field.lists[r].length} options</span>}
              <button className={'check-choice' + (invites.slots[r]?.incoming ? ' incoming' : line.missed.includes(r) ? ' unmet' : h ? ' confirmed' : '')} onClick={() => open(r)} title={msg}
                aria-label={player(r) + ' · ' + msg + (line.missed.includes(r) ? ' · Discuss' : '')}>
                {line.missed.includes(r) ? 'Discuss · ' : ''}{msg}</button>
              <span className="row-tools">
                {((c && !!line.count) || intent.pins[r]) && <button aria-pressed={!!intent.pins[r]} aria-label={(intent.pins[r] ? 'Unpin ' : 'Pin ') + r} onClick={() => pin(r, c ?? '')}>{intent.pins[r] ? 'Unpin' : 'Pin'}</button>}
                {c && !locked && !intent.pins[r] && !banning && <button aria-label={'Replace ' + c} onClick={() => replace(c)}>Replace</button>}
                {locked && <span>Locked</span>}
              </span>
            </div>
          })}
        </div>
        <div className="mix-line">{mix?.text}{mix?.oneSided && ' · One damage type'}{!line.count && 'Locked · ' + (field.locks.join(', ') || 'None')}
          {showPair && showPair.games >= 10
            ? <button className="link" onClick={() => duoFinder(otherLane, showPair)}>{showPair.a} + {showPair.b} · {fmt(showPair.games)} together ↗</button>
            : <button className="link" onClick={() => duoFinder()}>Explore champion pairs ↗</button>}</div>
        </div>
      </div>
      <aside className="response" aria-busy={!!query && !review}>
        <div className="foe"><span className="kicker">{opponent} · {log.length}/5</span><Faces names={log} size={30} /></div>
        {picking && call ? <>
          <h2>{review?.refuge ? 'Before the next bans' : field.locks.length + now.length === 5 && game.actions.length + now.length === 20 ? 'Final pick' : 'Test their reply'}</h2>
          {review ? <>
            <p className="subtle">{review.refuge ? review.refuge === 3 ? 'Your plan survives any two bans.' : 'They can close this plan with ' + (review.refuge === 1 ? 'one ban.' : 'two bans.') :
              review.branches.length ? 'Your plan still works after ' + (review.branches.filter(b => !b.stress).length - review.lost) + ' of ' + review.branches.filter(b => !b.stress).length + ' likely replies.' : 'No more replies.'}
              {' '}{result?.count === 1 ? 'One pick order' : result?.count + ' pick orders'} compared.</p>
            {review.branches.length > 0 && <p className="apply-label">{review.refuge ? 'Denial test · preview only' : 'Select to play both sides · Undo reverses all'}</p>}
            {[...review.branches].sort((a, b) => Number(b.stress) - Number(a.stress)).map(b =>
              <button key={b.actions.join()} className={'reply' + (b.stress ? ' stress' : '')} disabled={!!review.refuge}
                onClick={() => play([...now, ...b.actions])}>
                <Faces names={b.actions} /><span>{b.actions.join(' + ')}<small>{b.stress ? 'Denial test · ' : ''}{!b.line.count ? 'Plan closes' : !b.changed.length ? 'Same five' : b.changed.map(r => r + ' → ' + b.line.best[r]).join(', ')}</small></span>
                {!review.refuge && <span aria-hidden>↗</span>}
              </button>)}
            {showOther && <button className="alt-line" onClick={() => setBrowse({ source: props.field, skipped: skipped ?? [], preferred: other.window })}>
              Compare {other.window.picks.join(' + ')} · {other.refuge ? 'survives ' + (other.refuge === 3 ? 'any two bans' : other.refuge === 2 ? 'any one ban' : 'no ban') : other.lost ? other.lost + (other.lost === 1 ? ' reply closes it' : ' replies close it') : other.changes ? 'open after every reply, ' + other.changes + (other.changes === 1 ? ' change' : ' changes') : 'same five after every reply'}</button>}
          </> : <p className="subtle" role="status">Testing opponent responses…</p>}
        </> : turn && !ours ? <>
          <h2>Record their {turn.kind}</h2><p className="subtle">Forecast from draft history. Choose what they played.</p>
          {replies.map(x => <button key={x.c} className="reply" onClick={() => play([x.c])}>
            <Portrait champion={x.c} size={34} decorative /><b>{x.c}</b><span>{Math.round(x.p * 100)}%</span></button>)}
        </> : banning && ban ? <>
          <h2>Other safe bans</h2><p className="subtle">Each leaves your plan playable on its own.</p>
          {bans.filter(b => !skipped?.includes(b.c) && b.c !== ban.c).slice(0, 5).map(b => <button className="reply" key={b.c} onClick={() => play([b.c])}>
            <Portrait champion={b.c} size={34} decorative /><span>{b.c}</span><small>{b.target?.role} · Ban ↗</small></button>)}
        </> : fits.length && !completed ? <>
          <h2>Compare plans</h2>
          <p className="subtle">Each option keeps your locks. Choose one to change the plan.</p>
          {fits.map(a => <button key={a.label} className="repair-preview" onClick={() => repair(a.update)}>
            <span><b>{a.label}</b> · {fmt(a.count)} {a.count === 1 ? 'lineup' : 'lineups'}</span>
            <Faces names={a.five} size={26} />
            <small>{a.five.join(' · ')}</small>
            {!!a.missed.length && <small className="them">Discuss with {a.missed.map(player).join(', ')}</small>}
          </button>)}
        </> : <><h2>{completed ? 'Ready for review' : 'Protect your locks'}</h2><p className="subtle">{completed ? 'Record the result below. Player check-ins reset for the next game.' : 'Change strategy or record the real action with manual entry.'}</p></>}
        <div className="action-strip"><span className="kicker">Current bans</span><Faces names={game.actions.filter(a => a.kind === 'ban').map(a => a.champion)} size={25} /></div>
      </aside>
    </div>
    {currentRole && <PlayerDialog key={currentRole} player={{ role: currentRole, name: player(currentRole), game: series.games.length, pool: props.field.pools[currentRole] }}
      previous={intent.checks[currentRole]} invites={invites} close={close} nextName={nextRole ? player(nextRole) : undefined}
      save={(check, advance) => { patch({ checks: { ...intent.checks, [currentRole]: check } }); open(advance && nextRole ? nextRole : null) }} />}
    {dialog === 'duos' && <PartnersPanel initial={duoTab} field={props.field} data={partners} close={close} choose={fixed => { patch({ pins: { ...intent.pins, ...fixed } }); close() }} />}
    {dialog === 'why' && <Dialog open title={field.plan.name} onClose={close} lede="Required jobs come first, then player requests, experience, recent pairings and observed matchups.">
      {!detail && <p className="fight-call">{fightCall(field, line)}</p>}
      {field.plan.requires.map(q => <p className="job-info" key={q.id}>{q.label} · {q.evidence}<small>{q.id === 'build-ap' ? 'Ranked build history' : q.id === 'distinct' ? 'Two different champions' : describe(q.test)}</small></p>)}
      {ROLES.filter(r => !detail || r === detail).map(r => {
        const o = field.lists[r].find(x => x.c === line.best[r])
        if (!o) return null
        const m = o.matchup
        const locked = field.locks.includes(o.c)
        const denied = locked ? null : solve(field, [o.c])
        const request = intent.checks[r]
        const match = request && !o.met && solve({ ...field, lists: { ...field.lists, [r]: field.lists[r].filter(x => x.met) } })
        return <div key={r} className="job-info"><b>{r} · {o.c}</b> · {o.stage} stage games · {jobs(field, r, o.c).join(' + ') || 'Pool fit'}
          {request && <small>{player(r)} · {summary(request)} · {o.met ? 'Fits' : 'Discuss with player'}</small>}
          {match && <small className="tradeoff">{match.count
            ? <>With {match.best[r]}, this request fits. {match.missed.length ? 'Revisit ' + match.missed.map(player).join(' and ') + '’s preferences.' : 'The other requests still fit.'}</>
            : 'No five meets this request with the current plan, locks and limits.'}</small>}
          {field.enemy[r] && <small>Projected into {field.enemy[r]} · {m ? m.wins + ' team wins in ' + m.games + ' games' : 'Too little matchup evidence'}</small>}
          {denied && <small>{denied.count ? 'If denied, ' + denied.best[r] + ' can step in. ' + fmt(denied.count) + ' lineups remain.' : 'Losing this pick closes the current plan.'}</small>}
          {detail && !locked && field.enemy[r] && !intent.pins[r] && <button className="link" onClick={() => {
            patch({ avoidInto: { ...intent.avoidInto, [r]: { own: o.c, enemy: field.enemy[r]! } } })
            close()
          }}>Avoid {o.c} into {field.enemy[r]}</button>}
        </div>
      })}
      {detail && !intent.pins[detail] && <div className="star-list">{props.field.lists[detail].map(o => {
        const possible = solve(props.field, [], { [detail]: o.c })
        if (!possible.count) return null
        return <button key={o.c} onClick={() => { pin(detail, o.c); close() }}>
          <Portrait champion={o.c} size={25} decorative />Pin {o.c}</button>
      })}</div>}
      <p className="subtle">{picking ? 'Pick timing favors narrow pools and practiced duos. A late request gives priority to the other roles. Swipe a portrait left to skip, right to restore.' :
        banning ? 'Bans target heavily played champions in short pools and discount the cost to your own five.' : 'The forecast estimates the next action from prior drafts.'}</p>
      <p className="subtle">Opponent roles are estimates. Pairing and matchup samples cover up to 365 days before {partners?.day ?? pack.asOf}. Team outcomes are descriptive.</p>
    </Dialog>}
    {dialog === 'settings' && <Dialog open title="Plan settings" onClose={close} lede="Changes apply to this game. A fallback is offered only when a full five fits.">
      <div className="check-form">
        {ROLES.map(r => {
          const rule = intent.avoidInto[r]
          if (!rule) return null
          return <div key={r}>Avoid {rule.own} into {rule.enemy} · {r} <button className="link" onClick={() => {
            const avoidInto = { ...intent.avoidInto }
            delete avoidInto[r]
            patch({ avoidInto })
          }}>Remove</button></div>
        })}
        <label><input type="checkbox" checked={intent.ap} onChange={e => patch({ ap: e.target.checked })} /> Require an AP build</label>
        <label>Save counterpick<select value={intent.hold} onChange={e => patch({ hold: e.target.value as Role | '' })}><option value="">No priority</option>{ROLES.map(r => <option key={r}>{r}</option>)}</select></label>
        <label>Preferred fallback<select value={intent.fallback} onChange={e => patch({ fallback: e.target.value as Intent['fallback'] })}><option value="">No preference</option>{labels(STYLE)}</select></label>
        <label>First objective call · visible in Brief<textarea maxLength={240} placeholder="Contest only with both adjacent lanes pushing…" value={intent.instruction} onChange={e => patch({ instruction: e.target.value })} /></label>
        <button className="primary" onClick={close}>Done</button>
      </div>
    </Dialog>}
  </section>
}

function describe(t: import('../core/plans').Test): string {
  if ('tag' in t) return t.tag.join(' or ')
  if ('all' in t) return t.all.map(describe).join(' + ')
  if ('any' in t) return t.any.map(describe).join(' or ')
  return t.trait + (t.min !== undefined ? ' ≥ ' + t.min : '') + (t.max !== undefined ? ' ≤ ' + t.max : '')
}
