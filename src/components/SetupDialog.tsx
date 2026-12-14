import { useEffect, useState } from 'react'
import type { LibraryTeam, TeamOption } from '../core/library'
import type { SeriesState } from '../core/series'
import type { Loaded, WikiMatch } from '../core/wiki'
import { Dialog } from './Dialog'
import { LoadSeries } from './LoadSeries'
import { TeamPicker } from './TeamPicker'

export type SetupMode = 'plan' | 'load'

type Props = {
  open: boolean
  onClose: () => void
  options: TeamOption[]
  loading: boolean
  us: string
  them: string
  onStart: (series: SeriesState, us: string) => void
  onShowcase: () => void
  onNewTeam: () => void
  mode: SetupMode
  onMode: (mode: SetupMode) => void
  /** The Leaguepedia name of the coach's team, to start the series list on it. */
  wikiName: string
  today: string
  onLoaded: (loaded: Loaded, us: string) => void
  onPrepared: (teams: [LibraryTeam, LibraryTeam], match: WikiMatch, us: string) => void
}

/** Set up a series between any two teams (GRID, the league library or the coach's own), or load a real one from Leaguepedia. */
export function SetupDialog({ open, onClose, options, loading, us, them, onStart, onShowcase, onNewTeam, mode, onMode, wikiName, today, onLoaded, onPrepared }: Props) {
  const [ours, setOurs] = useState(us)
  const [theirs, setTheirs] = useState(them)
  const [bestOf, setBestOf] = useState<3 | 5>(5)
  const [blue, setBlue] = useState<'us' | 'them'>('them')
  const [first, setFirst] = useState<'us' | 'them'>('us')
  useEffect(() => { if (open) { setOurs(us); setTheirs(them) } }, [open, us, them])
  const pick = (who: 'us' | 'them') => (who === 'us' ? ours : theirs)
  const ready = ours && theirs && ours !== theirs
  return (
    <Dialog open={open} onClose={onClose} title="New series" wide
      lede={mode === 'load'
        ? 'Any team on Leaguepedia, read live: a played series loads every draft with each player’s pool as it stood that day; a coming one opens with today’s line-ups.'
        : 'Any two teams: the LCS and LEC teams in the GRID data, 500+ teams from the league library, or a team you type in.'}
      footer={<>
        <button type="button" className="link" onClick={onShowcase}>Open the recorded showcase: Cloud9 Kia vs FlyQuest</button>
        <span className="grow" />
        <button type="button" className="ghost" onClick={onClose}>Cancel</button>
        {mode === 'plan' && <button type="submit" form="setup-form" className="primary" disabled={!ready}>Start Game 1</button>}
      </>}>
      <div className="setup-modes" role="group" aria-label="How to start">
        <button type="button" aria-pressed={mode === 'load'} className={mode === 'load' ? 'is-on' : ''} onClick={() => onMode('load')}>Load from Leaguepedia</button>
        <button type="button" aria-pressed={mode === 'plan'} className={mode === 'plan' ? 'is-on' : ''} onClick={() => onMode('plan')}>Plan any matchup</button>
      </div>
      {mode === 'load' && <LoadSeries open={open} options={options} initial={wikiName} today={today} onLoaded={onLoaded} onPrepared={onPrepared} />}
      {mode === 'plan' && <form id="setup-form" className="setup" onSubmit={e => {
        e.preventDefault()
        if (!ready) return
        onStart({ bestOf, teams: [ours, theirs], games: [{ blue: pick(blue), first: pick(first), actions: [], winner: null }] }, ours)
      }}>
        <div className="setup-teams">
          <TeamPicker label="Your team" options={options} value={ours} onChange={setOurs} exclude={theirs} loading={loading} />
          <TeamPicker label="Opponent" options={options} value={theirs} onChange={setTheirs} exclude={ours} loading={loading} />
        </div>
        <button type="button" className="link" onClick={onNewTeam}>Type in a team that is not listed</button>
        <div className="setup-rules">
          <fieldset>
            <legend>Format</legend>
            {([5, 3] as const).map(n => <label key={n}><input type="radio" name="bestof" checked={bestOf === n} onChange={() => setBestOf(n)} /> Best of {n}</label>)}
          </fieldset>
          <fieldset>
            <legend>Game 1 blue side</legend>
            <label><input type="radio" name="blue" checked={blue === 'us'} onChange={() => setBlue('us')} /> Your team</label>
            <label><input type="radio" name="blue" checked={blue === 'them'} onChange={() => setBlue('them')} /> Opponent</label>
          </fieldset>
          <fieldset>
            <legend>Drafts first</legend>
            <label><input type="radio" name="first" checked={first === 'us'} onChange={() => setFirst('us')} /> Your team</label>
            <label><input type="radio" name="first" checked={first === 'them'} onChange={() => setFirst('them')} /> Opponent</label>
          </fieldset>
        </div>
      </form>}
    </Dialog>
  )
}
