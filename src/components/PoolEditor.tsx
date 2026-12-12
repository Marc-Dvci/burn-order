import { useEffect, useMemo, useState } from 'react'
import { provenPool, type LibraryTeam, type PoolEdit } from '../core/library'
import { ROLES, type PoolRow, type Role } from '../core/pack'
import { ROLE_LABEL } from '../core/scout'
import { searchChampions } from '../core/search'
import { Dialog } from './Dialog'
import { Portrait } from './Portrait'

/** `under`: too few stage games to count on its own; `forced`: the coach counts it anyway. */
type Row = { champion: string; stage: number; soloq: number; added?: boolean; dropped?: boolean; under?: boolean; forced?: boolean }
type Work = Record<Role, { name: string; rows: Row[] }>

type Props = {
  open: boolean
  onClose: () => void
  teamName: string
  /** The pools as the data has them, before the coach's edits. */
  base: Partial<Record<Role, { name: string; pool: PoolRow[] }>>
  edits: Partial<Record<Role, PoolEdit>>
  /** Stage games a champion needs to count on its own. */
  proven: number
  champions: readonly string[]
  /** A team the coach typed in: its name and players are editable and it can be deleted. */
  custom?: LibraryTeam
  onSave: (edits: Partial<Record<Role, PoolEdit>>) => void
  onSaveTeam: (team: LibraryTeam) => void
  onDeleteTeam?: () => void
}

function workFrom(base: Props['base'], edits: Props['edits'], proven: number): Work {
  const out = {} as Work
  for (const role of ROLES) {
    const b = base[role]
    const e = edits[role] ?? {}
    const drop = new Set(e.drop ?? [])
    const counted = new Set(provenPool(b?.pool ?? [], proven).map(([champion]) => champion))
    const rows: Row[] = (b?.pool ?? []).map(([champion, stage, soloq]) => ({ champion, stage, soloq, dropped: drop.has(champion), under: !counted.has(champion), forced: !!e.add?.includes(champion) }))
      .sort((x, y) => Number(x.under) - Number(y.under))
    for (const c of e.add ?? []) if (!rows.some(r => r.champion === c)) rows.push({ champion: c, stage: 0, soloq: 0, added: true })
    out[role] = { name: e.name ?? b?.name ?? '', rows }
  }
  return out
}

/** A team's five pools: drop champions a player will not play, add practice picks, rename players. */
export function PoolEditor({ open, onClose, teamName, base, edits, proven, champions, custom, onSave, onSaveTeam, onDeleteTeam }: Props) {
  const [work, setWork] = useState<Work>(() => workFrom(base, edits, custom ? 1 : proven))
  const [name, setName] = useState(teamName)
  const [adding, setAdding] = useState<Partial<Record<Role, string>>>({})
  useEffect(() => {
    if (open) { setWork(workFrom(base, edits, custom ? 1 : proven)); setName(teamName); setAdding({}) }
  }, [open, base, edits, teamName, custom, proven])
  const changed = useMemo(() => ROLES.reduce((n, r) => n + work[r].rows.filter(x => x.added || x.dropped || x.forced).length, 0), [work])
  const update = (role: Role, f: (w: Work[Role]) => Work[Role]) => setWork(w => ({ ...w, [role]: f(w[role]) }))
  const add = (role: Role, champion: string) => {
    update(role, w => w.rows.some(r => r.champion === champion)
      ? { ...w, rows: w.rows.map(r => (r.champion === champion ? { ...r, dropped: false, forced: r.under } : r)) }
      : { ...w, rows: [...w.rows, { champion, stage: 0, soloq: 0, added: true }] })
    setAdding(a => ({ ...a, [role]: '' }))
  }
  const save = () => {
    if (custom) {
      const players: LibraryTeam['players'] = {}
      for (const role of ROLES) {
        players[role] = { name: work[role].name.trim() || ROLE_LABEL[role], games: 0, pool: work[role].rows.filter(r => !r.dropped).map(r => [r.champion, r.stage]) }
      }
      onSaveTeam({ ...custom, name: name.trim() || custom.name, players })
      return
    }
    const out: Partial<Record<Role, PoolEdit>> = {}
    for (const role of ROLES) {
      const w = work[role]
      const add = w.rows.filter(r => (r.added || r.forced) && !r.dropped).map(r => r.champion)
      const drop = w.rows.filter(r => !r.added && r.dropped).map(r => r.champion)
      const renamed = w.name.trim() && w.name.trim() !== (base[role]?.name ?? '') ? w.name.trim() : undefined
      if (add.length || drop.length || renamed) out[role] = { ...(add.length ? { add } : {}), ...(drop.length ? { drop } : {}), ...(renamed ? { name: renamed } : {}) }
    }
    onSave(out)
  }
  return (
    <Dialog open={open} onClose={onClose} wide title={custom ? 'Your team' : `${teamName}: player pools`}
      lede={custom
        ? 'Type the players and the champions each one plays. Burn Order plans with these pools exactly.'
        : `Stage games of the past year and recent ranked solo queue. ${proven > 1 ? `Champions with ${proven} or more stage games count; press + to count another, or add a pick a player is practising.` : 'Add the picks your players are practising.'} Drop the ones they will not play. Every board follows.`}
      footer={<>
        {custom && onDeleteTeam && <button type="button" className="link danger" onClick={onDeleteTeam}>Delete this team</button>}
        {!custom && <button type="button" className="link" onClick={() => setWork(workFrom(base, {}, proven))}>Back to the data</button>}
        <span className="grow" />
        <span className="muted">{custom ? '' : `${changed} change${changed === 1 ? '' : 's'}`}</span>
        <button type="button" className="ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="primary" onClick={save}>Save pools</button>
      </>}>
      {custom && (
        <label className="field">Team name<input value={name} onChange={e => setName(e.target.value)} /></label>
      )}
      <div className="pool-editor">
        {ROLES.map(role => {
          const w = work[role]
          const q = adding[role] ?? ''
          const suggestions = q.trim() ? searchChampions(q, champions, 6).filter(c => !w.rows.some(r => r.champion === c && !r.dropped)) : []
          return (
            <section key={role} className="pool-role" aria-label={`${ROLE_LABEL[role]} pool`}>
              <header>
                <span className="eyebrow">{ROLE_LABEL[role]}</span>
                <input className="pool-player" aria-label={`${ROLE_LABEL[role]} player`} value={w.name} placeholder="Player"
                  onChange={e => update(role, x => ({ ...x, name: e.target.value }))} />
              </header>
              <ul className="pool-chips">
                {w.rows.map(r => (
                  <li key={r.champion} className={`${r.dropped ? 'is-dropped' : ''} ${r.added || r.forced ? 'is-added' : ''} ${r.under && !r.forced ? 'is-under' : ''}`}>
                    <Portrait champion={r.champion} size={26} decorative />
                    <span>{r.champion}<small>{r.added ? 'practice' : r.forced ? 'counted by you' : [r.stage ? `${r.stage} stage` : '', r.soloq ? `${r.soloq} solo q` : ''].filter(Boolean).join(' · ') || '–'}</small></span>
                    {r.under && !r.dropped
                      ? <button type="button" className="chip-x" aria-label={`${r.forced ? 'Stop counting' : 'Count'} ${r.champion} for ${w.name || ROLE_LABEL[role]}`}
                        onClick={() => update(role, x => ({ ...x, rows: x.rows.map(y => (y.champion === r.champion ? { ...y, forced: !y.forced } : y)) }))}>{r.forced ? '×' : '+'}</button>
                      : <button type="button" className="chip-x" aria-label={`${r.dropped ? 'Restore' : 'Drop'} ${r.champion} for ${w.name || ROLE_LABEL[role]}`}
                        onClick={() => update(role, x => ({ ...x, rows: r.added ? x.rows.filter(y => y.champion !== r.champion) : x.rows.map(y => (y.champion === r.champion ? { ...y, dropped: !y.dropped } : y)) }))}>{r.dropped ? '↺' : '×'}</button>}
                  </li>
                ))}
                {!w.rows.length && <li className="pool-empty">No champions yet</li>}
              </ul>
              <div className="pool-add">
                <input aria-label={`Add a champion to ${w.name || ROLE_LABEL[role]}'s pool`} placeholder="+ add a champion" value={q}
                  onChange={e => setAdding(a => ({ ...a, [role]: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (suggestions[0]) add(role, suggestions[0]) } }} />
                {suggestions.length > 0 && (
                  <ul className="pool-suggest">
                    {suggestions.map(c => <li key={c}><button type="button" onClick={() => add(role, c)}><Portrait champion={c} size={20} decorative />{c}</button></li>)}
                  </ul>
                )}
              </div>
            </section>
          )
        })}
      </div>
    </Dialog>
  )
}
