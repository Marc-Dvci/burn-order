/** What the two simulation checks share: rows of simulated shares, the calibrations fitted on them, and their scores. */
import { calibrate, features, fitLogistic, type Calibration } from '../../src/core/calibration'
import { rng } from '../../src/core/simulate'

/** One team, champion and checkpoint: simulated share, league meta prior and whether it happened. */
export type Row = { sim: number; meta: number; team: number; hit: number; game: number; slot: number; fit: boolean; group: number; series: number }
export type Rows = { thisGame: Row[]; rest: Row[]; later: Row[] }

const BINS = [0, 0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 1.0001]
/** The stacked forecast is what the app shows; the team habit prior is scored in the scouting-sheet baseline only. */
const USE = { meta: [true, false, true, false], sheet: [true, false, true, true], simulation: [true, true, false, false], stacked: [true, true, true, false] }

export function summary(rows: Row[], calibration: Calibration) {
  const p = (r: Row) => calibrate(r, calibration)
  const brier = rows.reduce((s, r) => s + (p(r) - r.hit) ** 2, 0) / rows.length
  const logLoss = -rows.reduce((s, r) => s + Math.log(r.hit ? p(r) : 1 - p(r)), 0) / rows.length
  const bins = BINS.slice(0, -1).map((lo, i) => {
    const inBin = rows.filter(r => p(r) >= lo && p(r) < BINS[i + 1])
    return {
      from: lo, to: Math.min(1, BINS[i + 1]), n: inBin.length,
      predicted: inBin.reduce((s, r) => s + p(r), 0) / Math.max(inBin.length, 1),
      observed: inBin.reduce((s, r) => s + r.hit, 0) / Math.max(inBin.length, 1),
    }
  })
  return { brier, logLoss, bins }
}

/** Fit the three calibrations on the fit series and score them on the later series. */
export function compare(rows: Row[], fitRows: Row[]) {
  const xs = fitRows.map(r => ({ x: features(r), hit: r.hit }))
  const fitted: Record<keyof typeof USE, Calibration> = {
    meta: { coef: fitLogistic(xs, USE.meta) },
    sheet: { coef: fitLogistic(xs, USE.sheet) },
    simulation: { coef: fitLogistic(xs, USE.simulation) },
    stacked: { coef: fitLogistic(xs, USE.stacked) },
  }
  return {
    pairs: rows.length,
    hits: rows.reduce((s, r) => s + r.hit, 0),
    coef: fitted,
    meta: summary(rows, fitted.meta),
    sheet: summary(rows, fitted.sheet),
    simulation: summary(rows, fitted.simulation),
    stacked: summary(rows, fitted.stacked),
    topFive: {
      meta: captured(rows, fitted.meta), sheet: captured(rows, fitted.sheet),
      simulation: captured(rows, fitted.simulation), stacked: captured(rows, fitted.stacked),
    },
    topFiveInterval: interval(perSeries(rows, fitted.stacked), perSeries(rows, fitted.meta)),
  }
}

/** Per series: real picks found in the top five of each team and checkpoint, and real picks in all. */
function perSeries(rows: Row[], calibration: Calibration) {
  const groups = new Map<number, Row[]>()
  for (const r of rows) (groups.get(r.group) ?? groups.set(r.group, []).get(r.group)!).push(r)
  const out = new Map<number, { found: number; total: number }>()
  for (const g of groups.values()) {
    const top = [...g].sort((a, b) => calibrate(b, calibration) - calibrate(a, calibration)).slice(0, 5)
    const t = out.get(g[0].series) ?? { found: 0, total: 0 }
    t.found += top.reduce((n, r) => n + r.hit, 0)
    t.total += g.reduce((n, r) => n + r.hit, 0)
    out.set(g[0].series, t)
  }
  return out
}

const BOOT = 2000
/**
 * 95% interval of a share and of its gap to a baseline, from resampling whole series with replacement:
 * decisions inside one series are not independent, so the series is the unit.
 */
export function interval(model: Map<number, { found: number; total: number }>, base: Map<number, { found: number; total: number }>) {
  const keys = [...model.keys()]
  const random = rng(2026)
  const shares: number[] = []
  const gaps: number[] = []
  for (let b = 0; b < BOOT; b++) {
    let fm = 0, fb = 0, t = 0
    for (let i = 0; i < keys.length; i++) {
      const k = keys[Math.floor(random() * keys.length)]
      fm += model.get(k)!.found
      fb += base.get(k)?.found ?? 0
      t += model.get(k)!.total
    }
    shares.push(fm / Math.max(t, 1))
    gaps.push((fm - fb) / Math.max(t, 1))
  }
  const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.floor(p * (xs.length - 1))]
  return { series: keys.length, share: [q(shares, 0.025), q(shares, 0.975)], gap: [q(gaps, 0.025), q(gaps, 0.975)] }
}

/** Share of the real picks (hits) found in the five rows ranked highest within each team and checkpoint. */
function captured(rows: Row[], calibration: Calibration) {
  const groups = new Map<number, Row[]>()
  for (const r of rows) (groups.get(r.group) ?? groups.set(r.group, []).get(r.group)!).push(r)
  let hits = 0
  let found = 0
  for (const g of groups.values()) {
    const top = [...g].sort((a, b) => calibrate(b, calibration) - calibrate(a, calibration)).slice(0, 5)
    hits += g.reduce((n, r) => n + r.hit, 0)
    found += top.reduce((n, r) => n + r.hit, 0)
  }
  return found / Math.max(hits, 1)
}
