import { useEffect, useMemo, useState } from 'react'
import { ROLES, type Role } from '../core/pack'
import { carriers, TRAIT_INFO, TRAITS, type Candidates, type Plan, type Requirement, type Test } from '../core/plans'
import { ROLE_LABEL } from '../core/scout'
import { Dialog } from './Dialog'

type Props = {
  open: boolean
  onClose: () => void
  builtIn: Plan[]
  custom: Plan[]
  hidden: string[]
  /** Our team's candidates in the current game, to show how many champions meet each requirement. */
  candidates: Candidates
  teamName: string
  onSave: (custom: Plan[], hidden: string[]) => void
}

const TAGS = [...new Set(Object.values(TRAITS).flatMap(t => t.tags))].sort()
type Kind = 'tag' | 'trait' | 'kept'

const kindOf = (test: Test): Kind => ('tag' in test ? 'tag' : 'trait' in test ? 'trait' : 'kept')
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plan'

function blankRequirement(n: number): Requirement {
  return { id: `need-${n}`, label: 'A frontline top', roles: ['top'], count: 1, test: { tag: ['tank', 'juggernaut', 'vanguard', 'warden'] }, evidence: 'tag' }
}

function copyOf(plan: Plan, taken: string[]): Plan {
  let id = `my-${slug(plan.short)}`
  for (let n = 2; taken.includes(id); n++) id = `my-${slug(plan.short)}-${n}`
  return { ...structuredClone(plan), id, name: plan.name, short: `${plan.short}*` }
}

/** The plan library: show or hide the measured plans, and write the team's own from classes and measured traits. */
export function PlanEditor({ open, onClose, builtIn, custom, hidden, candidates, teamName, onSave }: Props) {
  const [mine, setMine] = useState<Plan[]>(custom)
  const [off, setOff] = useState<string[]>(hidden)
  const [selected, setSelected] = useState<string>(builtIn[0]?.id ?? '')
  useEffect(() => { if (open) { setMine(custom); setOff(hidden) } }, [open, custom, hidden])
  const all = useMemo(() => [...builtIn, ...mine], [builtIn, mine])
  const plan = all.find(p => p.id === selected) ?? all[0]
  const editable = !!plan && mine.some(p => p.id === plan.id)
  const edit = (f: (p: Plan) => Plan) => setMine(list => list.map(p => (p.id === plan.id ? f(p) : p)))
  const editReq = (i: number, f: (r: Requirement) => Requirement) => edit(p => ({ ...p, requires: p.requires.map((r, k) => (k === i ? f(r) : r)) }))
  const duplicate = (source: Plan) => {
    const next = copyOf(source, all.map(p => p.id))
    setMine(list => [...list, next])
    setSelected(next.id)
  }
  const create = () => {
    const blank: Plan = { id: '', name: 'Scale and teamfight', short: 'Scale', does: 'Draft champions who win the long game and fight together after 25:00.', requires: [
      { id: 'scaling-carry', label: 'A carry who scales', roles: ['mid', 'bot'], count: 1, test: { trait: 'scaling', min: 65 }, evidence: 'soloq' },
    ], choices: ['Trade early objectives for farm'] }
    const next = { ...copyOf(blank, all.map(p => p.id)), short: 'Scale' }
    setMine(list => [...list, next])
    setSelected(next.id)
  }
  return (
    <Dialog open={open} onClose={onClose} wide title="Plans"
      lede="Eight plans come measured from ranked games. Hide the ones your team never runs, and write your own from champion classes and measured traits."
      footer={<>
        <button type="button" className="link" onClick={create}>New plan</button>
        <span className="grow" />
        <button type="button" className="ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="primary" onClick={() => onSave(mine.filter(p => p.requires.length), off.filter(id => builtIn.some(p => p.id === id)))}>Save plans</button>
      </>}>
      <div className="plan-editor">
        <ul className="plan-list" aria-label="Plans">
          {all.map(p => {
            const isMine = mine.some(m => m.id === p.id)
            return (
              <li key={p.id} className={p.id === plan?.id ? 'is-on' : ''}>
                <button type="button" onClick={() => setSelected(p.id)} aria-current={p.id === plan?.id}>
                  <b>{p.short}</b><small>{isMine ? 'yours' : 'measured'}</small>
                </button>
                {!isMine && (
                  <label className="switch"><input type="checkbox" checked={!off.includes(p.id)}
                    onChange={e => setOff(o => (e.target.checked ? o.filter(x => x !== p.id) : [...o, p.id]))} /> <span className="sr-only">Show {p.short} on the board</span><span aria-hidden>{off.includes(p.id) ? 'hidden' : 'shown'}</span></label>
                )}
              </li>
            )
          })}
        </ul>
        {plan && (
          <div className="plan-form">
            {editable ? (
              <>
                <div className="plan-form-names">
                  <label className="field">Name<input value={plan.name} onChange={e => edit(p => ({ ...p, name: e.target.value }))} /></label>
                  <label className="field short">On the board<input value={plan.short} maxLength={14} onChange={e => edit(p => ({ ...p, short: e.target.value }))} /></label>
                </div>
                <label className="field">What it does<textarea rows={2} value={plan.does} onChange={e => edit(p => ({ ...p, does: e.target.value }))} /></label>
              </>
            ) : (
              <header className="plan-form-head">
                <h3>{plan.name}</h3>
                <p>{plan.does}</p>
                <button type="button" className="ghost" onClick={() => duplicate(plan)}>Duplicate to edit</button>
              </header>
            )}
            <h4>Needs, and how many champions in {teamName}'s pools meet each today</h4>
            <ol className="req-list">
              {plan.requires.map((req, i) => {
                const meet = new Set(carriers(req, candidates).map(c => c.champion)).size
                const kind = kindOf(req.test)
                return (
                  <li key={req.id + i} className="req">
                    {editable ? (
                      <>
                        <div className="req-top">
                          <input aria-label="Requirement" value={req.label} onChange={e => editReq(i, r => ({ ...r, label: e.target.value }))} />
                          <select aria-label="How many" value={req.count} onChange={e => editReq(i, r => ({ ...r, count: Number(e.target.value) }))}>
                            {[1, 2, 3].map(n => <option key={n} value={n}>×{n}</option>)}
                          </select>
                          <button type="button" className="link danger" onClick={() => edit(p => ({ ...p, requires: p.requires.filter((_, k) => k !== i) }))}>Remove</button>
                        </div>
                        <div className="req-roles" role="group" aria-label="Roles">
                          {ROLES.map(role => (
                            <button key={role} type="button" aria-pressed={req.roles.includes(role)} className={req.roles.includes(role) ? 'is-on' : ''}
                              onClick={() => editReq(i, r => ({ ...r, roles: r.roles.includes(role) ? r.roles.filter(x => x !== role) : ROLES.filter(x => x === role || r.roles.includes(x)) as Role[] }))}>
                              {ROLE_LABEL[role]}
                            </button>
                          ))}
                        </div>
                        <div className="req-test">
                          <select aria-label="Test" value={kind} onChange={e => {
                            const k = e.target.value as Kind
                            if (k === 'tag') editReq(i, r => ({ ...r, test: { tag: ['tank'] }, evidence: 'tag' }))
                            if (k === 'trait') editReq(i, r => ({ ...r, test: { trait: 'roam', min: 60 }, evidence: 'soloq' }))
                          }}>
                            <option value="tag">Champion class</option>
                            <option value="trait">Measured in ranked games</option>
                            {kind === 'kept' && <option value="kept">As in the measured plan</option>}
                          </select>
                          {'tag' in req.test && (
                            <span className="req-tags">
                              {TAGS.map(t => {
                                const on = 'tag' in req.test && req.test.tag.includes(t)
                                return <button key={t} type="button" aria-pressed={on} className={on ? 'is-on' : ''}
                                  onClick={() => editReq(i, r => ({ ...r, test: { tag: on ? (r.test as { tag: string[] }).tag.filter(x => x !== t) : [...(r.test as { tag: string[] }).tag, t] } }))}>{t}</button>
                              })}
                            </span>
                          )}
                          {'trait' in req.test && (
                            <span className="req-trait">
                              <select aria-label="Measure" value={req.test.trait} onChange={e => editReq(i, r => ({ ...r, test: { ...(r.test as { trait: string; min?: number }), trait: e.target.value } }))}>
                                {TRAIT_INFO.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                              </select>
                              <label>top <input type="number" min={0} max={95} step={5} value={100 - (req.test.min ?? 50)}
                                onChange={e => editReq(i, r => ({ ...r, test: { ...(r.test as { trait: string }), min: 100 - Math.max(5, Math.min(100, Number(e.target.value) || 50)) } }))} />% of champions in the role</label>
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <p><b>{req.label}</b>{req.count > 1 ? ` ×${req.count}` : ''} <small>{req.roles.map(r => ROLE_LABEL[r]).join(', ')}</small></p>
                    )}
                    <p className={`req-meet ${meet < req.count ? 'is-none' : meet <= 2 ? 'is-thin' : ''}`}>{meet} champion{meet === 1 ? '' : 's'} in {teamName}'s pools</p>
                  </li>
                )
              })}
            </ol>
            {editable && <button type="button" className="link" onClick={() => edit(p => ({ ...p, requires: [...p.requires, blankRequirement(p.requires.length + 1)] }))}>Add a need</button>}
            {editable && <button type="button" className="link danger" onClick={() => { setMine(list => list.filter(p => p.id !== plan.id)); setSelected(builtIn[0]?.id ?? '') }}>Delete this plan</button>}
          </div>
        )}
      </div>
    </Dialog>
  )
}
