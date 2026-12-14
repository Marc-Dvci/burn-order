import { Dialog } from './Dialog'

export const SHORTCUTS: [string, string][] = [
  ['Ctrl K', 'Command palette: views, teams, plans, champions, actions'],
  ['1 2 3 4', 'Plan, Draft, Scout, Brief'],
  ['←↑→↓', 'Move between cells of a board'],
  ['F', 'File the selected plan for its game'],
  ['/', 'Find a champion in the draft'],
  ['Enter', 'Commit the first champion found'],
  ['Ctrl Z / Ctrl Y', 'Undo and redo a draft action'],
  ['N', 'New series'],
  ['L', 'Load a series from Leaguepedia'],
  ['S', 'Suggest a burn order'],
  ['?', 'This list'],
]

export function Shortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts">
      <dl className="shortcuts">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k}><dt>{k.split(' ').map((x, i) => (x === '/' && k.length > 1 ? <span key={i}> / </span> : <kbd key={i}>{x}</kbd>))}</dt><dd>{v}</dd></div>
        ))}
      </dl>
    </Dialog>
  )
}
