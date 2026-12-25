// Database terenkripsi: node-sqlite3-wasm membaca dan menulis file lewat modul fs tiruan ini.
// File utama memakai AES-256-XTS per blok 4 KB (cara enkripsi disk), jurnal memakai AES-256-CTR dengan nonce acak per file.
// XTS menjaga kerahasiaan, bukan keaslian: perubahan pada file terbaca sebagai database rusak.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'

const req = createRequire(import.meta.url), S = 4096, N = 16, MAGIC = Buffer.from('SQLite format 3\0', 'latin1')

export function makeCrypt(master) {
  const derive = (info, len) => Buffer.from(crypto.hkdfSync('sha256', master, Buffer.alloc(0), info, len))
  const xk = derive('gateway-wa database v1', 64), jk = derive('gateway-wa jurnal v1', 32)
  const tweak = i => { const b = Buffer.alloc(16); b.writeBigUInt64LE(BigInt(i)); return b }
  const xts = (make, buf, first) => {
    const out = Buffer.allocUnsafe(buf.length)
    for (let o = 0; o < buf.length; o += S) { const c = make('aes-256-xts', xk, tweak(first + o / S)); c.update(buf.subarray(o, o + S)).copy(out, o); c.final() }
    return out
  }
  const enc = (buf, first) => xts(crypto.createCipheriv, buf, first), dec = (buf, first) => xts(crypto.createDecipheriv, buf, first)
  const ctr = (buf, nonce, pos) => {
    const iv = Buffer.from(nonce); let n = Math.floor(pos / 16)
    for (let i = 15; i >= 0 && n > 0; i--) { const v = iv[i] + (n % 256); iv[i] = v & 255; n = Math.floor(n / 256) + (v >> 8) }
    const c = crypto.createCipheriv('aes-256-ctr', jk, iv), skip = pos % 16
    if (skip) c.update(Buffer.alloc(skip))
    return c.update(buf)
  }
  const readAll = (fd, buf, at) => { let n = 0; while (n < buf.length) { const r = fs.readSync(fd, buf, n, buf.length - n, at + n); if (!r) break; n += r } return n }
  const writeAll = (fd, buf, at) => { let n = 0; while (n < buf.length) n += fs.writeSync(fd, buf, n, buf.length - n, at + n) }
  const files = new Map() // fd -> { journal, nonce }
  const vfs = { ...fs,
    openSync(p, flags, mode) {
      const fd = fs.openSync(p, flags, mode), journal = /-(journal|wal|shm)$/.test(p)
      if (/\.wasm$/.test(p) || fs.fstatSync(fd).isDirectory()) return fd
      const f = { journal, nonce: null }
      if (journal) {
        const b = Buffer.alloc(N)
        if (readAll(fd, b, 0) === N) f.nonce = b
        else if (typeof flags === 'number' && flags & fs.constants.O_RDWR) { crypto.randomFillSync(b); fs.ftruncateSync(fd, 0); writeAll(fd, b, 0); f.nonce = b }
      }
      files.set(fd, f)
      return fd
    },
    closeSync(fd) { files.delete(fd); fs.closeSync(fd) },
    fstatSync(fd) { const st = fs.fstatSync(fd); return files.get(fd)?.journal ? { size: Math.max(0, st.size - N) } : st },
    ftruncateSync(fd, size) { fs.ftruncateSync(fd, Number(size) + (files.get(fd)?.journal ? N : 0)) },
    readSync(fd, buf, off, len, pos) {
      const f = files.get(fd)
      if (!f) return fs.readSync(fd, buf, off, len, pos)
      pos = Number(pos)
      if (f.journal) {
        if (!f.nonce) return 0
        const b = Buffer.alloc(len), n = readAll(fd, b, pos + N)
        ctr(b.subarray(0, n), f.nonce, pos).copy(buf, off)
        return n
      }
      const a = Math.floor(pos / S), b = Buffer.alloc(Math.ceil((pos + len) / S) * S - a * S), n = readAll(fd, b, a * S), full = n - (n % S)
      const got = Math.max(0, Math.min(len, full - (pos - a * S)))
      if (got) dec(b.subarray(0, full), a).copy(buf, off, pos - a * S, pos - a * S + got)
      return got
    },
    writeSync(fd, buf, off, len, pos) {
      const f = files.get(fd)
      if (!f) return fs.writeSync(fd, buf, off, len, pos)
      pos = Number(pos)
      const src = buf.subarray(off, off + len)
      if (f.journal) { writeAll(fd, ctr(src, f.nonce, pos), pos + N); return len }
      const a = Math.floor(pos / S), start = pos - a * S, size = Math.ceil((pos + len) / S) * S - a * S
      let b = Buffer.from(src)
      if (start || size !== len) { // tulisan tidak pas satu blok: gabungkan dengan isi lama
        b = Buffer.alloc(size); const old = Buffer.alloc(size), n = readAll(fd, old, a * S), full = n - (n % S)
        if (full) dec(old.subarray(0, full), a).copy(b)
        b.set(src, start)
      }
      writeAll(fd, enc(b, a), a * S)
      return len
    }
  }
  const load = f => { // salinan pustaka yang memakai fs di atas; fs milik aplikasi lain tidak tersentuh
    const file = req.resolve('node-sqlite3-wasm'), m = { exports: {} }
    new Function('module', 'exports', 'require', '__dirname', '__filename', fs.readFileSync(file, 'utf8'))(m, m.exports, id => (id === 'node:fs' || id === 'fs' ? f : req(id)), path.dirname(file), file)
    return m.exports.Database
  }
  const Secure = load(vfs)
  const head = file => { const b = Buffer.alloc(S); let fd; try { fd = fs.openSync(file, 'r'); return readAll(fd, b, 0) === S ? b : null } catch { return null } finally { if (fd !== undefined) fs.closeSync(fd) } }

  /** Membuka database. Database lama yang belum terenkripsi diubah dulu, sekali saja. */
  function openDb(file) {
    const tmp = file + '.enkripsi'
    fs.rmSync(tmp, { force: true }); fs.rmSync(tmp + '-journal', { force: true }); fs.rmSync(tmp + '.lock', { recursive: true, force: true })
    const h = head(file)
    if (h && h.subarray(0, 16).equals(MAGIC)) {
      const Plain = load(fs)
      try { convert(Plain, file, tmp); return { db: new Secure(file), note: 'converted' } } catch (e) {
        fs.rmSync(tmp, { force: true })
        if (!head(file)?.subarray(0, 16).equals(MAGIC)) throw e
        return { db: new Plain(file), note: 'failed', error: e }
      }
    }
    if (h && !dec(h, 0).subarray(0, 16).equals(MAGIC)) { // kunci di HP sudah berganti: simpan file lama, mulai baru
      const aside = `${file}.tak-terbaca-${Date.now()}`
      fs.renameSync(file, aside); fs.rmSync(file + '-journal', { force: true })
      return { db: new Secure(file), note: 'unreadable' }
    }
    return { db: new Secure(file), note: '' }
  }
  function convert(Plain, file, tmp) {
    const p = new Plain(file) // menyelesaikan jurnal yang tertinggal
    let rows
    try { p.exec('PRAGMA locking_mode=NORMAL'); rows = p.all('SELECT name FROM sqlite_master').length; if (p.get('PRAGMA page_size').page_size % S) throw new Error('Ukuran halaman database tidak didukung') } finally { p.close() }
    const old = fs.openSync(file, 'r+'), out = fs.openSync(tmp, 'w', 0o600)
    try {
      const size = fs.fstatSync(old).size, b = Buffer.alloc(S * 64)
      try { for (let at = 0; at < size; at += b.length) { const n = readAll(old, b, at); writeAll(out, enc(b.subarray(0, n), at / S), at) } fs.fsyncSync(out) } finally { fs.closeSync(out) }
      const t = new Secure(tmp) // periksa hasilnya sebelum menimpa yang lama
      try { if (t.get('PRAGMA integrity_check').integrity_check !== 'ok' || t.all('SELECT name FROM sqlite_master').length !== rows) throw new Error('Hasil enkripsi tidak cocok') } finally { t.close() }
      fs.renameSync(tmp, file)
      try { b.fill(0); for (let at = 0; at < size; at += b.length) writeAll(old, b.subarray(0, Math.min(b.length, size - at)), at); fs.fsyncSync(old) } catch { /* file lama sudah terhapus, menimpa isinya hanya tambahan */ }
    } finally { fs.closeSync(old) }
  }
  return openDb
}
