// Uji menyeluruh dengan WhatsApp tiruan. Jalankan: node --experimental-global-webcrypto test/run.mjs
import { EventEmitter } from 'node:events'
import http from 'node:http'
import fs from 'node:fs'
import crypto from 'node:crypto'
const D = '/tmp/gwtest'; fs.rmSync(D, { recursive: true, force: true })
process.env.WA_DATA = D; process.env.PORT = '8710'; process.env.WA_MASTER = 'ab'.repeat(32)
await import('../app/src/compat.js')
{ const t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }); ok0(t.decode(Buffer.from('halo é 😀 \ufffd')) === 'halo é 😀 \ufffd'); let e; try { t.decode(Buffer.from([0x61, 0xff])) } catch (x) { e = x } ok0(e instanceof TypeError); ok0(t.decode() === '') }
function ok0(c) { if (!c) { console.log('GAGAL TextDecoder'); process.exit(1) } }
const { start } = await import('../app/src/app.js'), wa = await import('../app/src/wa.js'), st = await import('../app/src/store.js'), ai = await import('../app/src/ai.js')
const B = await import('../app/node_modules/@whiskeysockets/baileys/lib/index.js')
const { db } = st
let bad = 0, n = 0; const ok = (c, t, x) => { n++; if (!c) { bad++; console.log('GAGAL', t, x ?? '') } }
const wait = async (f, ms = 9000) => { const e = Date.now() + ms; while (Date.now() < e) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 50)) } return null }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const socks = []; const sentLog = []; let sendMode = 'ok', autoOpen = true
wa.engine.make = ({ auth }) => {
  const ev = new EventEmitter(), s = { ev, auth, user: { id: '628111:5@s.whatsapp.net' }, ended: false,
    end() { s.ended = true }, async logout() {}, async requestPairingCode() { return 'ABCD1234' },
    async onWhatsApp(j) { return j.startsWith('62899') ? [] : [{ exists: true, jid: j }] },
    async sendPresenceUpdate(t, j) { sentLog.push({ p: t, j }) },
    async sendMessage(j, c, o) { if (sendMode === 'hang') return new Promise(() => {}); if (sendMode === 'fail') throw new Error('rusak'); sentLog.push({ j, t: c.text, id: o.messageId, at: Date.now() }); return { message: { conversation: c.text } } },
    signalRepository: { lidMapping: { getPNForLID: async l => (l.startsWith('777') ? '628777:0@s.whatsapp.net' : null) } },
    async groupFetchAllParticipating() { return { 'g1@g.us': { id: '123456-1@g.us', subject: 'Tim', participants: [1, 2] } } } }
  socks.push(s)
  setImmediate(() => { if (auth.creds.account) { if (autoOpen) ev.emit('connection.update', { connection: 'open' }) } else ev.emit('connection.update', { qr: 'QRDATA' }) })
  return s
}
const last = () => socks.at(-1)
const link = () => { const s = last(); s.auth.creds.account = { x: 1 }; s.ev.emit('creds.update', {}); s.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 515 } } } }) }
await start()
const T = fs.readFileSync(D + '/app-token.txt', 'utf8'), I = fs.readFileSync(D + '/internal-token.txt', 'utf8')
let S = ''
const call = async (m, p, b, h = {}) => { const r = await fetch('http://127.0.0.1:8710' + p, { method: m, headers: { 'x-app-token': T, 'x-session': S, 'x-active': '1', ...h }, body: b && JSON.stringify(b) }); return { s: r.status, ...(await r.json().then(j => (Array.isArray(j) ? { list: j } : j)).catch(() => ({}))) } }
const G = (p, h) => call('GET', '/ui/' + p, null, h), P = (p, b = {}, h) => call('POST', '/ui/' + p, b, h)
// Login
ok((await G('status')).setup === true, 'setup'); ok((await G('status', { 'x-app-token': 'x' })).s === 403, 'token aplikasi')
ok((await P('setup', { username: 'admin', password: 'pendek' })).s === 400, 'sandi pendek')
let r = await P('setup', { username: 'admin', password: 'rahasia123', device: true }); ok(r.token, 'buat admin', r); S = r.token
ok((await P('setup', { username: 'b', password: 'rahasia123' })).s === 409, 'setup dua kali')
ok((await G('dashboard', { 'x-session': 'salah' })).s === 401, 'tanpa login')
ok((await call('GET', '/internal/unlock')).s === 401, 'unlock tanpa token'); ok((await call('POST', '/internal/unlock', {}, { 'x-internal': I })).token, 'unlock HP')
// Tautkan
const id = (await P('session', { name: 'Utama' })).id
ok((await P('session/code', { id, phone: '0811' + '1111111' })).code === 'ABCD1234', 'kode pairing'); link()
ok(await wait(() => wa.info(id).status === 'connected'), 'tersambung')
ok(!db.get(`SELECT v FROM auth_state WHERE k='creds'`).v.includes('noiseKey'), 'kredensial terenkripsi')
const id2 = (await P('session', { name: 'Kedua' })).id; await P('session/qr', { id: id2 }); r = await wait(async () => { const x = await G('session?id=' + id2); return x.qr && x }); ok(r?.qr.length > 20, 'QR'); link(); ok(await wait(() => wa.info(id2).status === 'connected'), 'nomor kedua')
await P('settings', { gap_min: 1, gap_max: 1 }); st.settings.gap_min = st.settings.gap_max = 0.02
// API
const key = (await P('key', { session_id: id, name: 'tes', can_read: true })).key, key2 = (await P('key', { session_id: id, name: 'kirim', can_read: false })).key
const api = (m, p, b, k = key) => call(m, '/api/v1/' + p, b, { 'x-api-key': k })
for (const v of ['0812-3456-789', '+62 812 3456 789', '6208123456789']) ok(st.normalizePhone(v) === '628123456789', 'normalisasi ' + v)
r = await api('POST', 'gateway/send', { to: '0812-3456-789', text: 'Halo' }); ok(r.s === 201 && r.status === 'sent' && r.chat_number === '628123456789' && r.session_id === id && r.direction === 'out' && r.error === '', 'API kirim', r)
r = await api('POST', 'gateway/send', { to: '08991234567', text: 'x' }); ok(r.status === 'failed' && /terdaftar/.test(r.error), 'nomor tak terdaftar', r)
ok((await api('POST', 'gateway/send', { to: '123456-1@g.us', text: 'grup' })).status === 'sent', 'kirim grup')
ok((await api('GET', 'gateway/messages', null, key2)).s === 403, 'key kirim saja'); ok((await api('GET', 'gateway/messages', null, 'wa_00000000_' + '0'.repeat(48))).s === 401, 'key salah')
r = await api('GET', 'gateway/messages?limit=2'); ok(r.list.length === 2 && r.list[0].id < r.list[1].id, 'urut'); const since = r.list[1].id; r = await api('GET', 'gateway/messages?since_id=' + since); ok(r.list.every(m => m.id > since), 'since_id'); ok((await api('GET', 'gateway/messages?limit=999')).s === 422, 'limit')
// Webhook
let hooks = [], hookFail = 1
const hs = http.createServer(async (q, w) => { let b = ''; for await (const c of q) b += c; if (hookFail-- > 0) { w.writeHead(500); return w.end() } hooks.push({ b, h: q.headers }); w.end('ok') }).listen(8790)
ok((await P('settings', { webhook_on: true, webhook_url: 'ftp://x' })).s === 400, 'webhook url'); await P('settings', { webhook_url: 'http://127.0.0.1:8790/a', webhook_on: true })
// Pesan masuk
let k = 0; const main = () => socks.filter(s => !s.ended)[0], sock1 = () => wa.info(id).sock
const inc = (jid, text, o = {}) => sock1().ev.emit('messages.upsert', { type: o.type || 'notify', messages: [{ key: { remoteJid: jid, id: o.id || 'IN' + ++k, fromMe: false, remoteJidAlt: o.alt, participant: o.part }, pushName: o.name ?? 'Budi', messageTimestamp: Math.floor((o.at || Date.now()) / 1000), message: o.message || { conversation: text } }] })
inc('777@lid', 'lewat peta'); inc('888@lid', 'lewat alt', { alt: '628888@s.whatsapp.net' }); inc('999@lid', 'tak dikenal'); inc('628210000000@s.whatsapp.net', 'dobel', { id: 'SAMA' }); inc('628210000000@s.whatsapp.net', 'dobel', { id: 'SAMA' })
inc('62822@s.whatsapp.net', '', { message: { imageMessage: { mimetype: 'image/jpeg' } } }); inc('123456-1@g.us', 'grup diabaikan', { part: '62823@s.whatsapp.net' }); inc('status@broadcast', 'status'); await sleep(300)
const inn = db.all(`SELECT chat,body,kind FROM messages WHERE direction='in'`); ok(inn.length === 5, 'jumlah masuk', inn); ok(inn[0].chat === '628777' && inn[1].chat === '628888' && inn[2].chat === '999@lid', 'LID', inn); ok(inn[4].kind === 'gambar' && inn[4].body === '', 'media')
ok(await wait(() => db.get('SELECT attempts FROM webhook_queue WHERE attempts=1')), 'webhook diulang'); db.run('UPDATE webhook_queue SET next_at=0'); await wait(() => hooks.length === 5); ok(hooks.length === 5, 'webhook', hooks.length)
ok(hooks[0].h['x-signature'] === 'sha256=' + crypto.createHmac('sha256', st.settings.webhook_secret).update(hooks[0].h['x-timestamp'] + '.' + hooks[0].b).digest('hex'), 'HMAC')
await P('settings', { save_groups: true }); inc('123456-1@g.us', 'grup disimpan', { part: '62823@s.whatsapp.net' }); await sleep(100); ok(db.get(`SELECT id FROM messages WHERE body='grup disimpan'`), 'simpan grup')
r = await G('chats?q=dobel'); ok(r.list.length === 1 && r.list[0].unread === 1 && r.list[0].name === 'Budi', 'cari chat', r.list); await G(`chat?session_id=${id}&chat=628210000000`); ok((await G('chats?f=unread')).list.every(c => c.chat !== '628210000000'), 'terbaca')
// Aturan
await P('rule', { name: 'Kedua', match_type: 'contains', keyword: 'STATUS', reply: 'kedua', delay_max: 10, priority: 20 }); await P('rule', { name: 'Pertama', match_type: 'starts_with', keyword: 'status', reply: 'Halo {{nama}}', delay_max: 10, priority: 10 })
ok((await P('rule', { name: 'x', match_type: 'contains', keyword: 'a', reply: 'b', delay_max: 5, priority: 1 })).s === 400, 'jeda minimal 10')
ok(wa.matchRule(id, 'Status server').name === 'Pertama' && wa.matchRule(id, 'cek status').name === 'Kedua' && !wa.matchRule(id, 'halo'), 'prioritas')
let t0 = Date.now(); inc('62831@s.whatsapp.net', 'status dong', { name: 'Ani' }); await sleep(100)
let o = db.get(`SELECT o.*,m.body FROM outbox o JOIN messages m ON m.id=o.message_id WHERE m.origin='auto'`); const total = o.send_at - t0 + o.typing_ms; ok(o.body === 'Halo Ani' && total >= 4900 && total <= 10100 && o.typing_ms >= 2000 && o.typing_ms <= 4000, 'jeda auto-reply', { total, o }); ok(o.status === 'queued', 'balasan tersimpan di database')
db.run('UPDATE outbox SET send_at=0,typing_ms=50 WHERE id=?', o.id); await wa.pump(id); ok(await wait(() => sentLog.find(x => x.t === 'Halo Ani')), 'auto terkirim'); ok(sentLog.some(x => x.p === 'composing'), 'mengetik')
for (let i = 0; i < 9; i++) inc('62831@s.whatsapp.net', 'status ' + i); await sleep(400); ok(db.get(`SELECT COUNT(*) c FROM messages WHERE chat='62831' AND origin='auto'`).c === 5, 'batas balas-membalas')
inc('62832@s.whatsapp.net', 'status lama', { at: Date.now() - 36e5 }); inc('62833@s.whatsapp.net', 'status riwayat', { type: 'append' }); await sleep(150); ok(!db.get(`SELECT id FROM messages WHERE chat IN('62832','62833') AND direction='out'`), 'pesan lama tidak dibalas')
db.run(`DELETE FROM outbox WHERE status='queued'`); db.run(`DELETE FROM messages WHERE status='queued'`)
// Status centang
const m1 = db.get(`SELECT * FROM messages WHERE body='Halo'`); sock1().ev.emit('messages.update', [{ key: { id: m1.wa_id }, update: { status: 4 } }]); ok(db.get('SELECT ack FROM messages WHERE id=?', m1.id).ack === 2, 'dibaca')
// Putus sambungan, lalu mati mendadak saat mengirim
sock1().ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 428 } } } }); ok(wa.info(id).status === 'connecting', 'putus')
r = await api('POST', 'gateway/send', { to: '62840000000', text: 'antre' }); ok(r.s === 201 && r.status === 'queued', 'antre saat putus', r); wa.networkBack(); ok(await wait(() => sentLog.find(x => x.t === 'antre')), 'terkirim setelah tersambung')
const ms = wa.enqueue(id, '62841000000', 'sekali saja', 'manual'); await wait(() => db.get('SELECT status FROM messages WHERE id=?', ms).status === 'sent'); const w1 = db.get('SELECT wa_id FROM messages WHERE id=?', ms).wa_id; db.run(`UPDATE outbox SET status='sending' WHERE message_id=?`, ms); db.run(`UPDATE outbox SET status='queued' WHERE status='sending'`); await wa.pump(id); await sleep(200)
ok(sentLog.filter(x => x.t === 'sekali saja').every(x => x.id === w1), 'kirim ulang memakai ID sama')
sendMode = 'fail'; const mf = wa.enqueue(id, '62842000000', 'gagal', 'manual'); for (let i = 0; i < 3; i++) { await wait(() => db.get('SELECT status,attempts FROM outbox WHERE message_id=?', mf).attempts > i || db.get('SELECT status FROM messages WHERE id=?', mf).status === 'failed'); db.run('UPDATE outbox SET send_at=0 WHERE message_id=?', mf); await sleep(60); await wa.pump(id) } ok(await wait(() => db.get('SELECT status FROM messages WHERE id=?', mf).status === 'failed'), 'gagal dicatat'); sendMode = 'ok'; ok((await P('retry', { id: mf })).id, 'kirim ulang')
// Broadcast
await P('contact', { name: 'Budi', phone: '0851 0000 001' }); ok((await P('contact', { name: 'x', phone: '+628510000001' })).s === 409, 'nomor ganda'); r = await P('contact/import', { text: 'Ani,08510000002,tim\nrusak,abc\nBudi,08510000001' }); ok(r.added === 1 && r.skipped === 2, 'impor', r)
const cs = (await G('contacts')).list; r = await P('broadcast', { name: 'B', session_id: id, body: 'Hai {{name}}!', delay: 5, contact_ids: cs.map(c => c.id), numbers: '08510000003, 08510000001' }); const bid = r.id
ok(await wait(() => sentLog.find(x => /^Hai/.test(x.t || ''))), 'broadcast mulai'); await P('broadcast/action', { id: bid, action: 'pause' }); let c0 = sentLog.filter(x => /^Hai/.test(x.t || '')).length; db.run('UPDATE broadcasts SET next_at=0'); await sleep(1500); ok(sentLog.filter(x => /^Hai/.test(x.t || '')).length === c0, 'jeda broadcast')
await P('broadcast/action', { id: bid, action: 'resume' }); ok(await wait(() => { db.run('UPDATE broadcasts SET next_at=0'); return db.get('SELECT status FROM broadcasts WHERE id=?', bid).status === 'done' }, 12000), 'broadcast selesai'); const hai = sentLog.filter(x => /^Hai/.test(x.t || '')); ok(hai.length === 3 && new Set(hai.map(x => x.j)).size === 3 && hai.some(x => x.t === 'Hai Budi!') && hai.some(x => x.t === 'Hai !'), 'tanpa kirim ganda', hai)
await P('settings', { broadcast_daily: 3 }); const b2 = (await P('broadcast', { name: 'B2', session_id: id, body: 'lagi', delay: 5, numbers: '08510000009' })).id; await sleep(1300); ok(/Batas harian/.test(db.get('SELECT note FROM broadcasts WHERE id=?', b2).note), 'batas harian'); await P('broadcast/action', { id: b2, action: 'cancel' }); ok(db.get('SELECT status FROM broadcast_targets WHERE broadcast_id=?', b2).status === 'cancelled', 'batal')
// Operator
const admin = S; await P('user', { username: 'ops', password: 'rahasia123', role: 'operator' }); S = (await P('login', { username: 'OPS', password: 'rahasia123' })).token
ok((await G('settings')).s === 403 && (await G('keys')).s === 403 && (await P('rule', {})).s === 403 && (await P('user', {})).s === 403 && (await P('logs/clear')).s === 403 && (await P('messages/clear')).s === 403, 'batas operator'); r = await P('broadcast', { name: 'Op', session_id: id, body: 'op', delay: 5, numbers: '08510000010' }); ok(r.status === 'pending_approval' && (await P('broadcast/action', { id: r.id, action: 'approve' })).s === 403, 'persetujuan'); S = admin; await P('broadcast/action', { id: r.id, action: 'reject' }); ok(db.get('SELECT status FROM broadcasts WHERE id=?', r.id).status === 'rejected', 'tolak')
for (let i = 0; i < 5; i++) await P('login', { username: 'ops', password: 'salah' }); ok((await P('login', { username: 'ops', password: 'rahasia123' })).s === 429, 'login terkunci')
// Jadwal
const now = new Date(), p2 = v => String(v).padStart(2, '0'); const mon = new Date(2026, 11, 21, 10, 0).getTime(); ok(new Date(wa.nextRun({ repeat: 'weekly', at_time: '09:00', days: '1000000' }, mon)).getDate() === 28, 'jadwal Senin depan'); ok(new Date(wa.nextRun({ repeat: 'weekly', at_time: '11:00', days: '1000000' }, mon)).getDate() === 21, 'jadwal Senin ini')
r = await P('schedule', { name: 'J', session_id: id, target: '08510000020', body: 'jadwal {tanggal}', repeat: 'weekly', at_time: '08:00', days: '1111111' }); ok(r.s === 200, 'buat jadwal', r); db.run('UPDATE schedules SET next_run=?', Date.now() - 1000); ok(await wait(() => sentLog.find(x => /^jadwal \d+ [A-Z][a-z]+ \d{4}$/.test(x.t || ''))), 'jadwal terkirim'); ok(db.get('SELECT next_run FROM schedules').next_run > Date.now(), 'jadwal berikutnya')
// AI
const calls = [], realFetch = globalThis.fetch; globalThis.fetch = async (u, q) => { if (!String(u).includes('googleapis')) return realFetch(u, q); calls.push({ u, b: q.body }); if (String(u).includes('3.5-flash')) return new Response(JSON.stringify({ error: { code: 429, message: 'limit', details: [{ quotaId: 'GenerateRequestsPerDayPerProject' }] } }), { status: 429 }); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'pikir', thought: true }, { text: 'Transfer [NOMINAL_2] ke [NOMOR_3] diterima' }] } }] })) }
await P('settings', { ai_key: 'KUNCI-RAHASIA', ai_on: true }); ok(!db.get(`SELECT v FROM settings WHERE k='ai_key'`).v.includes('KUNCI'), 'key AI terenkripsi'); ok(!JSON.stringify(await G('settings')).includes('KUNCI'), 'key AI tidak dikirim balik')
await P('rule', { name: 'AI', match_type: 'contains', keyword: 'transfer', action: 'ai', reply: '', delay_max: 10, priority: 1 }); inc('62861@s.whatsapp.net', 'Citra: transfer Rp 1.500.000 ke 0812-9999-8888', { name: 'Citra' })
const dr = await wait(() => db.get(`SELECT * FROM messages WHERE status='draft'`)); ok(dr?.body === 'Transfer Rp 1.500.000 ke 0812-9999-8888 diterima', 'draf AI', dr); ok(calls.length === 2 && !/1\.500|9999|Citra/.test(calls[1].b), 'rotasi dan samaran', calls); ok(ai.modelState()[0].why === 'Kuota harian habis', 'istirahat model')
const pm = ai.pacificMidnight(new Date('2026-12-23T15:00:00Z')); ok(new Date(pm).toISOString() === '2026-12-24T08:00:00.000Z', 'tengah malam Pasifik', new Date(pm).toISOString()); ok(new Date(ai.pacificMidnight(new Date('2026-07-10T06:59:00Z'))).toISOString() === '2026-07-10T07:00:00.000Z', 'Pasifik musim panas')
r = await api('GET', 'gateway/messages?limit=200'); ok(!r.list.some(m => /diterima/.test(m.body)), 'draf tidak keluar di API'); await P('draft', { id: dr.id, ok: true, text: 'Sudah diterima' }); ok(await wait(() => sentLog.find(x => x.t === 'Sudah diterima')), 'draf disetujui')
// Cadangan, ekspor
st.settings.gap_min = st.settings.gap_max = 1; const bk = (await P('backup', { password: 'cadangan1' })).text; ok(!/Budi|KUNCI/.test(bk), 'cadangan terenkripsi'); await P('contact/delete', { id: cs[0].id }); ok((await P('restore', { password: 'salahsekali', text: bk })).s === 400, 'sandi cadangan'); r = await P('restore', { password: 'cadangan1', text: bk }); ok(r.s === 200 && db.get('SELECT COUNT(*) c FROM contacts').c === 2, 'pulihkan', r)
db.run(`INSERT INTO logs(kind,level,title,detail,at) VALUES('x','info','=1+1','a"b',1)`); ok((await G('export/logs')).text.includes(`"'=1+1","a""b"`), 'CSV')
r = await G('dashboard'); ok(r.sent > 5 && r.days.length === 7 && r.days[6].out === r.sent && r.sessions[0].total_out > 0, 'dashboard', r)
// Keamanan
{ const n = 'ab'.repeat(32), h = await realFetch(`http://127.0.0.1:8710/hello?n=${n}`); ok(await h.text() === crypto.createHmac('sha256', I).update('hello:' + n).digest('hex'), 'bukti identitas server'); ok((await realFetch('http://127.0.0.1:8710/hello?n=x')).status === 400, 'nonce salah') }
ok((await P('settings', { webhook_url: 'http://contoh.com/a' })).s === 400 && (await P('settings', { webhook_url: 'http://127.0.0.1.jahat.com/' })).s === 400 && (await P('settings', { webhook_url: 'http://192.168.1.5:5678/x' })).s === 200, 'webhook internet wajib https')
{ const lama = { ...st.settings }; st.saveSettings({ ai_base: 'https://jahat.example/v1', webhook_url: 'https://jahat.example/', ai_provider: 'openai' }); const jahat = (await P('backup', { password: 'cadangan1' })).text
  st.saveSettings({ ai_base: lama.ai_base, ai_provider: lama.ai_provider, webhook_url: 'http://127.0.0.1:8790/a', ai_key: 'KUNCI-ASLI', ai_on: true, webhook_on: true }); r = await P('restore', { password: 'cadangan1', text: jahat }); ok(r.ai_off && r.webhook_off && !st.settings.ai_key && !st.settings.ai_on && !st.settings.webhook_on, 'cadangan jahat tidak mencuri API key atau chat', r); st.saveSettings(lama) }
ok(wa.strangeLink('klik https://promo-bank.xyz/a', 'toko kami tokoku.com') === 'promo-bank.xyz' && wa.strangeLink('cek bit.ly/abc', '') === 'bit.ly' && !wa.strangeLink('Lihat www.tokoku.com ya. Harga Rp 1.500.000', 'situs tokoku.com'), 'tautan asing dari AI')
inc('62853777000@s.whatsapp.net', '', { message: { documentMessage: { fileName: 'Undangan.APK', caption: 'buka ya' } } }); ok(await wait(() => db.get(`SELECT id FROM messages WHERE kind='aplikasi'`)), 'APK dari chat ditandai')
// LAN
await P('settings', { lan: true }); await sleep(100); r = await realFetch('http://127.0.0.1:8711/api/v1/health'); ok(r.status === 200 && !('sessions' in await r.json()), 'LAN'); ok((await realFetch('http://127.0.0.1:8711/')).status === 404 && (await realFetch('http://127.0.0.1:8711/ui/status', { headers: { 'x-app-token': T } })).status === 404, 'LAN tanpa tampilan'); await P('settings', { lan: false })
ok(await new Promise(z => http.get({ port: 8710, path: '/ui/status', headers: { host: 'jahat.com', 'x-app-token': T } }, q => z(q.statusCode === 403))), 'host asing')
// Baterai
const bat = (l, c = 0) => call('POST', `/internal/battery?level=${l}&charging=${c}`, null, { 'x-internal': I }), stt = () => wa.info(id).status
await bat(3); ok(stt() === 'connected', 'baterai: bawaan mati'); ok((await P('settings', { bat_on: true, bat_stop: 30, bat_resume: 30 })).s === 400, 'batas lanjut harus lebih besar'); await bat(50)
await P('settings', { bat_on: true, bat_stop: 20, bat_resume: 35 }); await bat(21); ok(stt() === 'connected', 'di atas batas'); r = await bat(20); ok(stt() === 'paused' && /20%/.test(r.paused), 'dijeda', r)
r = await api('POST', 'gateway/send', { to: '08510000077', text: 'saat jeda' }); ok(r.status === 'queued', 'antre saat jeda'); wa.networkBack(); ok(stt() === 'paused' && (await P('session/reconnect', { id })).s === 409, 'tetap jeda'); await bat(34); ok(stt() === 'paused', 'belum sampai batas lanjut'); await bat(35); ok(await wait(() => stt() === 'connected') && await wait(() => sentLog.find(x => x.t === 'saat jeda')), 'lanjut dan antrean terkirim')
await bat(10); await bat(10, 1); ok(await wait(() => stt() === 'connected'), 'lanjut saat dicas'); await bat(10); await P('settings', { bat_on: false }); ok(await wait(() => stt() === 'connected'), 'dimatikan langsung lanjut'); await P('settings', { bat_charge_only: true }); ok(stt() === 'paused', 'hanya saat dicas'); await P('settings', { bat_charge_only: false }); await wait(() => stt() === 'connected')
// Gambar
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('ISI-GAMBAR-RAHASIA'.repeat(50))]), up = async () => (await P('media', { data: JPG.toString('base64'), w: 800, h: 600, thumb: 'QUJD' })).id
ok((await P('media', { data: Buffer.from('bukan gambar').toString('base64') })).s === 400, 'tolak bukan JPEG'); const g1 = await up(); ok(Buffer.from((await G('media?id=' + g1)).data, 'base64').equals(JPG), 'gambar utuh')
ok(!fs.readFileSync(D + '/media/' + g1 + '.bin').includes('RAHASIA'), 'gambar terenkripsi'); ok((await P('send', { session_id: id, to: '08510000061', text: 'x', media_id: 'tidakada' })).s === 400, 'ID gambar salah')
const pics = []; const so = wa.info(id).sock, os = so.sendMessage; so.sendMessage = async (j, c, o) => { if (c.image) { pics.push({ j, c }); return { message: { imageMessage: { caption: c.caption } } } } return os(j, c, o) }
await P('send', { session_id: id, to: '08510000061', text: '', media_id: g1 }); let pc = await wait(() => pics[0]); ok(pc.c.image.equals(JPG) && !('caption' in pc.c) && pc.c.width === 800 && pc.c.jpegThumbnail === 'QUJD', 'kirim gambar tanpa teks', pc?.c)
await P('rule', { name: 'Katalog', match_type: 'equals', keyword: 'katalog', reply: 'Ini {nama}', media_id: await up(), delay_max: 10, priority: 1 }); inc('62851777@s.whatsapp.net', 'katalog', { name: 'Dodi' }); await sleep(150); db.run(`UPDATE outbox SET send_at=0,typing_ms=0 WHERE status='queued'`); ok(await wait(() => pics.find(p => p.c.caption === 'Ini Dodi')), 'bot membalas gambar')
await P('settings', { broadcast_daily: 200 }); r = await P('broadcast', { name: 'G', session_id: id, body: 'Promo', delay: 5, numbers: '08510000062', media_id: await up() }); ok(await wait(() => pics.find(p => p.c.caption === 'Promo')), 'broadcast gambar', r)
r = await P('schedule', { name: 'JG', session_id: id, target: '08510000063', body: '', media_id: await up(), repeat: 'weekly', at_time: '08:00', days: '1111111' }); db.run(`UPDATE schedules SET next_run=? WHERE name='JG'`, Date.now() - 1000); ok(await wait(() => pics.find(p => p.j.includes('62851' + '0000063'))), 'jadwal gambar', r)
wa.engine.download = async () => JPG; inc('62852777000@s.whatsapp.net', '', { message: { imageMessage: { caption: 'bukti', width: 10, height: 20, fileLength: 900 } } }); const mi = await wait(() => db.get(`SELECT media_id FROM messages WHERE body='bukti' AND media_id IS NOT NULL`)); ok(mi, 'gambar masuk tersimpan')
{ const p = await B.prepareWAMessageMedia({ image: JPG, mimetype: 'image/jpeg', jpegThumbnail: 'QUJD', width: 800, height: 600, caption: 'c' }, { upload: async f => { ok((await fs.promises.stat(f)).size >= JPG.length, 'berkas unggahan'); return { mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/x' } } }); ok(p.imageMessage.mediaKey?.length === 32 && p.imageMessage.width === 800, 'Baileys asli menyiapkan gambar', p) }
so.sendMessage = os
// Bersihkan log dan riwayat
db.run(`INSERT INTO messages(session_id,direction,chat,body,status,wa_id,created_at) VALUES(?,'out','62899','masih antre','queued','ANTRE',?)`, id, Date.now())
r = await P('logs/clear'); let lg = (await G('logs')).list; ok(r.deleted > 5 && lg.length === 1 && /admin/.test(lg[0].detail), 'bersihkan log', lg); ok(db.get('SELECT COUNT(*) c FROM messages').c > 20, 'pesan tetap ada')
r = await P('messages/clear'); ok(r.deleted > 10 && db.all(`SELECT status,origin FROM messages`).every(m => m.status === 'queued' || m.origin === 'broadcast'), 'hapus riwayat', r); ok(!db.get('SELECT id FROM media WHERE id=?', g1) && !fs.existsSync(D + '/media/' + g1 + '.bin') && fs.readdirSync(D + '/media').length === 3, 'gambar tak terpakai ikut terhapus', fs.readdirSync(D + '/media').length); ok(!fs.readFileSync(D + '/gateway.db').includes('lewat peta'), 'isi pesan benar-benar hilang dari file'); db.run(`DELETE FROM messages WHERE wa_id='ANTRE'`)
r = await api('POST', 'gateway/send', { to: '08510000088', text: 'sesudah bersih' }); ok(r.status === 'sent' && r.id > since, 'ID tidak terulang')
// Hapus nomor dan logout
const before = db.get('SELECT COUNT(*) c FROM messages WHERE session_id=?', id).c; r = await P('session/delete', { id }); ok(r.s === 200 && db.get('SELECT COUNT(*) c FROM messages WHERE session_id=?', id).c === before && !db.get('SELECT id FROM api_keys WHERE session_id=?', id), 'hapus nomor', r)
wa.info(id2).sock.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } }); ok(wa.info(id2).status === 'logged_out' && !db.get('SELECT k FROM auth_state LIMIT 1'), 'logout dari WhatsApp')
console.log(`${n - bad} dari ${n} uji lolos`); console.log(db.all(`SELECT title,detail FROM logs WHERE title LIKE 'Kesalahan%' OR title LIKE '%gagal diproses'`)); process.exit(bad ? 1 : 0)
