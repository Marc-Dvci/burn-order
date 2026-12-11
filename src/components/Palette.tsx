import { useEffect, useMemo, useRef, useState } from 'react'

export type Command = {
  id: string
  label: string
  group: string
  hint?: string
  keys?: string
  keywords?: string
  run: () => void
}

type Props = {
  open: boolean
  onClose: () => void
  commands: Command[]
  /** Extra results computed from the query (champions to pick or ban, teams). */
  search?: (query: string) => Command[]
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, '')

/** Lower is better; null when the command does not match. Word starts beat substrings beat scattered letters. */
export function rank(query: string, text: string): number | null {
  const q = norm(query).trim()
  if (!q) return 0
  const t = norm(text)
  if (t.startsWith(q)) return 0
  if (t.split(' ').some(w => w.startsWith(q))) return 1
  if (t.includes(q)) return 2
  let i = 0
  for (const ch of t) if (ch === q[i]) i++
  return i === q.length && q.length >= 3 ? 3 : null
}

/** Ctrl+K: every view, action, team and plan by typing a few letters. */
export function Palette({ open, onClose, commands, search }: Props) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      setQuery('')
      setActive(0)
      window.setTimeout(() => input.current?.focus(), 0)
    }
    if (!open && d.open) d.close()
  }, [open])
  const results = useMemo(() => {
    const scored = commands
      .map(c => ({ c, r: rank(query, `${c.label} ${c.keywords ?? ''}`) }))
      .filter((x): x is { c: Command; r: number } => x.r !== null)
      .sort((a, b) => a.r - b.r || (a.c.group === 'Teams' && b.c.group === 'Teams' ? a.c.label.length - b.c.label.length : 0))
      .map(x => x.c)
    // scattered letters only when nothing reads better
    const close = scored.filter(c => (rank(query, `${c.label} ${c.keywords ?? ''}`) ?? 9) < 3)
    if (close.length >= 3) scored.splice(0, scored.length, ...close)
    const extra = query.trim() && search ? search(query) : []
    const list = query.trim() ? [...extra, ...scored] : scored.filter(c => c.group !== 'Teams')
    return list.slice(0, 40)
  }, [commands, query, search])
  const run = (c: Command | undefined) => {
    if (!c) return
    onClose()
    window.setTimeout(c.run, 0)
  }
  let lastGroup = ''
  return (
    <dialog ref={dialog} className="palette" aria-label="Command palette" onClose={onClose} onCancel={e => { e.preventDefault(); onClose() }}
      onClick={e => { if (e.target === dialog.current) onClose() }}>
      {open && (
        <div className="palette-body">
          <input ref={input} value={query} role="combobox" aria-label="Search commands" aria-expanded aria-controls="palette-list" aria-autocomplete="list"
            aria-activedescendant={results[active] ? `cmd-${active}` : undefined}
            placeholder="Type a view, an action, a team, a plan or a champion"
            onChange={e => { setQuery(e.target.value); setActive(0) }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)) }
              if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)) }
              if (e.key === 'Enter') { e.preventDefault(); run(results[active]) }
            }} />
          <ul id="palette-list" role="listbox" aria-label="Commands">
            {results.map((c, i) => {
              const head = c.group !== lastGroup ? c.group : null
              lastGroup = c.group
              return (
                <li key={c.id} role="presentation">
                  {head && <p className="palette-group" aria-hidden>{head}</p>}
                  <button type="button" id={`cmd-${i}`} role="option" aria-selected={i === active} tabIndex={-1}
                    className={i === active ? 'is-active' : ''} onMouseMove={() => setActive(i)} onClick={() => run(c)}>
                    <span>{c.label}</span>
                    {c.hint && <small>{c.hint}</small>}
                    {c.keys && <kbd>{c.keys}</kbd>}
                  </button>
                </li>
              )
            })}
            {!results.length && <li className="palette-empty">Nothing matches “{query}”.</li>}
          </ul>
          <p className="palette-foot"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>Enter</kbd> run · <kbd>Esc</kbd> close</p>
        </div>
      )}
    </dialog>
  )
}
