import { useId, useMemo, useState } from 'react'
import type { TeamOption } from '../core/library'
import { rank } from './Palette'

type Props = {
  label: string
  options: TeamOption[]
  value: string
  onChange: (id: string) => void
  exclude?: string
  loading?: boolean
  /** The teams listed before anything is typed; GRID and typed teams by default. */
  featured?: (o: TeamOption) => boolean
  placeholder?: string
}

/** A searchable team list: GRID teams, the coach's own teams, then every library team by league. */
export function TeamPicker({ label, options, value, onChange, exclude, loading = false, featured = o => o.grid || o.custom, placeholder = 'Search 500+ teams by name or league' }: Props) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const chosen = options.find(o => o.id === value)
  const list = useMemo(() => {
    const pool = options.filter(o => o.id !== exclude)
    if (!query.trim()) return pool.filter(featured)
    return pool
      .map(o => ({ o, r: Math.min(rank(query, o.name) ?? 9, (rank(query, o.league) ?? 9) + 2) }))
      .filter(x => x.r < 9)
      .sort((a, b) => a.r - b.r || Number(b.o.grid) - Number(a.o.grid) || b.o.games - a.o.games)
      .slice(0, 30)
      .map(x => x.o)
  }, [options, query, exclude, featured])
  const pick = (o: TeamOption | undefined) => {
    if (!o) return
    onChange(o.id)
    setQuery('')
  }
  return (
    <div className="team-picker">
      <label htmlFor={`${id}-q`}>{label}</label>
      <p className="team-chosen">{chosen ? <><b>{chosen.name}</b> <small>{chosen.league}</small></> : <em>Choose a team</em>}</p>
      <input id={`${id}-q`} value={query} role="combobox" aria-expanded={list.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={list[active] ? `${id}-${active}` : undefined}
        placeholder={loading ? 'Loading the league library…' : placeholder}
        onChange={e => { setQuery(e.target.value); setActive(0) }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, list.length - 1)) }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)) }
          if (e.key === 'Enter') { e.preventDefault(); pick(list[active]) }
        }} />
      <ul id={`${id}-list`} role="listbox" aria-label={`${label}: teams`} className="team-list">
        {list.map((o, i) => (
          <li key={o.id} id={`${id}-${i}`} role="option" aria-selected={o.id === value}
            className={`${i === active ? 'is-active' : ''} ${o.id === value ? 'is-chosen' : ''}`}
            onMouseDown={e => e.preventDefault()} onClick={() => pick(o)}>
            <span>{o.name}</span>
            <small>{o.league}{o.grid ? '' : o.custom ? '' : ` · ${o.games} games`}</small>
          </li>
        ))}
        {!list.length && <li className="team-empty">{query ? `No team matches “${query}”.` : 'No teams.'}</li>}
      </ul>
    </div>
  )
}
