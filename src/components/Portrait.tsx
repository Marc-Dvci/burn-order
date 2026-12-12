import sheet from '../data/portraits.json'

type Props = {
  champion: string
  size?: number
  state?: 'burned' | 'banned' | 'picked' | null
  tag?: string
  className?: string
  /** The champion's name is printed next to the image, so the image needs no name of its own. */
  decorative?: boolean
  /** What a screen reader hears; defaults to the champion and its state. */
  label?: string
}

const cells = sheet.cells as Record<string, number>

/** Where a champion sits on the sheet, as a background position. */
function position(cell: number) {
  const column = cell % sheet.columns
  const row = Math.floor(cell / sheet.columns)
  return `${(column / (sheet.columns - 1)) * 100}% ${(row / (sheet.rows - 1)) * 100}%`
}

/** A champion square from the portrait sheet (scripts/portraits.py), or initials for one newer than the sheet. */
export function Portrait({ champion, size = 36, state = null, tag, className = '', decorative = false, label }: Props) {
  const cell = cells[champion]
  return (
    <span className={`portrait ${state ? `is-${state}` : ''} ${className}`} style={{ width: size, height: size }} title={champion}>
      {cell !== undefined
        ? <span className="portrait-face" aria-hidden style={{ backgroundPosition: position(cell), backgroundSize: `${sheet.columns * 100}% ${sheet.rows * 100}%` }} />
        : <span className="portrait-initials" aria-hidden>{champion.slice(0, 2)}</span>}
      {tag && <span className="portrait-tag" aria-hidden>{tag}</span>}
      {!decorative && <span className="sr-only">{` ${label ?? (state ? `${champion}, ${state}` : champion)}; `}</span>}
    </span>
  )
}
