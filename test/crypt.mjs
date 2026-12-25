// Uji database terenkripsi: konversi dari versi lama, isi file, proses mati mendadak, kunci berganti
import fs from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
const app = new URL('../app', import.meta.url).pathname, D = '/tmp/gwcrypt', F = D + '/gateway.db', arg = process.argv[2]
const { makeCrypt } = await import(app + '/src/cryptdb.js'), K = Buffer.alloc(32, 7)
if (arg === 'tulis') { // anak proses: menulis terus sampai dimatikan
  const { db } = makeCrypt(K)(F); let i = db.get('SELECT COALESCE(MAX(a),0) m FROM t').m
  for (;;) { i++; db.exec('BEGIN'); for (let k = 0; k < 40; k++) db.run('INSERT INTO t VALUES(?,?)', [i, 'RAHASIA' + 'x'.repeat(500)]); if (i > 60) db.run('DELETE FROM t WHERE a=?', [i - 50]); db.exec('COMMIT'); if (i % 5 === 0) process.stdout.write('.') }
}
let n = 0, bad = 0; const ok = (c, m, x) => { n++; if (!c) { bad++; console.log('GAGAL', m, x ?? '') } }
const { Database } = createRequire(app + '/x.js')('node-sqlite3-wasm'), all = () => fs.readdirSync(D).filter(f => fs.statSync(D + '/' + f).isFile()).map(f => fs.readFileSync(D + '/' + f)), has = s => all().some(b => b.includes(s))
fs.rmSync(D, { recursive: true, force: true }); fs.mkdirSync(D)
const p = new Database(F); p.exec('CREATE TABLE t(a INTEGER,b TEXT);CREATE INDEX i ON t(a)'); p.exec('BEGIN'); for (let i = 0; i < 5000; i++) p.run('INSERT INTO t VALUES(?,?)', [1, 'RAHASIA' + i]); p.exec('COMMIT'); p.close(); ok(has('RAHASIA'), 'data awal polos')
let o = makeCrypt(K)(F); ok(o.note === 'converted' && o.db.get('SELECT COUNT(*) c FROM t').c === 5000, 'dikonversi', o); ok(!has('RAHASIA') && !has('SQLite format'), 'tidak ada teks polos')
o.db.exec('BEGIN'); for (let i = 0; i < 3000; i++) o.db.run('UPDATE t SET b=? WHERE rowid=?', ['RAHASIA-baru' + i, i + 1]); ok(!has('RAHASIA'), 'jurnal juga terenkripsi'); o.db.exec('ROLLBACK'); ok(o.db.get('SELECT b FROM t WHERE rowid=9').b === 'RAHASIA8', 'rollback'); o.db.exec('DELETE FROM t'); o.db.exec('VACUUM'); o.db.close()
o = makeCrypt(K)(F); ok(o.note === '' && o.db.get('SELECT COUNT(*) c FROM t').c === 0, 'dibuka lagi'); o.db.close()
let hot = 0
for (let r = 0; r < 25; r++) {
  const c = spawn(process.execPath, [...process.execArgv, process.argv[1], 'tulis'], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise(s => c.stdout.once('data', s)); await new Promise(s => setTimeout(s, crypto.randomInt(5, 120))); c.kill('SIGKILL'); await new Promise(s => c.once('exit', s))
  fs.rmSync(F + '.lock', { recursive: true, force: true }); if (fs.existsSync(F + '-journal')) hot++
  const x = makeCrypt(K)(F); ok(x.db.get('PRAGMA integrity_check').integrity_check === 'ok' && x.db.all('SELECT a,COUNT(*) c FROM t GROUP BY a').every(v => v.c === 40), 'utuh sesudah dimatikan paksa ' + r); x.db.close()
}
ok(hot > 0, 'ada jurnal yang dipulihkan', hot); ok(!has('RAHASIA'), 'tetap terenkripsi')
o = makeCrypt(Buffer.alloc(32, 8))(F); ok(o.note === 'unreadable' && fs.readdirSync(D).some(f => f.includes('tak-terbaca')), 'kunci lain: file lama disimpan'); o.db.close()
console.log(`${n - bad} dari ${n} uji enkripsi lolos, ${hot} jurnal dipulihkan`); process.exit(bad ? 1 : 0)
