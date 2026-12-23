import { WISH, type CheckIn } from './preferences.ts'
import { ROLES, type Role } from './pack.ts'

export type Invite = { role: Role; name: string; game: number; pool: string[]; expires: number; token: string; live: boolean }
export type ResponseData = { token: string; check: CheckIn; version: number }

export function encode(value: unknown) {
  return btoa(Array.from(new TextEncoder().encode(JSON.stringify(value)), c => String.fromCharCode(c)).join(''))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
function decode(code: string) {
  if (code.length > 12000) return null
  try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(code.trim().replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)))) }
  catch { return null }
}
export function readInvite(code: string): Invite | null {
  const x = decode(code)
  if (!x || !ROLES.includes(x.role) || typeof x.name !== 'string' || !Number.isInteger(x.game) || !Array.isArray(x.pool) ||
    !x.pool.every((c: unknown) => typeof c === 'string') || typeof x.token !== 'string' || !/^[a-f0-9]{40}$/.test(x.token)
    || !Number.isFinite(x.expires) || x.expires <= Date.now() || typeof x.live !== 'boolean') return null
  return x
}
export function readReply(code: string, invite: Invite): ResponseData | null {
  const x = decode(code)
  const c = x?.check
  if (invite.expires <= Date.now() || x?.token !== invite.token || !Number.isSafeInteger(x?.version) || x.version < 1 ||
    !c || typeof c.wish !== 'string' || !Object.hasOwn(WISH, c.wish) || typeof c.melee !== 'boolean' || typeof c.late !== 'boolean' ||
    !Array.isArray(c.stars) || c.stars.length > 2 || new Set(c.stars).size !== c.stars.length ||
    !c.stars.every((a: string) => invite.pool.includes(a) && a !== c.veto && a !== c.avoid) ||
    ![c.veto, c.avoid].every(a => a === '' || invite.pool.includes(a))) return null
  return { token: invite.token, version: x.version, check: { wish: c.wish, melee: c.melee, late: c.late, stars: c.stars, veto: c.veto, avoid: c.avoid } }
}
export const token = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), n => n.toString(16).padStart(2, '0')).join('')

// Explicit opt-in only. Static hosts use the same invite format with a copyable reply.
export async function exchange(key: string, body?: string): Promise<{ key?: string; reply?: string }> {
  const response = await fetch(new URL('./__checkin', document.baseURI), {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'X-Draft-Token': key }, body, cache: 'no-store', signal: AbortSignal.timeout(3500),
  })
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) throw new Error('Room unavailable')
  return response.json()
}
