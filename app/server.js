import fs from 'node:fs'
// Di Android, pesan error bawaan Node masuk ke log sistem, bukan ke log aplikasi. Tulis sendiri supaya terlihat.
const report = (what, e) => { try { fs.writeSync(2, `${what}: ${e?.stack || e}\n`) } catch { /* log tidak bisa ditulis */ } }
process.on('uncaughtException', e => { report('Kesalahan fatal', e); process.exit(1) })
process.on('exit', code => report('Server berhenti', 'kode ' + code))
try {
  await import('./src/compat.js')
  const { start } = await import('./src/app.js')
  await start()
} catch (e) {
  report('Server gagal menyala', e)
  process.exit(1)
}
