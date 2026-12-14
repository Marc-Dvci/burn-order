import type { Pack } from '../core/pack'
import { current, otherTeam, picksOf, type SeriesState } from '../core/series'
import { Portrait } from './Portrait'

type Props = { pack: Pack; series: SeriesState; us: string; onScout: () => void }

/** What the opponent did in the first fifteen minutes on this side, and with the jungler they just locked. */
export function EarlyGame({ pack, series, us, onScout }: Props) {
  const them = otherTeam(series, us)
  const scout = pack.scout[them]
  const game = current(series)
  const side = game.blue === them ? 'blue' : 'red'
  const macro = scout?.macro?.[side]
  if (!macro) return null
  const jungler = picksOf(game, them).find(c => (pack.priors[c]?.jungle ?? 0) >= 0.5)
  const record = jungler ? macro.byJungler[jungler] : undefined
  const n = macro.games
  return (
    <section className="early" aria-labelledby="early-title">
      <p className="eyebrow">On the map</p>
      <h2 id="early-title">{scout.name} on {side} side, first fifteen minutes</h2>
      {jungler && (
        <p className="early-jungler">
          <Portrait champion={jungler} size={32} decorative />
          <span>
            {record
              ? <>With <b>{jungler}</b>: {record.n} {record.n === 1 ? 'game' : 'games'} on {side} this season, top-side start in {record.top}, {record.wins}–{record.n - record.wins}.</>
              : <><b>{jungler}</b> is new for them on {side} side this season.</>}
          </span>
        </p>
      )}
      <ul className="early-facts">
        <li><b>{macro.startSide.top ?? 0}/{n}</b> jungle starts on the top side</li>
        <li><b>{macro.scuttle.top ?? 0}</b> top, <b>{macro.scuttle.bot ?? 0}</b> bot first scuttles</li>
        <li><b>{macro.firstObjectiveOurs}/{n}</b> first epic monsters theirs</li>
        <li><b>{macro.gold15.ahead ?? 0}/{macro.gold15.n}</b> ahead in gold at 15:00</li>
      </ul>
      <button type="button" className="link" onClick={onScout}>Open the scouting map</button>
    </section>
  )
}
