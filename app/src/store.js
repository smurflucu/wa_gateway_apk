// Database, enkripsi, dan pengaturan
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { makeCrypt } from './cryptdb.js'

export const DATA = process.env.WA_DATA || path.join(process.cwd(), 'data')
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 })
const FILE = path.join(DATA, 'gateway.db')
// Kunci folder tertinggal kalau proses dimatikan paksa. Aman dihapus karena hanya ada satu proses server.
fs.rmSync(FILE + '.lock', { recursive: true, force: true })
// Kunci induk dijaga Android Keystore dan dikirim saat proses mulai
const MASTER = process.env.WA_MASTER ? Buffer.from(process.env.WA_MASTER, 'hex') : crypto.createHash('sha256').update('mode-pengembangan').digest()
delete process.env.WA_MASTER
const opened = makeCrypt(MASTER)(FILE), raw = opened.db

const nul = p => p.map(v => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v))
export const db = {
  run: (sql, ...p) => raw.run(sql, nul(p)),
  get: (sql, ...p) => raw.get(sql, nul(p)) || null,
  all: (sql, ...p) => raw.all(sql, nul(p)),
  insert: (table, row) => {
    const k = Object.keys(row)
    return Number(raw.run(`INSERT INTO ${table}(${k.join(',')}) VALUES(${k.map(() => '?').join(',')})`, nul(Object.values(row))).lastInsertRowid)
  },
  update: (table, id, row) => {
    const k = Object.keys(row)
    if (k.length) raw.run(`UPDATE ${table} SET ${k.map(x => x + '=?').join(',')} WHERE id=?`, nul([...Object.values(row), id]))
  },
  tx: fn => {
    if (raw.inTransaction) return fn()
    raw.exec('BEGIN IMMEDIATE')
    try { const r = fn(); raw.exec('COMMIT'); return r } catch (e) { raw.exec('ROLLBACK'); throw e }
  },
  close: () => raw.close()
}

raw.exec(`
PRAGMA synchronous=NORMAL;
PRAGMA secure_delete=ON;
PRAGMA temp_store=MEMORY;
PRAGMA cache_size=-16000;
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT, status TEXT NOT NULL DEFAULT 'logged_out', created_at INTEGER);
CREATE TABLE IF NOT EXISTS auth_state(session_id INTEGER, k TEXT, v TEXT, PRIMARY KEY(session_id,k)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER, direction TEXT, chat TEXT, sender TEXT, body TEXT, kind TEXT DEFAULT 'text',
  status TEXT, ack INTEGER DEFAULT 0, wa_id TEXT, error TEXT DEFAULT '', origin TEXT DEFAULT '', proto TEXT, created_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS u_msg ON messages(session_id,direction,wa_id);
CREATE INDEX IF NOT EXISTS i_chat ON messages(session_id,chat,id);
CREATE INDEX IF NOT EXISTS i_time ON messages(created_at);
CREATE TABLE IF NOT EXISTS chats(session_id INTEGER, chat TEXT, name TEXT DEFAULT '', read_id INTEGER DEFAULT 0, PRIMARY KEY(session_id,chat)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, message_id INTEGER UNIQUE, session_id INTEGER, prio INTEGER, typing_ms INTEGER DEFAULT 0, send_at INTEGER,
  attempts INTEGER DEFAULT 0, status TEXT DEFAULT 'queued', target_id INTEGER);
CREATE INDEX IF NOT EXISTS i_out ON outbox(session_id,status,send_at);
CREATE TABLE IF NOT EXISTS contacts(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, phone TEXT UNIQUE, tags TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS templates(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, body TEXT);
CREATE TABLE IF NOT EXISTS auto_replies(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, session_id INTEGER, match_type TEXT, keyword TEXT DEFAULT '', win_from TEXT DEFAULT '', win_to TEXT DEFAULT '',
  action TEXT DEFAULT 'text', reply TEXT DEFAULT '', delay_max INTEGER DEFAULT 10, priority INTEGER DEFAULT 100, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS schedules(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, session_id INTEGER, target TEXT, body TEXT, repeat TEXT, at_time TEXT, at_date TEXT DEFAULT '', days TEXT DEFAULT '1111111', next_run INTEGER, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS broadcasts(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, session_id INTEGER, body TEXT, delay INTEGER, status TEXT, scheduled_at INTEGER, next_at INTEGER DEFAULT 0, note TEXT DEFAULT '', created_by TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS broadcast_targets(id INTEGER PRIMARY KEY AUTOINCREMENT, broadcast_id INTEGER, phone TEXT, name TEXT DEFAULT '', status TEXT DEFAULT 'pending', error TEXT DEFAULT '', UNIQUE(broadcast_id,phone));
CREATE TABLE IF NOT EXISTS api_keys(id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER, name TEXT, prefix TEXT UNIQUE, hash TEXT, can_read INTEGER DEFAULT 1, active INTEGER DEFAULT 1, uses INTEGER DEFAULT 0, last_used INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS webhook_queue(id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT, attempts INTEGER DEFAULT 0, next_at INTEGER);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE COLLATE NOCASE, role TEXT, salt TEXT, hash TEXT, fails INTEGER DEFAULT 0, locked_until INTEGER DEFAULT 0, device INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, level TEXT, title TEXT, detail TEXT DEFAULT '', at INTEGER);
`)

for (const t of ['messages', 'auto_replies', 'schedules', 'broadcasts']) if (!db.all(`PRAGMA table_info(${t})`).some(c => c.name === 'media_id')) raw.exec(`ALTER TABLE ${t} ADD COLUMN media_id TEXT`)
raw.exec('CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, w INTEGER, h INTEGER, size INTEGER, thumb TEXT, created_at INTEGER)')

// ---------- Enkripsi nilai ----------
export function seal(text, key = MASTER) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv)
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64')
}
export function open(sealed, key = MASTER) {
  const b = Buffer.from(sealed, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
  d.setAuthTag(b.subarray(-16))
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8')
}

// ---------- Gambar: disimpan terenkripsi, satu file per gambar ----------
const MEDIA = path.join(DATA, 'media')
fs.mkdirSync(MEDIA, { recursive: true, mode: 0o700 })
const mediaFile = id => path.join(MEDIA, id + '.bin')
export function putMedia(buf, { w, h, thumb } = {}) {
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  if (!jpeg) throw fail(400, 'Format gambar tidak didukung')
  if (buf.length > 8e6) throw fail(413, 'Gambar terlalu besar')
  const id = crypto.randomBytes(16).toString('hex'), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', MASTER, iv)
  fs.writeFileSync(mediaFile(id), Buffer.concat([iv, c.update(buf), c.final(), c.getAuthTag()]), { mode: 0o600 })
  const n = v => (Number.isInteger(v) && v > 0 && v < 20000 ? v : null)
  db.insert('media', { id, w: n(w), h: n(h), size: buf.length, thumb: typeof thumb === 'string' && /^[A-Za-z0-9+/=]{1,30000}$/.test(thumb) ? thumb : null, created_at: Date.now() })
  return id
}
export function getMedia(id) {
  const m = db.get('SELECT * FROM media WHERE id=?', String(id))
  if (!m || !fs.existsSync(mediaFile(m.id))) throw fail(404, 'Gambar sudah tidak ada')
  const b = fs.readFileSync(mediaFile(m.id)), d = crypto.createDecipheriv('aes-256-gcm', MASTER, b.subarray(0, 12))
  d.setAuthTag(b.subarray(-16))
  return { ...m, data: Buffer.concat([d.update(b.subarray(12, -16)), d.final()]) }
}
/** Menghapus gambar yang tidak lagi dipakai pesan, aturan, jadwal, atau broadcast mana pun. */
export function cleanMedia(minAge = 864e5) {
  const used = ['messages', 'auto_replies', 'schedules', 'broadcasts'].map(t => `SELECT media_id FROM ${t} WHERE media_id IS NOT NULL`).join(' UNION ')
  for (const { id } of db.all(`SELECT id FROM media WHERE created_at<=? AND id NOT IN(${used})`, Date.now() - minAge)) {
    fs.rmSync(mediaFile(id), { force: true }); db.run('DELETE FROM media WHERE id=?', id)
  }
}

// ---------- Pengaturan ----------
const DEFAULTS = {
  gap_min: 1.5, gap_max: 4, broadcast_daily: 200, queue_ttl_h: 24, reply_per_hour: 5, save_groups: false, retention_days: 90, autolock_min: 5,
  bat_on: false, bat_stop: 20, bat_resume: 30, bat_charge_only: false,
  lan: false, webhook_on: false, webhook_url: '', webhook_secret: '',
  ai_on: false, ai_provider: 'gemini', ai_base: 'https://api.openai.com/v1', ai_key: '', ai_mask: true, ai_approval: true, ai_context: 6,
  ai_models: ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
  ai_prompt: 'Jawab dengan sopan, singkat, dan dalam bahasa lawan bicara. Kalau tidak tahu, katakan akan dicek dulu. Jangan mengarang data.'
}
const SECRET = new Set(['webhook_secret', 'ai_key'])
const cache = { ...DEFAULTS }
for (const { k, v } of db.all('SELECT * FROM settings')) {
  if (!(k in DEFAULTS)) continue
  try { cache[k] = JSON.parse(SECRET.has(k) ? open(v) : v) } catch { /* kunci berubah: pakai bawaan */ }
}
export const settings = cache
export function saveSettings(obj) {
  db.tx(() => {
    for (const [k, v] of Object.entries(obj)) {
      if (!(k in DEFAULTS)) continue
      const j = JSON.stringify(v)
      db.run('INSERT OR REPLACE INTO settings VALUES(?,?)', k, SECRET.has(k) ? seal(j) : j)
    }
  })
  for (const [k, v] of Object.entries(obj)) if (k in DEFAULTS) cache[k] = v
}

// ---------- Utilitas ----------
export function log(kind, title, detail = '', level = 'info') {
  db.insert('logs', { kind, level, title, detail: String(detail).slice(0, 300), at: Date.now() })
  if (level === 'error') console.log(new Date().toISOString(), kind, title.replace(/\d{6,}/g, '***'), String(detail).replace(/\d{6,}/g, '***').slice(0, 200))
}
export const fail = (http, message) => Object.assign(new Error(message), { http })
export const rand = (a, b) => a + Math.random() * (b - a)
export function normalizePhone(value) {
  let d = String(value ?? '').replace(/\D/g, '')
  if (d.startsWith('0')) d = '62' + d.slice(1)
  else if (d.startsWith('620')) d = '62' + d.slice(3)
  if (!/^\d{9,15}$/.test(d)) throw fail(400, 'Nomor tidak valid. Contoh: 08123456789')
  return d
}
/** Tujuan: nomor telepon, ID grup, atau ID @lid. Hasilnya nilai kolom "chat". */
export function toChat(value) {
  const v = String(value ?? '').trim()
  if (/^[\d-]+@(g\.us|lid)$/.test(v)) return v
  if (/^\d+@s\.whatsapp\.net$/.test(v)) return v.split('@')[0]
  if (v.includes('@')) throw fail(400, 'Tujuan tidak dikenal')
  return normalizePhone(v)
}
export function pruneOld() {
  const days = Number(settings.retention_days)
  if (days > 0) {
    const t = Date.now() - days * 864e5
    db.run(`DELETE FROM messages WHERE created_at<? AND status NOT IN('queued','draft')`, t)
    db.run('DELETE FROM outbox WHERE message_id NOT IN(SELECT id FROM messages)')
    db.run('DELETE FROM logs WHERE at<?', t)
  }
  db.run(`DELETE FROM outbox WHERE status IN('done','failed','cancelled')`)
  db.run('DELETE FROM logs WHERE id<(SELECT MAX(id) FROM logs)-5000')
  cleanMedia()
}

if (opened.note === 'converted') log('Sistem', 'Database sekarang terenkripsi')
if (opened.note === 'failed') log('Sistem', 'Database belum bisa dienkripsi', opened.error.message + '. Dicoba lagi saat server dinyalakan berikutnya.', 'error')
if (opened.note === 'unreadable') log('Sistem', 'Data lama tidak bisa dibuka', 'Kunci enkripsi di HP ini sudah berganti. Pulihkan dari file cadangan.', 'error')
