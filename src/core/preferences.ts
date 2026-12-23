export const WISH = {
  open: 'Open pool', tank: 'Play a tank', carry: 'Carry', melee: 'Prefer melee',
  ranged: 'Prefer ranged', comfort: 'Familiar picks', engage: 'Engage', weak: 'Weak side',
  face: 'Face a tank',
}
export type Wish = keyof typeof WISH
export type CheckIn = {
  wish: Wish
  melee: boolean
  late: boolean
  stars: string[]
  avoid: string
  veto: string
}
