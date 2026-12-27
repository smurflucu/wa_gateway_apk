// Webhook keluar: pesan masuk diteruskan ke alamat milik pengguna
import crypto from 'node:crypto'
import { db, settings, log } from './store.js'

/** Chat hanya boleh dikirim tanpa enkripsi (http) ke HP ini sendiri atau perangkat di jaringan lokal. */
export function isPrivate(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/^::ffff:/, '')
  if (h === 'localhost' || h === '::1' || /^(fe80:|f[cd][0-9a-f]{2}:)/.test(h) || /\.(local|lan|home\.arpa)$/.test(h)) return true
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h)
  return Boolean(m && (m[1] === '127' || m[1] === '10' || (m[1] === '192' && m[2] === '168') || (m[1] === '172' && m[2] >= 16 && m[2] <= 31) || (m[1] === '169' && m[2] === '254')))
}
export const safeUrl = v => { try { const u = new URL(v); return u.protocol === 'https:' || (u.protocol === 'http:' && isPrivate(u.hostname)) } catch { return false } }
export function pushWebhook(message, event = 'message.received') {
  if (!settings.webhook_on || !settings.webhook_url) return
  db.insert('webhook_queue', { body: JSON.stringify({ event, data: message }), next_at: Date.now() })
}
export async function deliver(body) {
  if (!safeUrl(settings.webhook_url)) throw new Error('Alamat di internet harus memakai https')
  const ts = String(Math.floor(Date.now() / 1000))
  const sign = crypto.createHmac('sha256', settings.webhook_secret).update(ts + '.' + body).digest('hex')
  const t = Date.now()
  const r = await fetch(settings.webhook_url, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/json', 'x-timestamp': ts, 'x-signature': 'sha256=' + sign } })
  await r.arrayBuffer().catch(() => {})
  if (!r.ok) throw new Error('Respons ' + r.status)
  return `Respons ${r.status} dalam ${Date.now() - t} ms`
}
let busy = false
export function startWebhook() {
  return setInterval(async () => {
    if (busy) return
    busy = true
    try {
      for (const w of db.all('SELECT * FROM webhook_queue WHERE next_at<=? ORDER BY id LIMIT 20', Date.now())) {
        try { const d = await deliver(w.body); db.run('DELETE FROM webhook_queue WHERE id=?', w.id); log('Webhook', 'Pesan masuk diteruskan', d) } catch (e) {
          const why = e.cause?.code || e.message
          if (w.attempts >= 3) { db.run('DELETE FROM webhook_queue WHERE id=?', w.id); log('Webhook', 'Webhook gagal setelah 4 kali coba', why, 'error') } else db.update('webhook_queue', w.id, { attempts: w.attempts + 1, next_at: Date.now() + [10, 60, 300][w.attempts] * 1000 })
        }
      }
    } catch (e) { log('Webhook', 'Webhook bermasalah', e.message, 'error') } finally { busy = false }
  }, 1500)
}
