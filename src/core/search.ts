/**
 * Champion search for the draft box and command palette. A few typed keystrokes,
 * or a community short name such as "tf" or "mundo", resolve to ddragon display
 * names. Ranking: tier (alias, exact, prefix, word start, initials, contains,
 * in-order letters), then normalised length, then alphabetical. Pure and
 * dependency-free. Normalised names are cached per champion array, so pass a new
 * array rather than mutating one.
 */

/** Community short names, lower-case key -> official champion name. */
export const ALIASES: Readonly<Record<string, string>> = {
  tf: 'Twisted Fate', mf: 'Miss Fortune', tk: 'Tahm Kench', tahm: 'Tahm Kench',
  j4: 'Jarvan IV', jarvan: 'Jarvan IV', asol: 'Aurelion Sol', ao: 'Aurelion Sol',
  kog: "Kog'Maw", kogmaw: "Kog'Maw", ww: 'Warwick', gp: 'Gangplank', lb: 'LeBlanc',
  voli: 'Volibear', naut: 'Nautilus', mundo: 'Dr. Mundo', rek: "Rek'Sai", reksai: "Rek'Sai",
  xin: 'Xin Zhao', yi: 'Master Yi', ez: 'Ezreal', cass: 'Cassiopeia', heimer: 'Heimerdinger',
  heim: 'Heimerdinger', fiddle: 'Fiddlesticks', lee: 'Lee Sin', kha: "Kha'Zix", khazix: "Kha'Zix",
  cho: "Cho'Gath", chogath: "Cho'Gath", vel: "Vel'Koz", velkoz: "Vel'Koz", kass: 'Kassadin',
  kat: 'Katarina', malph: 'Malphite', morg: 'Morgana', nid: 'Nidalee', ori: 'Orianna',
  panth: 'Pantheon', sej: 'Sejuani', trist: 'Tristana', trynd: 'Tryndamere', ksante: "K'Sante",
  kaisa: "Kai'Sa", bel: "Bel'Veth", belveth: "Bel'Veth", nunu: 'Nunu & Willump',
  renata: 'Renata Glasc', wu: 'Wukong', mk: 'Wukong', monkey: 'Wukong', nasus: 'Nasus',
  ali: 'Alistar', blitz: 'Blitzcrank', braum: 'Braum', sera: 'Seraphine', yuumi: 'Yuumi',
  zil: 'Zilean', xer: 'Xerath', ziggs: 'Ziggs', vlad: 'Vladimir', kayle: 'Kayle',
  kindred: 'Kindred', aph: 'Aphelios', smolder: 'Smolder', ambessa: 'Ambessa', mel: 'Mel',
  yunara: 'Yunara', zaahen: 'Zaahen',
}

type Entry = { name: string; norm: string; words: string[]; initials: string }
type Ranked = { name: string; tier: number; len: number }

const NO_MATCH = 9
const indexes = new WeakMap<readonly string[], Entry[]>()

/** Lower-case, and drop apostrophes, dots, ampersands and whitespace. */
const strip = (text: string): string => text.toLowerCase().replace(/['’.&\s]/g, '')

function entriesOf(champions: readonly string[]): Entry[] {
  let entries = indexes.get(champions)
  if (entries) return entries
  const seen = new Set<string>()
  entries = []
  for (const name of champions) {
    if (seen.has(name)) continue
    seen.add(name)
    // "LeBlanc" splits into "le" and "blanc"; "Kai'Sa" and "Dr. Mundo" split on punctuation.
    const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/['’.&\s]+/).filter(Boolean).map(w => w.toLowerCase())
    entries.push({ name, norm: strip(name), words, initials: words.map(w => w[0]).join('') })
  }
  indexes.set(champions, entries)
  return entries
}

function inOrder(q: string, text: string): boolean {
  let i = 0
  for (let j = 0; j < text.length && i < q.length; j++) if (text[j] === q[i]) i++
  return i === q.length
}

/** 1 exact, 2 prefix, 3 word start, 4 initials, 5 contains, 6 in-order letters; NO_MATCH otherwise. */
function tierOf(q: string, e: Entry): number {
  if (e.norm === q) return 1
  if (e.norm.startsWith(q)) return 2
  if (e.words.some(w => w.startsWith(q))) return 3
  if (q.length >= 2 && e.initials.startsWith(q)) return 4
  if (q.length >= 3 && e.norm.includes(q)) return 5
  if (q.length >= 3 && inOrder(q, e.norm)) return 6
  return NO_MATCH
}

function rank(query: string, champions: readonly string[]): Ranked[] {
  const q = strip(query)
  if (!q) return []
  // An alias only applies when its target is in `champions`: no entry carries that name otherwise.
  const target = Object.hasOwn(ALIASES, q) ? ALIASES[q] : undefined
  const ranked: Ranked[] = []
  for (const e of entriesOf(champions)) {
    const tier = e.name === target ? 0 : tierOf(q, e)
    if (tier < NO_MATCH) ranked.push({ name: e.name, tier, len: e.norm.length })
  }
  return ranked.sort((a, b) =>
    a.tier - b.tier || a.len - b.len || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** Champions matching a query, best first. Empty query -> []. */
export function searchChampions(query: string, champions: readonly string[], limit = 8): string[] {
  return rank(query, champions).slice(0, Math.max(0, limit)).map(r => r.name)
}

/** The single champion a query names, or null when nothing matches or the top two tie on rank. */
export function resolveChampion(query: string, champions: readonly string[]): string | null {
  const [top, next] = rank(query, champions)
  if (!top) return null
  if (next && next.tier === top.tier && next.len === top.len) return null
  return top.name
}
