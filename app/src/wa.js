// Sesi WhatsApp, antrean kirim, auto-reply, broadcast, dan jadwal
import pino from 'pino'
import makeWASocket, * as B from '@whiskeysockets/baileys'
import { db, settings, log, fail, rand, seal, open, toChat, putMedia, getMedia } from './store.js'
import { generate } from './ai.js'
import { pushWebhook } from './webhook.js'

const { proto, DisconnectReason } = B
export const engine = { make: makeWASocket, download: (m, sock) => B.downloadMediaMessage(m, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage }) } // diganti tiruan saat pengujian
const logger = pino({ level: 'silent' })
const live = new Map() // id sesi -> { sock, status, qr, code, error, retries, timer, busy, nextAt }
const PRIO = { manual: 1, api: 1, auto: 2, ai: 2, schedule: 3, broadcast: 9 }
const sleep = ms => new Promise(r => setTimeout(r, ms))

export function info(id) {
  return live.get(id) || live.set(id, { sock: null, status: 'logged_out', qr: '', code: '', error: '', retries: 0, timer: null, busy: false, nextAt: 0 }).get(id)
}
const isLinked = id => { try { return Boolean(readCreds(id)?.account) } catch { return false } }
const setStatus = (id, status, error = '') => {
  const s = info(id)
  s.status = status; s.error = error
  db.update('sessions', id, { status })
}

// ---------- Kredensial terenkripsi di SQLite ----------
function readCreds(id) {
  const r = db.get(`SELECT v FROM auth_state WHERE session_id=? AND k='creds'`, id)
  return r ? JSON.parse(open(r.v), B.BufferJSON.reviver) : null
}
function authState(id) {
  const creds = readCreds(id) || B.initAuthCreds()
  const put = (k, v) => v == null
    ? db.run('DELETE FROM auth_state WHERE session_id=? AND k=?', id, k)
    : db.run('INSERT OR REPLACE INTO auth_state VALUES(?,?,?)', id, k, seal(JSON.stringify(v, B.BufferJSON.replacer)))
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const out = {}
          for (const i of ids) {
            const r = db.get('SELECT v FROM auth_state WHERE session_id=? AND k=?', id, `${type}:${i}`)
            if (!r) continue
            let v = JSON.parse(open(r.v), B.BufferJSON.reviver)
            if (type === 'app-state-sync-key') v = proto.Message.AppStateSyncKeyData.fromObject(v)
            out[i] = v
          }
          return out
        },
        listIds: async function * (type) {
          for (const r of db.all('SELECT k FROM auth_state WHERE session_id=? AND k LIKE ?', id, type + ':%')) yield r.k.slice(type.length + 1)
        },
        set: async data => db.tx(() => {
          for (const type in data) for (const i in data[type]) put(`${type}:${i}`, data[type][i])
        })
      }
    },
    saveCreds: () => put('creds', creds)
  }
}
const wipe = id => db.run('DELETE FROM auth_state WHERE session_id=?', id)

// ---------- Jeda karena baterai ----------
let battery = null, paused = '' // paused berisi alasannya
export const batteryState = () => ({ level: battery?.level ?? null, charging: Boolean(battery?.charging), paused: Boolean(paused), why: paused })
export function updateBattery(b) {
  if (b) battery = b
  if (!battery) return
  const { level, charging } = battery, S = settings
  let why = ''
  if (!charging && S.bat_charge_only) why = 'Hanya jalan saat dicas'
  else if (!charging && S.bat_on && level <= (paused ? S.bat_resume - 1 : S.bat_stop)) why = `Baterai ${level}%. Lanjut di ${S.bat_resume}% atau saat dicas`
  const was = Boolean(paused)
  paused = why
  if (was === Boolean(why)) {
    if (why) for (const [id, s] of live) if (s.status === 'paused') s.error = why
    return
  }
  log('Sistem', why ? 'Gateway dijeda' : 'Gateway dilanjutkan', why || `Baterai ${level}%${charging ? ', sedang dicas' : ''}`)
  for (const { id } of db.all('SELECT id FROM sessions')) {
    if (!isLinked(id)) continue
    if (why) { drop(id); setStatus(id, 'paused', why) } else { info(id).retries = 0; connect(id) }
  }
}
const notPaused = () => { if (paused) throw fail(409, 'Gateway sedang dijeda: ' + paused) }

// ---------- Sambungan ----------
function drop(id) {
  const s = info(id), old = s.sock
  clearTimeout(s.timer)
  s.sock = null; s.qr = ''; s.code = ''
  try { old?.end(undefined) } catch { /* sudah tertutup */ }
}

export function connect(id, onQr) {
  drop(id)
  const s = info(id)
  if (paused && isLinked(id)) return setStatus(id, 'paused', paused)
  setStatus(id, 'connecting')
  let auth
  try { auth = authState(id) } catch (e) {
    wipe(id); setStatus(id, 'logged_out', 'Sesi tidak bisa dibuka. Tautkan ulang.')
    return log('Sistem', 'Sesi tidak bisa dibuka', e.message, 'error')
  }
  const { state, saveCreds } = auth
  const sock = engine.make({
    auth: state, logger, markOnlineOnConnect: false, syncFullHistory: false,
    getMessage: async key => {
      const r = db.get('SELECT proto,body FROM messages WHERE session_id=? AND wa_id=?', id, key.id)
      return r?.proto ? proto.Message.decode(Buffer.from(r.proto, 'base64')) : r ? { conversation: r.body } : undefined
    }
  })
  s.sock = sock
  sock.ev.on('creds.update', () => { if (s.sock === sock) saveCreds() })
  sock.ev.on('connection.update', u => { if (s.sock === sock) onUpdate(id, s, sock, state, u, () => { const f = onQr; onQr = null; return f }) })
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    // Diproses satu per satu supaya urutan tersimpan sama dengan urutan datang
    for (const m of messages) s.inbox = (s.inbox || Promise.resolve()).then(() => onMessage(id, sock, m, type)).catch(e => log('Sistem', 'Pesan masuk gagal diproses', e.message, 'error'))
  })
  sock.ev.on('messages.update', list => {
    for (const { key, update } of list) {
      const a = update.status === 3 ? 1 : update.status >= 4 ? 2 : 0
      if (a) db.run(`UPDATE messages SET ack=? WHERE session_id=? AND direction='out' AND wa_id=? AND ack<?`, a, id, key.id, a)
    }
  })
}

function onUpdate(id, s, sock, state, { connection, lastDisconnect, qr }, takeQr) {
  if (qr) {
    const f = takeQr()
    if (f) f(sock)
    else if (!s.code) { s.qr = qr; setStatus(id, 'qr') }
  }
  if (connection === 'open') {
    s.retries = 0; s.qr = ''; s.code = ''
    const phone = sock.user?.id?.split(/[:@]/)[0] || ''
    setStatus(id, 'connected'); db.update('sessions', id, { phone })
    log('Sistem', 'Tersambung ke WhatsApp', nameOf(id))
    return void pump(id)
  }
  if (connection !== 'close') return
  const code = lastDisconnect?.error?.output?.statusCode
  s.sock = null; s.qr = ''; s.code = ''
  if (code === DisconnectReason.loggedOut) {
    wipe(id); setStatus(id, 'logged_out', 'Dikeluarkan dari WhatsApp. Tautkan ulang.')
    return log('Sistem', 'Nomor dikeluarkan dari WhatsApp', nameOf(id), 'error')
  }
  if (code === DisconnectReason.connectionReplaced || code === DisconnectReason.forbidden) {
    const why = code === DisconnectReason.forbidden ? 'Ditolak WhatsApp. Cek apakah nomor dibatasi.' : 'Sesi ini dipakai di tempat lain. Hentikan yang lain, lalu sambung ulang.'
    setStatus(id, 'disconnected', why)
    return log('Sistem', 'Sambungan dihentikan', why, 'error')
  }
  if (code !== DisconnectReason.restartRequired && !state.creds.account) {
    wipe(id)
    return setStatus(id, 'logged_out', 'Penautan belum selesai atau kode kedaluwarsa. Coba lagi.')
  }
  const wait = code === DisconnectReason.restartRequired ? 0 : Math.min(300000, 3000 * 2 ** s.retries++)
  setStatus(id, 'connecting', wait ? 'Terputus, sedang menyambung ulang' : '')
  if (s.retries === 1) log('Sistem', 'Sambungan terputus', `${nameOf(id)}, kode ${code ?? '-'}`)
  s.timer = setTimeout(() => connect(id), wait)
}

export function reconnect(id) {
  if (!isLinked(id)) throw fail(409, 'Nomor belum ditautkan')
  notPaused()
  info(id).retries = 0
  connect(id)
}
/** Dipanggil saat Wi-Fi atau data seluler kembali: jangan menunggu jeda sambung ulang yang panjang. */
export function networkBack() {
  for (const [id, s] of live) if (!s.sock && s.status === 'connecting' && isLinked(id)) { s.retries = 0; connect(id) }
}
export function linkQr(id) {
  notPaused()
  if (isLinked(id)) throw fail(409, 'Nomor ini sudah ditautkan')
  wipe(id); connect(id)
}
export async function linkCode(id, phone) {
  notPaused()
  if (isLinked(id)) throw fail(409, 'Nomor ini sudah ditautkan')
  const s = info(id)
  if (s.pairing) throw fail(409, 'Permintaan kode masih diproses')
  s.pairing = true
  let timer
  try {
    wipe(id)
    const code = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(fail(504, 'WhatsApp tidak merespons. Cek internet lalu coba lagi.')), 40000)
      connect(id, sock => { s.code = '…'; sock.requestPairingCode(phone).then(resolve, reject) })
    })
    s.code = code; setStatus(id, 'qr')
    return code
  } catch (e) {
    drop(id); wipe(id); setStatus(id, 'logged_out', e.message)
    throw e.http ? e : fail(502, 'WhatsApp menolak permintaan kode: ' + e.message)
  } finally { clearTimeout(timer); s.pairing = false }
}
export function cancelLink(id) { if (!isLinked(id)) { drop(id); wipe(id); setStatus(id, 'logged_out') } }
export async function logout(id) {
  const s = info(id)
  try { if (s.sock && isLinked(id)) await Promise.race([s.sock.logout(), sleep(8000)]) } catch { /* sesi lokal tetap dihapus */ }
  drop(id); wipe(id); setStatus(id, 'logged_out')
}
export async function removeSession(id) {
  await logout(id)
  db.tx(() => {
    for (const t of ['auto_replies', 'schedules', 'api_keys', 'outbox']) db.run(`DELETE FROM ${t} WHERE session_id=?`, id)
    db.run('DELETE FROM broadcast_targets WHERE broadcast_id IN(SELECT id FROM broadcasts WHERE session_id=?)', id)
    db.run('DELETE FROM broadcasts WHERE session_id=?', id)
    db.run(`UPDATE messages SET status='failed',error='Nomor dihapus' WHERE session_id=? AND status IN('queued','draft')`, id)
    db.run('DELETE FROM sessions WHERE id=?', id)
  })
  live.delete(id)
}
export async function groups(id) {
  const s = info(id)
  if (s.status !== 'connected') throw fail(503, 'WhatsApp belum terhubung')
  const all = Object.values(await s.sock.groupFetchAllParticipating())
  for (const g of all) db.run(`INSERT INTO chats(session_id,chat,name) VALUES(?,?,?) ON CONFLICT DO UPDATE SET name=excluded.name`, id, g.id, g.subject)
  return all.map(g => ({ id: g.id, name: g.subject, size: g.participants?.length || g.size || 0 })).sort((a, b) => a.name.localeCompare(b.name))
}
const nameOf = id => db.get('SELECT name FROM sessions WHERE id=?', id)?.name || ''

// ---------- Pesan masuk ----------
function content(message) {
  const c = B.normalizeMessageContent(message)
  if (!c) return null
  const text = c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || c.videoMessage?.caption || c.documentMessage?.caption || ''
  const kind = c.imageMessage ? 'gambar' : c.videoMessage ? 'video' : c.audioMessage ? 'suara' : c.documentMessage ? (/\.apk$/i.test(c.documentMessage.fileName || '') || /android\.package-archive/i.test(c.documentMessage.mimetype || '') ? 'aplikasi' : 'dokumen') : c.stickerMessage ? 'stiker'
    : c.locationMessage ? 'lokasi' : c.contactMessage ? 'kontak' : text ? 'text' : null
  return kind && { text, kind }
}
async function realNumber(sock, jid, alt) {
  if (jid.endsWith('@lid')) {
    if (alt?.endsWith('@s.whatsapp.net')) jid = alt
    else jid = (await sock.signalRepository?.lidMapping?.getPNForLID(jid).catch(() => null)) || jid
  }
  jid = jid.replace(/:\d+@/, '@')
  return jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : jid
}
let downloads = Promise.resolve()
async function onMessage(id, sock, m, type) {
  const jid = m.key?.remoteJid
  if (!jid || m.key.fromMe || jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) return
  const group = jid.endsWith('@g.us')
  if (group && !settings.save_groups) return
  const c = content(m.message)
  if (!c) return
  const chat = group ? jid : await realNumber(sock, jid, m.key.remoteJidAlt)
  const sender = group ? await realNumber(sock, m.key.participant || '', m.key.participantAlt) : chat
  const at = Number(m.messageTimestamp || 0) * 1000 || Date.now()
  if (db.get(`SELECT id FROM messages WHERE session_id=? AND direction='in' AND wa_id=?`, id, m.key.id)) return // pesan ganda
  const mid = db.tx(() => {
    const n = db.insert('messages', { session_id: id, direction: 'in', chat, sender, body: c.text, kind: c.kind, status: 'received', wa_id: m.key.id, created_at: at })
    if (group) db.run('INSERT OR IGNORE INTO chats(session_id,chat) VALUES(?,?)', id, chat)
    else db.run(`INSERT INTO chats(session_id,chat,name) VALUES(?,?,?) ON CONFLICT DO UPDATE SET name=CASE WHEN excluded.name='' THEN name ELSE excluded.name END`, id, chat, m.pushName || '')
    return n
  })
  pushWebhook(apiMessage(db.get('SELECT * FROM messages WHERE id=?', mid)))
  const img = B.normalizeMessageContent(m.message)?.imageMessage
  if (img && Number(img.fileLength || 0) <= 8e6) { // diunduh di belakang layar supaya pesan berikutnya tidak menunggu
    downloads = downloads.then(async () => {
      const buf = await timeout(engine.download(m, sock), 60000)
      const media_id = putMedia(buf, { w: Number(img.width), h: Number(img.height) })
      db.update('messages', mid, { media_id })
    }).catch(e => log('Sistem', 'Gambar masuk tidak bisa diunduh', e.message))
  }
  // Pesan lama yang baru tersinkron tidak dibalas otomatis
  if (type === 'notify' && !group && c.text && Date.now() - at < 600000) autoReply(id, chat, c.text).catch(e => log('Balasan', 'Balasan otomatis gagal', e.message, 'error'))
}
export const apiMessage = m => ({ id: m.id, session_id: m.session_id, direction: m.direction, chat_number: m.chat, body: m.body, status: m.status === 'draft' ? 'queued' : m.status, error: m.error || '', created_at: new Date(m.created_at).toISOString() })

// ---------- Auto-reply ----------
const hhmm = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
function inWindow(from, to, now = new Date()) {
  if (!from || !to) return true
  const n = now.getHours() * 60 + now.getMinutes(), a = hhmm(from), b = hhmm(to)
  return a <= b ? n >= a && n < b : n >= a || n < b // jam malam melewati tengah malam
}
export function matchRule(id, text) {
  const t = text.trim().toLowerCase()
  return db.all('SELECT * FROM auto_replies WHERE active=1 AND (session_id IS NULL OR session_id=?) ORDER BY priority,id', id).find(r => {
    const k = r.keyword.trim().toLowerCase()
    const hit = r.match_type === 'any' || (k && (r.match_type === 'equals' ? t === k : r.match_type === 'starts_with' ? t.startsWith(k) : t.includes(k)))
    return hit && inWindow(r.win_from, r.win_to)
  })
}
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const fill = (body, name) => body.replace(/\{\{?\s*(name|nama)\s*\}?\}/gi, () => name || '').replace(/\{\{?\s*tanggal\s*\}?\}/gi, () => { const d = new Date(); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` })
export const contactName = (id, chat) => db.get('SELECT name FROM contacts WHERE phone=?', chat)?.name || db.get('SELECT name FROM chats WHERE session_id=? AND chat=?', id, chat)?.name || ''
/** Tautan yang ditulis AI tapi tidak ada di instruksi pemilik: bisa hasil pancingan lawan bicara. */
export function strangeLink(text, known) {
  const hosts = [...text.matchAll(/(?:https?:\/\/|www\.)([^\s\/?#]+)|\b((?:[a-z0-9-]+\.)+(?:com|net|org|id|co|io|me|ly|link|site|xyz|top|info|app|online|shop|click|live|vip|cc|ru|cn|gg|to))\b/gi)].map(m => (m[1] || m[2]).toLowerCase().replace(/^www\./, ''))
  return hosts.find(h => !known.toLowerCase().includes(h))
}
async function autoReply(id, chat, text) {
  const r = matchRule(id, text)
  if (!r) return
  // Pengaman balas-membalas dengan bot lain
  const n = db.get(`SELECT COUNT(*) c FROM messages WHERE session_id=? AND chat=? AND origin IN('auto','ai') AND created_at>?`, id, chat, Date.now() - 36e5).c
  if (n >= settings.reply_per_hour) return log('Balasan', 'Balasan otomatis ditahan', `Sudah ${n} balasan ke nomor ini dalam 1 jam`)
  const S = r.delay_max, total = rand(Math.max(S / 2, S - 10), S) * 1000, typing = Math.min(rand(2000, 4000), total / 2)
  let body = fill(r.reply, contactName(id, chat)), draft = false
  const due = Date.now() + total - typing
  if (r.action === 'ai') {
    try {
      body = await generate(id, chat); draft = settings.ai_approval
      const link = !draft && strangeLink(body, settings.ai_prompt + ' ' + r.reply)
      if (link) { draft = true; log('AI', 'Balasan AI ditahan untuk diperiksa', 'Berisi tautan yang tidak ada di instruksi: ' + link, 'error') }
    } catch (e) {
      log('AI', 'AI gagal membalas', e.message, 'error')
      if (!r.reply && !r.media_id) return // teks di aturan dipakai sebagai cadangan
    }
  }
  enqueue(id, chat, body, r.action === 'ai' ? 'ai' : 'auto', { send_at: due, typing_ms: Math.round(typing), draft, media_id: r.media_id })
}

// ---------- Antrean kirim: satu per nomor, tersimpan di database ----------
export function enqueue(id, chat, body, origin, o = {}) {
  body = String(body ?? '').trim()
  if (!body && !o.media_id) throw fail(400, 'Isi pesan kosong')
  if (body.length > 10000) throw fail(400, 'Pesan terlalu panjang')
  if (!db.get('SELECT id FROM sessions WHERE id=?', id)) throw fail(404, 'Nomor pengirim tidak ada')
  const mid = db.tx(() => {
    // ID WhatsApp dibuat sekarang, jadi kirim ulang setelah service mati tidak menghasilkan pesan ganda
    const m = db.insert('messages', { session_id: id, direction: 'out', chat, body, media_id: o.media_id, kind: o.media_id ? 'gambar' : 'text', status: o.draft ? 'draft' : 'queued', wa_id: B.generateMessageIDV2(), origin, created_at: Date.now() })
    db.insert('outbox', { message_id: m, session_id: id, prio: PRIO[origin] || 5, typing_ms: o.typing_ms || 0, send_at: o.send_at || Date.now(), status: o.draft ? 'draft' : 'queued', target_id: o.target_id })
    return m
  })
  setImmediate(pump, id)
  return mid
}
export function decideDraft(mid, ok, text) {
  const m = db.get(`SELECT * FROM messages WHERE id=? AND status='draft'`, mid)
  if (!m) throw fail(404, 'Draf tidak ada')
  db.tx(() => {
    if (ok) {
      db.update('messages', mid, { status: 'queued', body: String(text || m.body).trim(), created_at: Date.now() })
      db.run(`UPDATE outbox SET status='queued',send_at=? WHERE message_id=?`, Date.now(), mid)
    } else { db.run('DELETE FROM outbox WHERE message_id=?', mid); db.run('DELETE FROM messages WHERE id=?', mid) }
  })
  pump(m.session_id)
}
export function retry(mid) {
  const m = db.get(`SELECT * FROM messages WHERE id=? AND direction='out' AND status='failed'`, mid)
  if (!m) throw fail(404, 'Pesan gagal tidak ditemukan')
  return enqueue(m.session_id, m.chat, m.body, 'manual', { media_id: m.media_id })
}
function finish(o, status, error = '', extra = {}) {
  db.tx(() => {
    db.update('messages', o.message_id, { status, error: String(error).slice(0, 255), ...extra })
    db.update('outbox', o.id, { status: status === 'sent' ? 'done' : 'failed' })
    if (o.target_id) {
      db.update('broadcast_targets', o.target_id, { status, error: String(error).slice(0, 255) })
      const b = db.get('SELECT b.* FROM broadcasts b JOIN broadcast_targets t ON t.broadcast_id=b.id WHERE t.id=?', o.target_id)
      if (b) db.update('broadcasts', b.id, { next_at: Date.now() + rand(b.delay * 0.7, b.delay * 1.5) * 1000 })
    }
  })
  const who = o.chat.includes('@') ? (db.get('SELECT name FROM chats WHERE session_id=? AND chat=?', o.session_id, o.chat)?.name || 'grup') : contactName(o.session_id, o.chat) || '+' + o.chat
  const via = { manual: 'Manual', api: 'Lewat API', auto: 'Balasan otomatis', ai: 'Balasan AI', schedule: 'Jadwal', broadcast: 'Broadcast' }[o.origin] || ''
  log('Kirim', (status === 'sent' ? 'Terkirim ke ' : 'Gagal kirim ke ') + who, status === 'sent' ? via : error, status === 'sent' ? 'info' : 'error')
}
const known = new Map() // nomor -> { jid, until }
async function resolveJid(sock, chat) {
  if (chat.includes('@')) return chat
  const hit = known.get(chat)
  if (hit?.until > Date.now()) return hit.jid
  const [r] = (await sock.onWhatsApp(chat + '@s.whatsapp.net')) || []
  if (!r?.exists) throw Object.assign(new Error('Nomor tidak terdaftar di WhatsApp'), { permanent: true })
  known.set(chat, { jid: r.jid, until: Date.now() + 864e5 })
  if (known.size > 2000) known.delete(known.keys().next().value)
  return r.jid
}
const timeout = (p, ms) => { let t; return Promise.race([p, new Promise((_, j) => { t = setTimeout(() => j(new Error('Waktu kirim habis')), ms) })]).finally(() => clearTimeout(t)) }

function outgoing(o) {
  if (!o.media_id) return { text: o.body }
  let g
  try { g = getMedia(o.media_id) } catch (e) { throw Object.assign(e, { permanent: true }) }
  // Ukuran dan gambar kecil sudah disiapkan aplikasi, jadi Baileys tidak butuh pustaka gambar tambahan
  return { image: g.data, mimetype: 'image/jpeg', jpegThumbnail: g.thumb || '', ...(g.w && g.h && { width: g.w, height: g.h }), ...(o.body && { caption: o.body }) }
}
export async function pump(id) {
  const s = info(id)
  if (s.busy) return
  s.busy = true
  try {
    for (;;) {
      if (s.status !== 'connected' || !s.sock) return
      if (s.nextAt > Date.now()) await sleep(s.nextAt - Date.now())
      const o = db.get(`SELECT o.*,m.chat,m.body,m.media_id,m.wa_id,m.origin,m.created_at FROM outbox o JOIN messages m ON m.id=o.message_id
        WHERE o.session_id=? AND o.status='queued' AND o.send_at<=? ORDER BY o.prio,o.send_at,o.id LIMIT 1`, id, Date.now())
      if (!o) return
      const sock = s.sock
      if (!sock || s.status !== 'connected') return
      db.update('outbox', o.id, { status: 'sending' })
      try {
        const content = outgoing(o)
        const jid = await timeout(resolveJid(sock, o.chat), 20000)
        if (o.typing_ms) {
          await sock.sendPresenceUpdate('composing', jid).catch(() => {})
          await sleep(o.typing_ms)
          await sock.sendPresenceUpdate('paused', jid).catch(() => {})
        }
        const r = await timeout(sock.sendMessage(jid, content, { messageId: o.wa_id }), o.media_id ? 120000 : 45000)
        finish(o, 'sent', '', { proto: r?.message ? Buffer.from(proto.Message.encode(r.message).finish()).toString('base64') : null })
      } catch (e) {
        if (!db.get('SELECT id FROM outbox WHERE id=?', o.id)) return // nomor dihapus saat mengirim
        if (e.permanent) finish(o, 'failed', e.message)
        else if (s.sock !== sock || s.status !== 'connected') db.update('outbox', o.id, { status: 'queued' }) // putus: tunggu tersambung
        else if (o.attempts >= 2) finish(o, 'failed', e.message)
        else db.update('outbox', o.id, { status: 'queued', attempts: o.attempts + 1, send_at: Date.now() + 10000 * (o.attempts + 1) })
      }
      s.nextAt = Date.now() + rand(settings.gap_min, Math.max(settings.gap_min, settings.gap_max)) * 1000
    }
  } finally { s.busy = false }
}

// ---------- Jadwal dan broadcast ----------
export function nextRun(x, after = Date.now()) {
  const [h, m] = x.at_time.split(':').map(Number)
  if (x.repeat === 'once') { const [y, mo, d] = x.at_date.split('-').map(Number); return new Date(y, mo - 1, d, h, m).getTime() }
  for (let i = 0; i < 8; i++) {
    const d = new Date(after); d.setDate(d.getDate() + i); d.setHours(h, m, 0, 0)
    if (d.getTime() > after && x.days[(d.getDay() + 6) % 7] === '1') return d.getTime() // urutan hari: Senin sampai Minggu
  }
  return null
}
function tick() {
  const now = Date.now()
  for (const x of db.all('SELECT * FROM schedules WHERE active=1 AND next_run<=?', now)) {
    db.tx(() => {
      const next = x.repeat === 'once' ? null : nextRun(x, now)
      db.update('schedules', x.id, { next_run: next, active: next ? 1 : 0 })
      if (now - x.next_run > 36e5) log('Jadwal', `Jadwal "${x.name}" dilewati`, 'HP mati atau server berhenti pada waktunya', 'error')
      else enqueue(x.session_id, x.target, fill(x.body, contactName(x.session_id, x.target)), 'schedule', { media_id: x.media_id })
    })
  }
  db.run(`UPDATE broadcasts SET status='running' WHERE status='scheduled' AND scheduled_at<=?`, now)
  const midnight = new Date().setHours(0, 0, 0, 0)
  for (const b of db.all(`SELECT * FROM broadcasts WHERE status='running'`)) {
    if (db.get(`SELECT id FROM broadcast_targets WHERE broadcast_id=? AND status='queued' LIMIT 1`, b.id) || b.next_at > now) continue
    const t = db.get(`SELECT * FROM broadcast_targets WHERE broadcast_id=? AND status='pending' ORDER BY id LIMIT 1`, b.id)
    if (!t) {
      const bad = db.get(`SELECT COUNT(*) c FROM broadcast_targets WHERE broadcast_id=? AND status='failed'`, b.id).c
      db.update('broadcasts', b.id, { status: 'done', note: bad ? `${bad} gagal` : '' })
      log('Broadcast', `Broadcast "${b.name}" selesai`, bad ? `${bad} gagal` : 'Semua terkirim')
      continue
    }
    if (info(b.session_id).status !== 'connected') continue
    const used = db.get(`SELECT COUNT(*) c FROM messages WHERE origin='broadcast' AND created_at>=? AND session_id=?`, midnight, b.session_id).c
    if (used >= settings.broadcast_daily) { if (!b.note) db.update('broadcasts', b.id, { note: 'Batas harian tercapai, lanjut besok' }); continue }
    db.tx(() => {
      db.update('broadcasts', b.id, { note: '' })
      db.update('broadcast_targets', t.id, { status: 'queued' })
      enqueue(b.session_id, t.phone, fill(b.body, t.name || contactName(b.session_id, t.phone)), 'broadcast', { target_id: t.id, media_id: b.media_id })
    })
  }
  for (const o of db.all(`SELECT o.*,m.chat,m.origin FROM outbox o JOIN messages m ON m.id=o.message_id WHERE o.status='queued' AND m.created_at<?`, now - settings.queue_ttl_h * 36e5)) finish(o, 'failed', 'Terlalu lama di antrean')
  for (const id of live.keys()) pump(id)
}
export function stopBroadcast(id, status) {
  db.tx(() => {
    db.update('broadcasts', id, { status, note: '' })
    const q = db.all(`SELECT o.id,o.message_id,o.target_id FROM outbox o JOIN broadcast_targets t ON t.id=o.target_id WHERE t.broadcast_id=? AND o.status='queued'`, id)
    for (const o of q) { // belum dikirim: tarik kembali dari antrean
      db.run('DELETE FROM outbox WHERE id=?', o.id); db.run('DELETE FROM messages WHERE id=?', o.message_id)
      db.update('broadcast_targets', o.target_id, { status: 'pending' })
    }
    if (status === 'cancelled') db.run(`UPDATE broadcast_targets SET status='cancelled' WHERE broadcast_id=? AND status='pending'`, id)
  })
}
export function startAll() {
  db.run(`UPDATE outbox SET status='queued' WHERE status='sending'`)
  for (const { id } of db.all('SELECT id FROM sessions')) {
    if (isLinked(id)) connect(id); else { wipe(id); setStatus(id, 'logged_out') }
  }
  return setInterval(() => { try { tick() } catch (e) { log('Sistem', 'Pengatur waktu gagal', e.message, 'error') } }, 1000)
}
