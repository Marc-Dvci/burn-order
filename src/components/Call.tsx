import { listed, type Call as CallText } from '../core/call'
import { percent } from '../core/scout'
import { Portrait } from './Portrait'

type Props = {
  other: string; game: number; ban: CallText | null; play: CallText; working: boolean
  /** What the recommended bans leave open: the other team's likeliest picks of the game. */
  price: { champion: string; p: number }[]
}

/** The two answers a staff reads first, in words, before any number. */
export function Call({ other, game, ban, play, working, price }: Props) {
  return (
    <section className="call" aria-label={`The call for Game ${game}`} aria-busy={working}>
      {ban && (
        <div className="call-side is-them">
          <p className="eyebrow">Against {other} · Game {game}</p>
          <div className="call-line">
            {ban.champions.length > 0 && <span className="call-faces">{ban.champions.map(c => <Portrait key={c} champion={c} size={46} state="banned" decorative />)}</span>}
            <div>
              <h2>{ban.headline}</h2><p>{ban.reason}</p>
              <p className="call-price">{price.length > 0 ? <>The price: {listed(price.map(x => `${x.champion} (${percent(x.p)})`))} stay{price.length === 1 ? 's' : ''} open, what {other} would pick most.</> : '\u00a0'}</p>
            </div>
          </div>
        </div>
      )}
      <div className="call-side is-us">
        <p className="eyebrow">For you · Game {game}</p>
        <div className="call-line">
          {!working && play.champions.length > 0 && <span className="call-faces">{play.champions.map(c => <Portrait key={c} champion={c} size={46} decorative />)}</span>}
          {working
            ? <div><h2>Working out the order…</h2><p>Simulating 400 finishes of the series to see what {other} is likely to burn.</p></div>
            : <div><h2>{play.headline}</h2><p>{play.reason}</p></div>}
        </div>
      </div>
    </section>
  )
}
