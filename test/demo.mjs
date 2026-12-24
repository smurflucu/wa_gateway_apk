// Server contoh dengan WhatsApp tiruan, untuk memeriksa tampilan
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
const D = '/tmp/gwdemo'; fs.rmSync(D, { recursive: true, force: true }); process.env.WA_DATA = D; process.env.PORT = '8720'
const app = process.argv[2] || new URL('../app', import.meta.url).pathname
await import(app + '/src/compat.js')
const { start } = await import(app + '/src/app.js'), wa = await import(app + '/src/wa.js'), { db } = await import(app + '/src/store.js')
wa.engine.make = ({ auth }) => { const ev = new EventEmitter(), s = { ev, user: { id: '6281200000001:5@s.whatsapp.net' }, end() {}, async logout() {}, async requestPairingCode() { setTimeout(() => { auth.creds.account = { a: 1 }; ev.emit('creds.update'); ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 515 } } } }) }, 5000); return 'ABCD1234' }, async onWhatsApp(j) { return /0009@/.test(j) ? [] : [{ exists: true, jid: j }] }, async sendPresenceUpdate() {}, async sendMessage(j, c) { return { message: { conversation: c.text } } }, async groupFetchAllParticipating() { return { a: { id: '120363-1@g.us', subject: 'Grup Operasional', participants: [1, 2, 3] } } } }; setImmediate(() => ev.emit('connection.update', auth.creds.account ? { connection: 'open' } : { qr: '2@contoh-qr-' + 'x'.repeat(150) })); return s }
await start()
process.on('SIGUSR2', () => {
  const now = Date.now(), sid = db.get('SELECT id FROM sessions').id
  for (let d = 6; d > 0; d--) for (let i = 0; i < [22, 48, 52, 11, 18, 41, 30][d]; i++) { db.insert('messages', { session_id: sid, direction: i % 3 ? 'out' : 'in', chat: '62812000001' + (i % 5) + '0', body: 'Contoh pesan', status: i % 3 ? 'sent' : 'received', wa_id: `d${d}i${i}`, created_at: now - d * 864e5, origin: 'api' }) }
  const s = wa.info(sid).sock; let k = 0; const inc = (n, name, t, m) => s.ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: n + '@s.whatsapp.net', id: 'Z' + ++k }, pushName: name, messageTimestamp: Math.floor(now / 1000) - 60 + k, message: m || { conversation: t } }] })
  inc('6281200000101', 'Contoh A', 'Malam, rekap hari ini sudah masuk?'); inc('6281200000102', 'Contoh B', 'Jadwalnya dipindah ke Jumat ya'); inc('6281200000103', 'Contoh C', '', { imageMessage: { caption: 'Bukti transfer' } })
  setTimeout(() => { wa.enqueue(sid, '6281200000101', 'Sudah, totalnya cocok.', 'manual'); wa.enqueue(sid, '6281200000009', 'Tes', 'api'); wa.enqueue(sid, '6281200000102', 'Baik, saya catat jadwal barunya.', 'ai', { draft: true }) }, 300)
})
