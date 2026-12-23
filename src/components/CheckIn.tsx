import { useEffect, useRef, useState } from 'react'
import { blank, interpret, WISH, type CheckIn, type Wish } from '../core/checkin'
import { encode, exchange, readInvite, readReply, token, type Invite, type ResponseData } from '../core/invite'
import type { Five } from '../core/lineup'
import type { Role } from '../core/pack'
import { Dialog } from './Dialog'
import { Portrait } from './Portrait'
import { BrandMark } from './Brand'
import { TRAITS } from '../core/plans'

type Player = { role: Role; name: string; pool: string[]; game: number }
type Slot = { invite: Invite; key?: string; incoming?: ResponseData; accepted: number; offline?: boolean }
export function useInvites(scope: string) {
  const [slots, setSlots] = useState<Five<Slot>>({})
  const [busy, setBusy] = useState(false)
  const active = useRef(scope)
  useEffect(() => {
    if (active.current !== scope) {
      active.current = scope
      setSlots({})
      setBusy(false)
    }
  }, [scope])
  const update = (role: Role, patch: Partial<Slot>) => setSlots(old => ({ ...old, [role]: { ...old[role]!, ...patch } }))
  async function create(player: Player) {
    setBusy(true)
    const id = token()
    const { role, pool, name, game } = player
    let key: string | undefined
    try { key = (await exchange('create', JSON.stringify({ key: id, pool }))).key } catch { /* static host */ }
    if (active.current !== scope) return
    const invite = { role, name, pool, game, live: !!key, token: id, expires: Date.now() + 1800000 }
    setSlots(old => ({ ...old, [role]: { invite, key, accepted: 0 } }))
    setBusy(false)
  }
  useEffect(() => {
    if (!Object.keys(slots).length) return
    let live = true
    const id = setInterval(() => {
      for (const slot of Object.values(slots)) {
        const { role, expires } = slot.invite
        if (Date.now() >= expires) {
          setSlots(old => { const next = { ...old }; delete next[role]; return next })
          continue
        }
        if (!slot.key) continue
        void exchange(slot.key).then(({ reply }) => {
          if (!live || active.current !== scope) return
          const incoming = reply && readReply(reply, slot.invite)
          if (incoming && incoming.version > (slot.incoming?.version ?? slot.accepted)) update(role, { incoming, offline: false })
          else if (slot.offline) update(role, { offline: false })
        }, () => { if (live && !slot.offline) update(role, { offline: true }) })
      }
    }, 1800)
    return () => { live = false; clearInterval(id) }
  }, [slots, scope])
  return { slots, update, create, busy }
}

function Copy({ value, title }: { value: string; title: string }) {
  const [state, set] = useState('')
  return <div className="check-copy"><input aria-label={title} readOnly value={value} onFocus={e => e.target.select()} />
    <button className="ghost" onClick={async () => {
      try { await navigator.clipboard.writeText(value); set('Copied') } catch { set('Select and copy the text') }
    }}>{state || title}</button></div>
}

export function PlayerDialog({ player, previous, invites, close, save, nextName }: {
  player: Player; previous?: CheckIn; invites: ReturnType<typeof useInvites>; close: () => void
  save: (c?: CheckIn, advance?: boolean) => void; nextName?: string
}) {
  const { role, name, game, pool } = player
  const slot = invites.slots[role]
  const [imported, setImported] = useState<ResponseData | null>(null)
  const [editing, setEditing] = useState<ResponseData | null | undefined>()
  const [local, setLocal] = useState({ value: previous, note: '' })
  const [bad, setBad] = useState(false)
  const pending = imported && imported.version > (slot?.incoming?.version ?? 0) ? imported : slot?.incoming
  const candidate = pending && slot && pending.token === slot.invite.token ? pending : undefined
  const incoming = editing === undefined ? candidate : editing
  const newer = candidate && candidate.version !== incoming?.version
  return <Dialog open onClose={close} title={name + ' · ' + role} className="player-dialog" lede={'Game ' + game + ' only. Only confirmed choices count.'}>
    {newer ? <div className="callout" role="status">A new reply arrived. Your edits are still here.
      <button className="link" onClick={() => setEditing(candidate)}>Review reply</button></div> :
      incoming && <div className="callout" role="status">Player response ready for review. Confirm to use it.
        <button className="link" onClick={() => setEditing(null)}>Keep current settings</button></div>}
    <CheckForm key={incoming?.version ?? 'local'} pool={pool} initial={incoming?.check ?? local.value} initialNote={incoming ? '' : local.note} nextName={nextName}
      touch={(value, note) => {
        setEditing(incoming ?? null)
        if (!incoming) setLocal({ value, note })
      }} submit={(check, advance) => {
      if (slot && incoming && !newer) invites.update(role, { incoming: undefined, accepted: incoming.version })
      save(check, advance)
    }} clear={previous ? () => save() : undefined} />
    <details className="invite-tools"><summary>Invite this player on another device</summary>
      <p>Send this private link only to {name}. It includes the current role pool and expires in 30 minutes. Use the same reachable host on both devices.</p>
      {!slot ? <button className="ghost" disabled={invites.busy} onClick={() => void invites.create(player)}>Create player link</button> : <>
        <Copy title="Copy player link" value={new URL('./', document.baseURI).href + '#player=' + encode(slot.invite)} />
        <p>{slot.key && !slot.offline ? 'Listening for a response. You can close this panel.' : 'Use a response code to bring their choices back.'}</p>
        <input aria-label="Player response code" placeholder="Paste a response code" onChange={e => {
          const reply = readReply(e.target.value, slot.invite)
          const ok = reply && reply.version > slot.accepted
          setBad(!ok)
          if (ok) setImported(reply)
        }} />
        {bad && <p role="alert">This code is invalid, expired or already used.</p>}
      </>}
    </details>
  </Dialog>
}

function CheckForm({ pool, initial, initialNote, submit, clear, player, nextName, touch, busy }: {
  pool: string[]; initial?: CheckIn; submit: (check: CheckIn, advance?: boolean) => void; clear?: () => void; player?: boolean
  initialNote?: string; nextName?: string; touch?: (check: CheckIn, note: string) => void; busy?: boolean
}) {
  const [value, set] = useState(initial ?? blank)
  const [note, setNote] = useState(initialNote ?? '')
  const [hint, setHint] = useState('')
  const patch = (p: Partial<CheckIn>, words = note) => {
    const updated = { ...value, ...p }
    touch?.(updated, words)
    set(updated)
  }
  const names = [...new Set([...pool, value.veto, value.avoid, ...value.stars].filter(Boolean))]
  const allowed = (c: string) => c !== value.veto && (!value.melee || TRAITS[c]?.tags.includes('melee'))
  const conflict = value.stars.some(c => !allowed(c) || c === value.avoid)
  const count = pool.filter(allowed).length
  const interpretNote = () => {
    if (!note.trim()) return
    const result = interpret(note, pool)
    setHint(result.hint || 'Review the highlighted choices before confirming.')
    patch(result.patch, '')
    setNote('')
  }
  return <div className="check-form">
    <div className="check-copy"><input value={note} aria-label="What would you like to play?" placeholder="I’m sharp today, I can carry…" maxLength={220}
      onChange={e => { touch?.(value, e.target.value); setNote(e.target.value) }} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) interpretNote() }} />
      <button className="ghost" disabled={!note.trim()} onClick={interpretNote}>Interpret</button></div>
    {hint && <p role="status">{hint}</p>}
    <div className="wish-list" role="group" aria-label="Play preference">{(Object.keys(WISH) as Wish[]).map(w =>
      <button key={w} aria-pressed={value.wish === w} onClick={() => patch({ wish: w })}>{WISH[w]}</button>)}</div>
    <div className="check-row">
      <label><input type="checkbox" checked={value.melee} onChange={e => patch({ melee: e.target.checked })} /> Melee only</label>
      <label><input type="checkbox" checked={value.late} onChange={e => patch({ late: e.target.checked })} /> Pick late</label>
    </div>
    <p className="check-count">Star up to two favorites <b>{count} of {pool.length} available</b></p>
    <div className="star-list">{names.map(c => {
      const star = value.stars.includes(c)
      return <button key={c} aria-pressed={star} className={!allowed(c) ? 'excluded' : undefined}
        disabled={!star && (value.stars.length === 2 || !allowed(c) || !pool.includes(c))}
        onClick={() => patch({ stars: star ? value.stars.filter(a => a !== c) : [...value.stars, c] })}>
        <Portrait champion={c} size={25} decorative />{star ? '★ ' : ''}{c}{!pool.includes(c) && ' · gone'}</button>
    })}</div>
    <div className="check-row">{(['avoid', 'veto'] as const).map(k =>
      <label key={k}>{k === 'avoid' ? 'Rather avoid' : 'Unavailable today'}<select value={value[k]} onChange={e => patch({ [k]: e.target.value })}>
        <option value="">None</option>{names.map(c => <option key={c}>{c}</option>)}</select></label>)}</div>
    <p className={conflict || !count ? 'limit-warning' : undefined}>{conflict ? 'Remove a conflicting favorite first.' : !count ? 'No eligible champions remain. Confirm to flag this for the coach.' : 'Melee only and unavailable are strict limits. Everything else is a preference.'}</p>
    <div className="check-row check-save"><button className="primary" disabled={conflict || busy} onClick={() => note.trim() ? interpretNote() : submit(value)}>{note.trim() ? 'Review request' : busy ? 'Sending…' : player ? 'Send choices' : 'Confirm check-in'}</button>
      {nextName && !note.trim() && <button className="ghost" disabled={conflict} onClick={() => submit(value, true)}>Confirm &amp; next · {nextName} →</button>}
      {clear && <button className="link" onClick={clear}>Clear check-in</button>}</div>
  </div>
}

export function PlayerPage() {
  const [invite] = useState(() => readInvite(location.hash.slice(8)))
  const [code, setCode] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  if (!invite) return <main className="player-page">This player link is invalid or expired. Ask the coach for a fresh one.</main>
  const send = async (check: CheckIn) => {
    if (Date.now() >= invite.expires) return setStatus('This link expired. Ask for a new one.')
    const reply = encode({ token: invite.token, check, version: Date.now() })
    setCode(reply)
    if (invite.live) {
      setBusy(true)
      try { await exchange(invite.token, reply); setStatus('Sent for coach review. You can update your choices here.'); return }
      catch { /* return a code instead */ }
      finally { setBusy(false) }
    }
    setStatus('Send this response code to your coach.')
  }
  return <main className="player-page"><BrandMark /><p className="kicker">Burn Order · Game {invite.game} · {invite.role}</p>
    <h1>{invite.name}, what feels good today?</h1>
    <p>Your coach sees your choices. Your words stay here.</p>
    <CheckForm player busy={busy} pool={invite.pool} submit={check => { if (!busy) void send(check) }} />
    <p role="status">{status}</p>{code && <Copy title="Copy response code" value={code} />}</main>
}
