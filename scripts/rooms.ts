import { randomBytes } from 'node:crypto'
import type { Connect } from 'vite'
import { readReply, type Invite } from '../src/core/invite.ts'

// An optional, short-lived, single-role mailbox. Reading and writing use distinct capabilities.
// No log, database, external relay or raw player message. Mounted only by local dev/preview.
export function rooms(): Connect.NextHandleFunction {
  const slots = new Map<string, { invite: Invite; reader: string; reply: string; version: number }>()
  const purge = () => {
    for (const [k, slot] of slots) if (slot.invite.expires <= Date.now()) slots.delete(k)
  }
  setInterval(purge, 60_000).unref()
  return async (req, res, next) => {
    if (req.url !== '/__checkin') return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    const send = (status: number, data = {}) => { res.statusCode = status; res.end(JSON.stringify(data)) }
    const token = req.headers['x-draft-token']
    if (typeof token !== 'string' || (req.headers.origin && !['http://', 'https://'].some(s => s + req.headers.host === req.headers.origin))) return send(403)
    purge()
    if (req.method === 'GET') {
      const row = [...slots.values()].find(s => s.reader === token)
      return row ? send(200, { reply: row.reply }) : send(404)
    }
    if (req.method !== 'POST') return send(405)
    try {
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 12000) return send(413)
      }
      if (token === 'create') {
        if (slots.size >= 256) return send(429)
        const { key, pool } = JSON.parse(body)
        if (typeof key !== 'string' || !/^[a-f0-9]{40}$/.test(key) || slots.has(key) || !Array.isArray(pool) || !pool.every(c => typeof c === 'string')) return send(400)
        const reader = randomBytes(20).toString('hex')
        const invite: Invite = { token: key, expires: Date.now() + 1800000, pool, name: '', role: 'top', game: 0, live: true }
        slots.set(key, { reader, invite, reply: '', version: 0 })
        return send(200, { key: reader })
      }
      const row = slots.get(token)
      if (!row) return send(404)
      const reply = readReply(body, row.invite)
      if (!reply || reply.version <= row.version) return send(409)
      row.version = reply.version
      row.reply = body
      return send(200)
    } catch { send(400) }
  }
}
