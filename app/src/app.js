// Server HTTP: /ui untuk tampilan aplikasi, /internal untuk kode Android, /api/v1 untuk aplikasi lain
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { db, DATA, settings, saveSettings, log, fail, normalizePhone, toChat, pruneOld, seal, open, putMedia, getMedia, cleanMedia } from './store.js'
import * as wa from './wa.js'
import * as ai from './ai.js'
import { startWebhook, deliver, safeUrl, isPrivate } from './webhook.js'
const qrcode = createRequire(import.meta.url)('qrcode-generator')

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const PORT = Number(process.env.PORT) || 8787
const LAN_PORT = PORT + 1
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'))).version
const startedAt = Date.now()

function token(name) {
  const f = path.join(DATA, name)
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 })
  return fs.readFileSync(f, 'utf8').trim()
}
const APP_TOKEN = token('app-token.txt') // diketahui halaman aplikasi
const INTERNAL_TOKEN = token('internal-token.txt') // hanya diketahui kode Android, tidak pernah sampai ke halaman
const sha = v => crypto.createHash('sha256').update(String(v ?? '')).digest()
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b))

// ---------- Validasi ----------
const str = (v, name, max = 200, min = 1) => {
  const s = String(v ?? '').trim()
  if (s.length < min) throw fail(400, `${name} wajib diisi`)
  if (s.length > max) throw fail(400, `${name} terlalu panjang`)
  return s
}
const num = (v, name, a, b) => { const n = Number(v); if (v === '' || v == null || !Number.isFinite(n) || n < a || n > b) throw fail(400, `${name} harus antara ${a} dan ${b}`); return n }
const oneOf = (v, name, list) => { if (!list.includes(v)) throw fail(400, `${name} tidak valid`); return v }
const time = v => { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v || '')) throw fail(400, 'Jam tidak valid'); return v }
const session = v => { const s = db.get('SELECT * FROM sessions WHERE id=?', Number(v)); if (!s) throw fail(404, 'Pilih nomor pengirim'); return s.id }
const exists = (t, id) => { const r = db.get(`SELECT * FROM ${t} WHERE id=?`, Number(id)); if (!r) throw fail(404, 'Data tidak ditemukan'); return r }

const media = v => { if (!v) return null; exists2(v); return String(v) }
const exists2 = id => { if (!db.get('SELECT id FROM media WHERE id=?', String(id))) throw fail(400, 'Gambar tidak ditemukan. Pilih ulang gambarnya.') }

// ---------- Login ----------
const logins = new Map() // hash token -> { id, at, device }
const pwHash = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? no(e) : ok(k.toString('hex')))))
async function makeUser(username, password, role, device = false) {
  username = str(username, 'Nama pengguna', 30, 3)
  if (!/^[\w.-]+$/.test(username)) throw fail(400, 'Nama pengguna hanya boleh huruf, angka, titik, atau garis')
  if (String(password ?? '').length < 8) throw fail(400, 'Kata sandi minimal 8 karakter')
  if (db.get('SELECT id FROM users WHERE username=?', username)) throw fail(409, 'Nama pengguna sudah dipakai')
  const salt = crypto.randomBytes(16).toString('hex'), hash = await pwHash(password, salt)
  return db.insert('users', { username, role, salt, hash, device })
}
function issue(user, device = false) {
  const t = crypto.randomBytes(32).toString('hex')
  logins.set(sha(t).toString('hex'), { id: user.id, at: Date.now(), device })
  return { token: t, username: user.username, role: user.role, device: Boolean(user.device), via_device: device, autolock: settings.autolock_min }
}
async function login({ username, password }) {
  const u = db.get('SELECT * FROM users WHERE username=?', String(username ?? '').trim())
  if (u?.locked_until > Date.now()) throw fail(429, `Login dikunci. Coba lagi dalam ${Math.ceil((u.locked_until - Date.now()) / 60000)} menit.`)
  const h = await pwHash(String(password ?? ''), u?.salt || 'x')
  if (!u || !same(h, u.hash)) {
    if (u) {
      const f = db.get('SELECT fails FROM users WHERE id=?', u.id).fails + 1
      db.update('users', u.id, f >= 5 ? { fails: 0, locked_until: Date.now() + 300000 } : { fails: f })
      log('Login', 'Login gagal', u.username + (f >= 5 ? ', dikunci 5 menit' : ''), 'error')
    }
    throw fail(401, 'Nama pengguna atau kata sandi salah')
  }
  db.update('users', u.id, { fails: 0, locked_until: 0 })
  log('Login', `${u.username} masuk`, 'Kata sandi')
  return issue(u)
}
function currentUser(req) {
  const k = sha(req.headers['x-session'] || '').toString('hex'), s = logins.get(k)
  const u = s && db.get('SELECT * FROM users WHERE id=?', s.id)
  const idle = settings.autolock_min * 60000
  if (!u || (idle && Date.now() - s.at > idle + 15000)) { logins.delete(k); throw fail(401, 'Silakan masuk lagi') }
  if (req.headers['x-active'] === '1') s.at = Date.now() // pengecekan berkala tidak memperpanjang sesi
  return { ...u, key: k, via_device: s.device }
}
const endLogins = (id, except) => { for (const [k, s] of logins) if (s.id === id && k !== except) logins.delete(k) }

// ---------- Data untuk tampilan ----------
function sessionView(s, full) {
  const l = wa.info(s.id)
  let qr = null
  if (full && l.qr) { const q = qrcode(0, 'L'); q.addData(l.qr); q.make(); const n = q.getModuleCount(); qr = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (q.isDark(y, x) ? '1' : '0')).join('')) }
  return { id: s.id, name: s.name, phone: s.phone || '', status: l.status, error: l.error, ...(full && { qr, code: l.code }) }
}
const sessions = () => db.all('SELECT * FROM sessions ORDER BY id').map(s => sessionView(s))
const DAY = 864e5
function dashboard() {
  const today = new Date().setHours(0, 0, 0, 0)
  const c = db.get(`SELECT SUM(direction='out' AND status='sent') sent, SUM(direction='in') got, SUM(status='failed') failed FROM messages WHERE created_at>=?`, today)
  const days = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today); d.setDate(d.getDate() - i); const a = d.getTime(); d.setDate(d.getDate() + 1)
    const r = db.get(`SELECT SUM(direction='out' AND status='sent') o, SUM(direction='in') i FROM messages WHERE created_at>=? AND created_at<?`, a, d.getTime())
    days.push({ at: a, out: r.o || 0, in: r.i || 0 })
  }
  return {
    sessions: sessions().map(s => ({ ...s, ...db.get(`SELECT COALESCE(SUM(direction='out' AND status='sent'),0) total_out, COALESCE(SUM(direction='in'),0) total_in FROM messages WHERE session_id=?`, s.id) })),
    sent: c.sent || 0, got: c.got || 0, failed: c.failed || 0, queued: db.get(`SELECT COUNT(*) c FROM outbox WHERE status IN('queued','sending')`).c, drafts: db.get(`SELECT COUNT(*) c FROM messages WHERE status='draft'`).c,
    days, uptime: Date.now() - startedAt, logs: db.all('SELECT * FROM logs ORDER BY id DESC LIMIT 4')
  }
}
const chatName = (sid, chat) => wa.contactName(sid, chat) || (chat.endsWith('@g.us') ? 'Grup ' + chat.slice(-10, -5) : chat.endsWith('@lid') ? 'Kontak tersembunyi' : '+' + chat)
function chats(q) {
  const find = `%${String(q.q || '').trim().replace(/[\\%_]/g, '\\$&')}%`
  const rows = db.all(`SELECT m.*, (SELECT COUNT(*) FROM messages u WHERE u.session_id=m.session_id AND u.chat=m.chat AND u.direction='in' AND u.id>COALESCE((SELECT read_id FROM chats WHERE session_id=m.session_id AND chat=m.chat),0)) unread,
      EXISTS(SELECT 1 FROM messages d WHERE d.session_id=m.session_id AND d.chat=m.chat AND d.status='draft') draft
    FROM messages m WHERE m.id IN(SELECT MAX(id) FROM messages GROUP BY session_id,chat)
    ${q.q ? `AND (m.chat LIKE ?1 ESCAPE '\\' OR EXISTS(SELECT 1 FROM contacts c WHERE c.phone=m.chat AND c.name LIKE ?1 ESCAPE '\\') OR EXISTS(SELECT 1 FROM chats h WHERE h.chat=m.chat AND h.name LIKE ?1 ESCAPE '\\') OR EXISTS(SELECT 1 FROM messages x WHERE x.session_id=m.session_id AND x.chat=m.chat AND x.body LIKE ?1 ESCAPE '\\'))` : ''}
    ORDER BY m.id DESC LIMIT 200`, ...(q.q ? [find] : []))
  return rows.filter(r => q.f === 'unread' ? r.unread : q.f === 'group' ? r.chat.endsWith('@g.us') : q.f === 'draft' ? r.draft : true)
    .map(r => ({ session_id: r.session_id, chat: r.chat, name: chatName(r.session_id, r.chat), body: r.body, kind: r.kind, out: r.direction === 'out', status: r.status, at: r.created_at, unread: r.unread, draft: r.draft }))
}
const csv = rows => rows.map(r => r.map(v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"` }).join(',')).join('\r\n')

// ---------- Rute tampilan ----------
const R = {}
const route = (key, role, fn) => { R[key] = { role, fn } } // role: 0 tanpa login, 1 operator, 2 admin
route('GET status', 0, () => ({ setup: !db.get('SELECT id FROM users LIMIT 1'), device: Boolean(db.get('SELECT id FROM users WHERE device=1 LIMIT 1')), version: VERSION }))
route('POST setup', 0, async b => {
  if (db.get('SELECT id FROM users LIMIT 1')) throw fail(409, 'Akun admin sudah ada')
  const id = await makeUser(b.username, b.password, 'admin', b.device)
  log('Login', 'Akun admin dibuat', b.username)
  return issue(exists('users', id))
})
route('POST login', 0, login)
route('POST logout', 1, (b, u) => { logins.delete(u.key); return {} })
route('GET me', 1, (q, u) => ({ username: u.username, role: u.role, device: Boolean(u.device), via_device: u.via_device, autolock: settings.autolock_min }))
route('POST password', 1, async (b, u) => {
  // Setelah membuka dengan kunci HP, kata sandi yang lupa bisa diganti tanpa kata sandi lama
  if (!u.via_device && !same(await pwHash(String(b.old ?? ''), u.salt), u.hash)) throw fail(400, 'Kata sandi lama salah')
  if (String(b.password ?? '').length < 8) throw fail(400, 'Kata sandi minimal 8 karakter')
  const salt = crypto.randomBytes(16).toString('hex')
  db.update('users', u.id, { salt, hash: await pwHash(b.password, salt) }); endLogins(u.id, u.key)
  log('Login', 'Kata sandi diganti', u.username)
  return {}
})
route('POST device', 1, (b, u) => { db.tx(() => { if (b.on) db.run('UPDATE users SET device=0'); db.update('users', u.id, { device: Boolean(b.on) }) }); return {} })

route('GET dashboard', 1, dashboard)
route('GET sessions', 1, sessions)
route('GET session', 2, q => sessionView(exists('sessions', q.id), true))
route('POST session', 2, b => { const id = db.insert('sessions', { name: str(b.name, 'Nama', 40), created_at: Date.now() }); return { id } })
route('POST session/rename', 2, b => { db.update('sessions', session(b.id), { name: str(b.name, 'Nama', 40) }); return {} })
route('POST session/code', 2, async b => ({ code: await wa.linkCode(session(b.id), normalizePhone(b.phone)) }))
route('POST session/qr', 2, b => { wa.linkQr(session(b.id)); return {} })
route('POST session/cancel', 2, b => { wa.cancelLink(session(b.id)); return {} })
route('POST session/reconnect', 1, b => { wa.reconnect(session(b.id)); return {} })
route('POST session/logout', 2, async b => { await wa.logout(session(b.id)); log('Sistem', 'Nomor dilepas'); return {} })
route('POST session/delete', 2, async b => { await wa.removeSession(session(b.id)); log('Sistem', 'Nomor dihapus, riwayat pesan tetap ada'); return {} })
route('GET groups', 1, q => wa.groups(session(q.session_id)))

route('GET chats', 1, chats)
route('POST media', 1, b => {
  const buf = Buffer.from(String(b.data || ''), 'base64')
  if (buf.length > 3e6) throw fail(413, 'Gambar terlalu besar')
  return { id: putMedia(buf, b) }
})
route('GET media', 1, q => ({ data: getMedia(q.id).data.toString('base64') }))
route('GET chat', 1, q => {
  const sid = Number(q.session_id), chat = toChat(q.chat)
  const rows = db.all('SELECT m.*,g.w,g.h FROM messages m LEFT JOIN media g ON g.id=m.media_id WHERE m.session_id=? AND m.chat=? AND m.id<? ORDER BY m.id DESC LIMIT 60', sid, chat, Number(q.before) || 1e15).reverse()
  const last = db.get(`SELECT MAX(id) i FROM messages WHERE session_id=? AND chat=? AND direction='in'`, sid, chat).i || 0
  if (!q.before) db.run('INSERT INTO chats(session_id,chat,read_id) VALUES(?,?,?) ON CONFLICT DO UPDATE SET read_id=excluded.read_id', sid, chat, last)
  return { name: chatName(sid, chat), more: rows.length === 60, saved: Boolean(db.get('SELECT id FROM contacts WHERE phone=?', chat)), messages: rows.map(m => ({ id: m.id, out: m.direction === 'out', body: m.body, kind: m.kind, media: m.media_id, w: m.w, h: m.h, status: m.status, ack: m.ack, error: m.error, origin: m.origin, at: m.created_at, sender: chat.endsWith('@g.us') && m.direction === 'in' ? chatName(sid, m.sender || '') : '' })) }
})
route('POST send', 1, b => ({ id: wa.enqueue(session(b.session_id), toChat(b.to), b.text, 'manual', { media_id: media(b.media_id) }) }))
route('POST retry', 1, b => ({ id: wa.retry(Number(b.id)) }))
route('POST draft', 1, b => { wa.decideDraft(Number(b.id), Boolean(b.ok), b.text); return {} })
route('POST ai/draft', 1, async b => ({ text: await ai.generate(session(b.session_id), toChat(b.chat)) }))

route('GET contacts', 1, () => db.all('SELECT * FROM contacts ORDER BY name COLLATE NOCASE'))
route('POST contact', 1, b => {
  const row = { name: str(b.name, 'Nama', 80), phone: normalizePhone(b.phone), tags: String(b.tags || '').split(',').map(t => t.trim()).filter(Boolean).join(', ').slice(0, 200) }
  const dup = db.get('SELECT id FROM contacts WHERE phone=?', row.phone)
  if (dup && dup.id !== Number(b.id)) throw fail(409, 'Nomor ini sudah ada di kontak')
  if (b.id) { exists('contacts', b.id); db.update('contacts', Number(b.id), row) } else db.insert('contacts', row)
  return {}
})
route('POST contact/delete', 1, b => { db.run('DELETE FROM contacts WHERE id=?', Number(b.id)); return {} })
route('POST contact/import', 1, b => {
  let added = 0, skipped = 0
  db.tx(() => {
    for (const line of String(b.text || '').split(/\r?\n/).slice(0, 5000)) {
      const p = line.split(/[,;\t]/).map(x => x.trim().replace(/^["']|["']$/g, ''))
      if (!line.trim()) continue
      try { const phone = normalizePhone(p[1]); if (!p[0] || db.get('SELECT id FROM contacts WHERE phone=?', phone)) throw 0; db.insert('contacts', { name: p[0].slice(0, 80), phone, tags: p.slice(2).filter(Boolean).join(', ').slice(0, 200) }); added++ } catch { skipped++ }
    }
  })
  return { added, skipped }
})
route('GET templates', 1, () => db.all('SELECT * FROM templates ORDER BY name COLLATE NOCASE'))
route('POST template', 1, b => { const row = { name: str(b.name, 'Nama', 60), body: str(b.body, 'Isi', 5000) }; if (b.id) { exists('templates', b.id); db.update('templates', Number(b.id), row) } else db.insert('templates', row); return {} })
route('POST template/delete', 1, b => { db.run('DELETE FROM templates WHERE id=?', Number(b.id)); return {} })

route('GET rules', 1, () => db.all('SELECT * FROM auto_replies ORDER BY priority,id'))
route('POST rule', 2, b => {
  const match_type = oneOf(b.match_type, 'Kecocokan', ['contains', 'equals', 'starts_with', 'any']), action = oneOf(b.action || 'text', 'Tindakan', ['text', 'ai'])
  const row = {
    name: str(b.name, 'Nama', 60), session_id: b.session_id ? session(b.session_id) : null, match_type, keyword: match_type === 'any' ? '' : str(b.keyword, 'Kata kunci', 200),
    win_from: b.win_from ? time(b.win_from) : '', win_to: b.win_to ? time(b.win_to) : '', action, media_id: media(b.media_id), reply: str(b.reply, 'Isi balasan', 5000, action === 'ai' || b.media_id ? 0 : 1),
    delay_max: num(b.delay_max, 'Jeda', 10, 300), priority: num(b.priority, 'Urutan', 1, 999), active: b.active !== false
  }
  if (Boolean(row.win_from) !== Boolean(row.win_to)) throw fail(400, 'Isi jam mulai dan jam selesai, atau kosongkan keduanya')
  if (b.id) { exists('auto_replies', b.id); db.update('auto_replies', Number(b.id), row) } else db.insert('auto_replies', row)
  return {}
})
route('POST rule/toggle', 2, b => { db.update('auto_replies', exists('auto_replies', b.id).id, { active: Boolean(b.active) }); return {} })
route('POST rule/delete', 2, b => { db.run('DELETE FROM auto_replies WHERE id=?', Number(b.id)); return {} })

route('GET schedules', 1, () => db.all('SELECT * FROM schedules ORDER BY active DESC,next_run').map(s => ({ ...s, target_name: chatName(s.session_id, s.target) })))
route('POST schedule', 2, b => {
  const repeat = oneOf(b.repeat, 'Pengulangan', ['once', 'weekly'])
  const row = { name: str(b.name, 'Nama', 60), session_id: session(b.session_id), target: toChat(b.target), media_id: media(b.media_id), body: str(b.body, 'Isi pesan', 5000, b.media_id ? 0 : 1), repeat, at_time: time(b.at_time), at_date: '', days: '1111111', active: 1 }
  if (repeat === 'once') { if (!/^\d{4}-\d\d-\d\d$/.test(b.at_date || '')) throw fail(400, 'Tanggal wajib diisi'); row.at_date = b.at_date } else { if (!/^[01]{7}$/.test(b.days || '') || !b.days.includes('1')) throw fail(400, 'Pilih minimal satu hari'); row.days = b.days }
  row.next_run = wa.nextRun(row)
  if (row.next_run <= Date.now()) throw fail(400, 'Waktu jadwal sudah lewat')
  if (b.id) { exists('schedules', b.id); db.update('schedules', Number(b.id), row) } else db.insert('schedules', row)
  return {}
})
route('POST schedule/toggle', 2, b => {
  const s = exists('schedules', b.id), next = b.active ? wa.nextRun(s) : null
  if (b.active && !(next > Date.now())) throw fail(400, 'Waktu jadwal sudah lewat. Ubah tanggalnya dulu.')
  db.update('schedules', s.id, { active: Boolean(b.active), next_run: next }); return {}
})
route('POST schedule/delete', 2, b => { db.run('DELETE FROM schedules WHERE id=?', Number(b.id)); return {} })

const bView = b => ({ ...b, session: db.get('SELECT name FROM sessions WHERE id=?', b.session_id)?.name || '', ...db.get(`SELECT COUNT(*) total, COALESCE(SUM(status='sent'),0) sent, COALESCE(SUM(status='failed'),0) failed FROM broadcast_targets WHERE broadcast_id=?`, b.id) })
route('GET broadcasts', 1, () => db.all('SELECT * FROM broadcasts ORDER BY id DESC LIMIT 100').map(bView))
route('GET broadcast', 1, q => ({ ...bView(exists('broadcasts', q.id)), targets: db.all('SELECT * FROM broadcast_targets WHERE broadcast_id=? ORDER BY id', Number(q.id)) }))
route('POST broadcast', 1, (b, u) => {
  const list = new Map(), bad = []
  for (const id of b.contact_ids || []) { const c = db.get('SELECT * FROM contacts WHERE id=?', Number(id)); if (c) list.set(c.phone, c.name) }
  for (const x of String(b.numbers || '').split(/[\n,;]+/).map(v => v.trim()).filter(Boolean)) { try { const p = normalizePhone(x); if (!list.has(p)) list.set(p, '') } catch { bad.push(x) } }
  if (bad.length) throw fail(400, 'Nomor tidak valid: ' + bad.slice(0, 3).join(', '))
  if (!list.size) throw fail(400, 'Pilih minimal satu tujuan')
  if (list.size > 1000) throw fail(400, 'Maksimal 1.000 tujuan')
  const at = b.scheduled_at ? Number(b.scheduled_at) : null
  if (at && at < Date.now()) throw fail(400, 'Waktu jadwal sudah lewat')
  const status = u.role === 'admin' ? (at ? 'scheduled' : 'running') : 'pending_approval'
  const row = { name: str(b.name, 'Nama', 80), session_id: session(b.session_id), media_id: media(b.media_id), body: str(b.body, 'Isi pesan', 5000, b.media_id ? 0 : 1), delay: num(b.delay, 'Jeda', 5, 300), status, scheduled_at: at, created_by: u.username, created_at: Date.now() }
  const id = db.tx(() => { const id = db.insert('broadcasts', row); for (const [phone, name] of list) db.insert('broadcast_targets', { broadcast_id: id, phone, name }); return id })
  log('Broadcast', `Broadcast "${row.name}" dibuat`, `${list.size} tujuan, oleh ${u.username}`)
  return { id, status }
})
route('POST broadcast/action', 1, (b, u) => {
  const x = exists('broadcasts', b.id), go = { pause: [['running'], 'paused'], resume: [['paused'], 'running'], cancel: [['running', 'paused', 'scheduled', 'pending_approval'], 'cancelled'], approve: [['pending_approval'], x.scheduled_at > Date.now() ? 'scheduled' : 'running'], reject: [['pending_approval'], 'rejected'] }[b.action]
  if (!go || !go[0].includes(x.status)) throw fail(409, 'Tindakan ini tidak bisa dilakukan sekarang')
  if (['approve', 'reject', 'resume'].includes(b.action) && u.role !== 'admin') throw fail(403, 'Hanya admin yang bisa melakukan ini')
  wa.stopBroadcast(x.id, go[1]); log('Broadcast', `Broadcast "${x.name}": ${{ pause: 'dijeda', resume: 'dilanjutkan', cancel: 'dibatalkan', approve: 'disetujui', reject: 'ditolak' }[b.action]}`, u.username)
  return {}
})

const LOGS = q => db.all(`SELECT * FROM logs WHERE id<? ${q.kind === 'error' ? `AND level='error'` : q.kind ? 'AND kind=?' : ''} ORDER BY id DESC LIMIT ?`, ...[Number(q.before) || 1e15, ...(q.kind && q.kind !== 'error' ? [q.kind] : []), Math.min(Number(q.limit) || 60, 5000)])
route('GET logs', 1, LOGS)
route('POST logs/clear', 2, (b, u) => {
  const n = db.get('SELECT COUNT(*) c FROM logs').c
  db.run('DELETE FROM logs')
  log('Sistem', 'Log dibersihkan', `${n} catatan, oleh ${u.username}`) // jejak siapa yang membersihkan tetap ada
  return { deleted: n }
})
route('POST messages/clear', 2, (b, u) => {
  // Yang belum terkirim tidak disentuh. Broadcast hari ini disimpan karena dipakai menghitung batas harian.
  const where = `status NOT IN('queued','draft') AND NOT(origin='broadcast' AND created_at>=${new Date().setHours(0, 0, 0, 0)})`
  const n = db.get(`SELECT COUNT(*) c FROM messages WHERE ${where}`).c
  db.tx(() => {
    db.run(`DELETE FROM messages WHERE ${where}`)
    db.run('DELETE FROM outbox WHERE message_id NOT IN(SELECT id FROM messages)')
    db.run('DELETE FROM chats WHERE NOT EXISTS(SELECT 1 FROM messages m WHERE m.session_id=chats.session_id AND m.chat=chats.chat)')
  })
  cleanMedia(0)
  log('Sistem', 'Riwayat pesan dihapus', `${n} pesan, oleh ${u.username}`)
  return { deleted: n }
})
route('GET queue', 1, () => db.all(`SELECT m.id,m.session_id,m.chat,m.body,m.origin,o.send_at FROM outbox o JOIN messages m ON m.id=o.message_id WHERE o.status IN('queued','sending') ORDER BY o.prio,o.send_at LIMIT 100`).map(x => ({ ...x, name: chatName(x.session_id, x.chat) })))
route('POST queue/cancel', 1, b => { const o = db.get(`SELECT * FROM outbox WHERE message_id=? AND status='queued'`, Number(b.id)); if (!o) throw fail(409, 'Pesan sudah terkirim'); if (o.target_id) throw fail(409, 'Batalkan lewat menu Broadcast'); db.tx(() => { db.run('DELETE FROM outbox WHERE id=?', o.id); db.run('DELETE FROM messages WHERE id=?', o.message_id) }); return {} })
route('GET export/logs', 1, () => ({ text: csv([['waktu', 'jenis', 'tingkat', 'judul', 'detail'], ...db.all('SELECT * FROM logs ORDER BY id').map(l => [new Date(l.at).toISOString(), l.kind, l.level, l.title, l.detail])]) }))
route('GET export/messages', 2, () => ({ text: csv([['id', 'waktu', 'nomor_id', 'arah', 'lawan_bicara', 'isi', 'status', 'asal', 'error'], ...db.all('SELECT * FROM messages ORDER BY id DESC LIMIT 20000').map(m => [m.id, new Date(m.created_at).toISOString(), m.session_id, m.direction, m.chat, m.body, m.status, m.origin, m.error])]) }))

route('GET keys', 2, () => db.all('SELECT k.id,k.name,k.prefix,k.can_read,k.uses,k.last_used,s.name session FROM api_keys k JOIN sessions s ON s.id=k.session_id ORDER BY k.id'))
route('POST key', 2, b => {
  const prefix = crypto.randomBytes(4).toString('hex'), secret = crypto.randomBytes(24).toString('hex')
  db.insert('api_keys', { session_id: session(b.session_id), name: str(b.name, 'Nama', 40), prefix, hash: sha(secret).toString('hex'), can_read: Boolean(b.can_read), created_at: Date.now() })
  log('API', 'API key dibuat', b.name)
  return { key: `wa_${prefix}_${secret}` }
})
route('POST key/delete', 2, b => { const k = exists('api_keys', b.id); db.run('DELETE FROM api_keys WHERE id=?', k.id); log('API', 'API key dicabut', k.name); return {} })

const PUBLIC = ['bat_on', 'bat_stop', 'bat_resume', 'bat_charge_only', 'gap_min', 'gap_max', 'broadcast_daily', 'queue_ttl_h', 'reply_per_hour', 'save_groups', 'retention_days', 'autolock_min', 'lan', 'webhook_on', 'webhook_url', 'ai_on', 'ai_provider', 'ai_base', 'ai_models', 'ai_mask', 'ai_approval', 'ai_context', 'ai_prompt']
route('GET settings', 2, () => ({ ...Object.fromEntries(PUBLIC.map(k => [k, settings[k]])), ai_key_set: Boolean(settings.ai_key), webhook_secret: settings.webhook_secret, port: PORT, lan_port: LAN_PORT, models: ai.modelState() }))
const CHECK = {
  gap_min: v => num(v, 'Jeda minimum', 1, 60), gap_max: v => num(v, 'Jeda maksimum', 1, 120), broadcast_daily: v => num(v, 'Batas broadcast', 1, 2000), queue_ttl_h: v => num(v, 'Batas antrean', 1, 168), reply_per_hour: v => num(v, 'Batas balasan', 1, 60),
  bat_on: Boolean, bat_charge_only: Boolean, bat_stop: v => Math.round(num(v, 'Batas jeda', 5, 90)), bat_resume: v => Math.round(num(v, 'Batas lanjut', 6, 100)),
  retention_days: v => num(v, 'Lama riwayat', 0, 3650), autolock_min: v => num(v, 'Kunci otomatis', 0, 1440), ai_context: v => num(v, 'Jumlah pesan', 1, 30), save_groups: Boolean, lan: Boolean, webhook_on: Boolean, ai_on: Boolean, ai_mask: Boolean, ai_approval: Boolean,
  webhook_url: v => { const s = String(v || '').trim(); if (s && !/^https?:\/\/[^\s/]+/.test(s)) throw fail(400, 'Alamat webhook harus diawali http:// atau https://'); if (s && !safeUrl(s)) throw fail(400, 'Alamat di internet harus memakai https://. http:// hanya untuk HP ini atau jaringan lokal.'); return s },
  ai_provider: v => oneOf(v, 'Penyedia', ['gemini', 'openai']), ai_base: v => { if (!/^https:\/\/[^\s/]+/.test(v || '')) throw fail(400, 'Alamat AI harus diawali https://'); return String(v).trim() }, ai_key: v => str(v, 'API key', 400),
  ai_models: v => { const l = [...new Set((Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(Boolean))].slice(0, 12); if (!l.length) throw fail(400, 'Isi minimal satu model'); return l }, ai_prompt: v => str(v, 'Instruksi', 4000)
}
route('POST settings', 2, b => {
  const out = {}
  for (const [k, v] of Object.entries(b)) if (Object.hasOwn(CHECK, k)) out[k] = CHECK[k](v)
  if ((out.gap_max ?? settings.gap_max) < (out.gap_min ?? settings.gap_min)) throw fail(400, 'Jeda maksimum harus lebih besar dari jeda minimum')
  if ((out.bat_resume ?? settings.bat_resume) <= (out.bat_stop ?? settings.bat_stop)) throw fail(400, 'Batas lanjut harus lebih besar dari batas jeda')
  if (out.webhook_on && !(out.webhook_url ?? settings.webhook_url)) throw fail(400, 'Isi alamat webhook dulu')
  if (out.webhook_url && !settings.webhook_secret) out.webhook_secret = crypto.randomBytes(24).toString('hex')
  if (out.ai_key || out.ai_models || out.ai_provider) ai.clearRest()
  saveSettings(out)
  if (Object.keys(out).some(k => k.startsWith('bat_'))) wa.updateBattery()
  if ('lan' in out) setLan(out.lan)
  if ('retention_days' in out) pruneOld()
  return {}
})
route('GET battery', 1, () => ({ ...wa.batteryState(), ...Object.fromEntries(['bat_on', 'bat_stop', 'bat_resume', 'bat_charge_only'].map(k => [k, settings[k]])) }))
route('POST ai/test', 2, async () => { const r = await ai.test(); return { model: r.model } })
route('POST ai/clear', 2, () => { saveSettings({ ai_key: '', ai_on: false }); return {} })
route('POST webhook/test', 2, async () => { if (!settings.webhook_url) throw fail(400, 'Isi dan simpan alamat webhook dulu'); try { return { detail: await deliver(JSON.stringify({ event: 'test', data: { body: 'Tes dari Gateway WA' } })) } } catch (e) { throw fail(502, 'Webhook gagal: ' + (e.cause?.code || e.message)) } })

route('GET users', 2, () => db.all('SELECT id,username,role FROM users ORDER BY id'))
route('POST user', 2, async b => { await makeUser(b.username, b.password, oneOf(b.role, 'Peran', ['admin', 'operator'])); log('Login', 'Pengguna ditambahkan', b.username); return {} })
route('POST user/delete', 2, (b, u) => { const x = exists('users', b.id); if (x.id === u.id) throw fail(400, 'Akun yang sedang dipakai tidak bisa dihapus'); db.run('DELETE FROM users WHERE id=?', x.id); endLogins(x.id); log('Login', 'Pengguna dihapus', x.username); return {} })

// Cadangan: kontak, template, aturan, jadwal, dan pengaturan. Sesi WhatsApp, API key, dan akun tidak ikut.
const derive = (pw, salt) => crypto.scryptSync(String(pw), salt, 32, { N: 16384, r: 8, p: 1 })
const TABLES = { contacts: ['name', 'phone', 'tags'], templates: ['name', 'body'], auto_replies: ['name', 'match_type', 'keyword', 'win_from', 'win_to', 'action', 'reply', 'delay_max', 'priority', 'active'], schedules: ['name', 'target', 'body', 'repeat', 'at_time', 'at_date', 'days'] }
const BK = PUBLIC.filter(k => !['lan', 'webhook_on', 'ai_on'].includes(k))
route('POST backup', 2, b => {
  if (String(b.password ?? '').length < 8) throw fail(400, 'Kata sandi cadangan minimal 8 karakter')
  const salt = crypto.randomBytes(16).toString('hex'), data = { settings: Object.fromEntries(BK.map(k => [k, settings[k]])) }
  for (const t in TABLES) data[t] = db.all(`SELECT ${TABLES[t].join(',')} FROM ${t}`)
  return { text: JSON.stringify({ app: 'gateway-wa', v: 1, salt, data: seal(JSON.stringify(data), derive(b.password, salt)) }) }
})
route('POST restore', 2, b => {
  let d
  try { const f = JSON.parse(b.text); if (f.app !== 'gateway-wa') throw 0; d = JSON.parse(open(f.data, derive(b.password, f.salt))) } catch { throw fail(400, 'File cadangan atau kata sandinya salah') }
  const sid = db.get('SELECT id FROM sessions ORDER BY id LIMIT 1')?.id
  const conf = {}
  for (const k of BK) if (k in (d.settings || {}) && !(k === 'webhook_url' && !safeUrl(d.settings[k]))) conf[k] = CHECK[k](d.settings[k])
  // File cadangan dari orang lain tidak boleh mengalihkan API key atau isi chat ke alamat miliknya
  const ai_off = Boolean(settings.ai_key) && ['ai_provider', 'ai_base'].some(k => k in conf && conf[k] !== settings[k])
  const webhook_off = settings.webhook_on && 'webhook_url' in conf && conf.webhook_url !== settings.webhook_url
  if (ai_off) Object.assign(conf, { ai_key: '', ai_on: false })
  if (webhook_off) conf.webhook_on = false
  db.tx(() => {
    for (const t in TABLES) {
      if (t === 'schedules' && !sid) continue
      db.run(`DELETE FROM ${t}`)
      for (const r of d[t] || []) db.insert(t, { ...Object.fromEntries(TABLES[t].map(k => [k, r[k]])), ...(t === 'schedules' && { session_id: sid, active: 0 }) })
    }
    saveSettings(conf)
  })
  log('Sistem', 'Cadangan dipulihkan', [ai_off && 'API key AI dihapus karena alamat AI berubah', webhook_off && 'webhook dimatikan karena alamatnya berubah'].filter(Boolean).join(', '))
  return { ai_off, webhook_off, schedules_off: Boolean(sid && d.schedules?.length), schedules_skipped: Boolean(!sid && d.schedules?.length) }
})

// ---------- API untuk aplikasi lain ----------
const hits = new Map()
setInterval(() => hits.clear(), 60000).unref()
async function api(req, url, reply) {
  if (req.method === 'GET' && url.pathname === '/api/v1/health') return reply(200, { status: 'ok' })
  const ip = req.socket.remoteAddress, n = (hits.get(ip) || 0) + 1
  hits.set(ip, n)
  if (n > 100) return reply(429, { detail: 'Terlalu banyak permintaan. Batasnya 100 per menit.' })
  const m = /^wa_([0-9a-f]{8})_([0-9a-f]{48})$/.exec(req.headers['x-api-key'] || '')
  const k = m && db.get('SELECT * FROM api_keys WHERE prefix=? AND active=1', m[1])
  if (!k || !crypto.timingSafeEqual(sha(m[2]), Buffer.from(k.hash, 'hex'))) {
    if (n <= 3) log('API', 'Permintaan API ditolak', `API key salah, dari ${ip}`, 'error')
    return reply(401, { detail: 'API key tidak valid' })
  }
  if (req.method === 'POST' && url.pathname === '/api/v1/gateway/send') {
    const b = await readJson(req)
    const id = wa.enqueue(k.session_id, toChat(b.to), b.text, 'api')
    db.run('UPDATE api_keys SET uses=uses+1,last_used=? WHERE id=?', Date.now(), k.id)
    const end = Date.now() + 30000
    let row
    do { row = db.get('SELECT * FROM messages WHERE id=?', id); if (!row || row.status !== 'queued' || wa.info(k.session_id).status !== 'connected') break; await new Promise(r => setTimeout(r, 200)) } while (Date.now() < end)
    if (!row) throw fail(409, 'Pesan dibatalkan')
    return reply(201, wa.apiMessage(row))
  }
  if (req.method === 'GET' && url.pathname === '/api/v1/gateway/messages') {
    if (!k.can_read) return reply(403, { detail: 'API key ini hanya boleh mengirim' })
    const q = url.searchParams, dir = q.get('direction')
    if (dir && !['in', 'out'].includes(dir)) throw fail(422, 'direction harus in atau out')
    const limit = Number(q.get('limit') ?? 50), since = Number(q.get('since_id') ?? 0)
    if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(since) || since < 0) throw fail(422, 'limit harus 1 sampai 200 dan since_id harus angka')
    db.run('UPDATE api_keys SET last_used=? WHERE id=?', Date.now(), k.id)
    return reply(200, db.all(`SELECT * FROM messages WHERE session_id=? AND id>? AND status<>'draft' ${dir ? 'AND direction=?' : ''} ORDER BY id LIMIT ?`, ...[k.session_id, since, ...(dir ? [dir] : []), limit]).map(wa.apiMessage))
  }
  reply(404, { detail: 'Tidak ditemukan' })
}

async function readJson(req) {
  const parts = []; let size = 0
  for await (const c of req) { size += c.length; if (size > 5e6) throw fail(413, 'Data terlalu besar'); parts.push(c) }
  try { const j = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); if (!j || typeof j !== 'object') throw 0; return j } catch { throw fail(400, 'JSON tidak valid') }
}
const replier = res => (code, data) => { if (res.headersSent) return; res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(data)) }
const guard = fn => async (req, res) => {
  const reply = replier(res)
  try { await fn(req, new URL(req.url, 'http://x'), reply, res) } catch (e) {
    if (!e.http) log('Sistem', 'Kesalahan server', e.message, 'error')
    reply(e.http || 500, { detail: e.http ? e.message : 'Terjadi kesalahan di server' })
  }
}
const main = http.createServer(guard(async (req, url, reply, res) => {
  const p = url.pathname
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return reply(403, { detail: 'Alamat tidak diizinkan' })
  if (p.startsWith('/api/v1/')) return api(req, url, reply)
  if (req.method === 'GET' && p === '/hello') { // bukti ke kode Android bahwa ini server yang asli
    const n = url.searchParams.get('n') || ''
    if (!/^[0-9a-f]{64}$/.test(n)) return reply(400, {})
    res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
    return res.end(crypto.createHmac('sha256', INTERNAL_TOKEN).update('hello:' + n).digest('hex'))
  }
  if (req.method === 'GET' && (p === '/' || p === '/app.js' || p === '/app.css')) {
    res.writeHead(200, { 'content-type': { '/': 'text/html', '/app.js': 'text/javascript', '/app.css': 'text/css' }[p] + '; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" })
    return res.end(fs.readFileSync(path.join(ROOT, 'ui', p === '/' ? 'index.html' : p.slice(1))))
  }
  if (p.startsWith('/internal/')) {
    if (!same(req.headers['x-internal'], INTERNAL_TOKEN)) return reply(401, { detail: 'Ditolak' })
    if (p === '/internal/state') { const s = sessions(); return reply(200, { ok: true, paused: wa.batteryState().why, total: s.length, connected: s.filter(x => x.status === 'connected').length, queued: db.get(`SELECT COUNT(*) c FROM outbox WHERE status='queued'`).c }) }
    if (p === '/internal/battery') {
      const level = Number(url.searchParams.get('level'))
      if (level >= 0 && level <= 100) wa.updateBattery({ level, charging: url.searchParams.get('charging') === '1' })
      return reply(200, { paused: wa.batteryState().why })
    }
    if (p === '/internal/network') { wa.networkBack(); return reply(200, {}) }
    if (p === '/internal/unlock') { const u = db.get('SELECT * FROM users WHERE device=1'); if (!u) throw fail(404, 'Buka dengan kunci HP belum diaktifkan'); log('Login', `${u.username} masuk`, 'Kunci HP'); return reply(200, issue(u, true)) }
    return reply(404, {})
  }
  if (!p.startsWith('/ui/')) return reply(404, { detail: 'Tidak ditemukan' })
  if (!same(req.headers['x-app-token'], APP_TOKEN)) return reply(403, { detail: 'Tutup aplikasi lalu buka lagi' })
  const r = R[`${req.method} ${p.slice(4)}`]
  if (!r) return reply(404, { detail: 'Tidak ditemukan' })
  const u = r.role ? currentUser(req) : null
  if (r.role === 2 && u.role !== 'admin') throw fail(403, 'Hanya admin yang bisa membuka ini')
  reply(200, await r.fn(req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req), u))
}))
let lan = null
function setLan(on) {
  if (lan) { lan.close(); lan.closeAllConnections?.(); lan = null }
  if (!on) return
  lan = http.createServer(guard((req, url, reply) => !isPrivate(req.socket.remoteAddress) ? reply(403, { detail: 'Hanya untuk jaringan lokal' }) : (url.pathname.startsWith('/api/v1/') ? api(req, url, reply) : reply(404, { detail: 'Tidak ditemukan' }))))
  lan.on('error', e => log('Sistem', 'Mode LAN gagal menyala', e.message, 'error'))
  lan.listen(LAN_PORT, '0.0.0.0')
}

export function start() {
  process.on('unhandledRejection', e => log('Sistem', 'Kesalahan tak terduga', e?.message || e, 'error'))
  for (const f of ['session', 'messages.jsonl', 'api-key.txt']) fs.rmSync(path.join(DATA, f), { recursive: true, force: true }) // sisa versi 1.0 yang tidak terenkripsi
  main.on('error', e => { console.log(e.code === 'EADDRINUSE' ? `Port ${PORT} sudah dipakai aplikasi lain` : e.message); process.exit(1) })
  return new Promise(ok => main.listen(PORT, '127.0.0.1', () => {
    console.log(new Date().toISOString(), 'Server siap, versi', VERSION)
    pruneOld(); setInterval(pruneOld, 6 * 36e5)
    wa.startAll(); startWebhook(); setLan(settings.lan)
    ok()
  }))
}
