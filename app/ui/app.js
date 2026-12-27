'use strict'
const HP = window.HP, $ = s => document.querySelector(s)
let appToken = (location.hash.match(/t=([0-9a-f]+)/) || [])[1] || ''
history.replaceState(null, '', '/')
let me = null, sess = '', stack = [], view = null, lastTouch = Date.now(), timer = null
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { lastTouch = Date.now() }, true)

// ---------- Dasar ----------
function el(tag, props, ...kids) {
  const n = document.createElement(tag)
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v)
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') n[k] = v
    else n.setAttribute(k === 'cls' ? 'class' : k, v === true ? '' : v)
  }
  n.append(...kids.flat(9).filter(x => x != null && x !== false).map(x => (x.nodeType ? x : String(x))))
  if (tag === 'select' && props?.value != null) n.value = props.value
  return n
}
const P = { img: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.500 9h.01', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', chat: 'M4 5h16v11H10l-5 4v-4H4z', auto: 'M13 3L5 14h6l-1 7 8-11h-6z', log: 'M5 6h14M5 12h14M5 18h9', set: 'M4 8h9M19 8h1M4 16h1M11 16h9M16 5v6M8 13v6', back: 'M15 5l-7 7 7 7', next: 'M9 6l6 6-6 6', lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3', finger: 'M7 18c1-2 1-4 1-6a4 4 0 018 0c0 3 0 5-1 8M12 12c0 4-.5 6-1.5 8M5 14v-2a7 7 0 0114 0c0 2 0 4-.4 6', up: 'M12 19V5M6 11l6-6 6 6', x: 'M6 6l12 12M18 6L6 18', spark: 'M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.200-1.800z' }
function icon(n, size = 22) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v)
  p.setAttribute('d', P[n]); s.append(p); return s
}
async function api(method, path, body) {
  let r
  try {
    r = await fetch('/ui/' + path, { method, headers: { 'x-app-token': appToken, 'x-session': sess, 'x-active': Date.now() - lastTouch < 60000 ? '1' : '0', 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  } catch { throw new Error('Server belum menyala. Tunggu sebentar.') }
  const j = await r.json().catch(() => ({}))
  if (r.status === 401 && me) { lock(); throw Object.assign(new Error('Aplikasi terkunci'), { quiet: true }) }
  if (!r.ok) throw new Error(j.detail || 'Terjadi kesalahan')
  return j
}
const get = (p, q) => api('GET', p + (q ? '?' + new URLSearchParams(Object.entries(q).filter(e => e[1] != null && e[1] !== '')) : '')), post = (p, b = {}) => api('POST', p, b)
let tt
function toast(t) { const n = $('#toast'); n.textContent = t; n.hidden = false; clearTimeout(tt); tt = setTimeout(() => { n.hidden = true }, 3000) }
const oops = e => { if (!e.quiet) toast(e.message) }
/** Tombol yang mengunci diri selama proses berjalan. */
function btn(text, fn, cls = '') {
  const b = el('button', { type: 'button', cls: 'btn ' + cls, onclick: async () => { b.disabled = true; try { await fn(b) } catch (e) { oops(e) } finally { b.disabled = false } } }, text)
  return b
}
function ask(title, text, yes = 'Ya', danger = true) {
  return new Promise(done => {
    let v = false
    const d = el('dialog', { 'aria-label': title, onclose: () => { d.remove(); done(v) } }, el('h2', {}, title), el('p', { cls: 'mut' }, text), el('div', { cls: 'btns' }, el('button', { cls: 'btn sub', onclick: () => d.close() }, 'Batal'), el('button', { cls: 'btn', style: danger ? 'background:var(--err);color:var(--bg)' : null, onclick: () => { v = true; d.close() } }, yes)))
    document.body.append(d); d.showModal()
  })
}
const copy = t => { if (HP) HP.copy(t); else navigator.clipboard?.writeText(t); toast('Tersalin') }
const field = (label, input, note) => el('label', { cls: 'f' }, el('span', {}, label), input, note && el('div', { cls: 'xs mut', style: 'margin-top:5px' }, note))
const inp = (value = '', o = {}) => el('input', { value: value ?? '', autocomplete: 'off', ...o })
const pick = (value, list, o = {}) => el('select', { ...o }, list.map(([v, t]) => el('option', { value: v, selected: String(v) === String(value ?? '') }, t)))
function toggle(on, label, fn) { const c = el('input', { type: 'checkbox', role: 'switch', 'aria-label': label, checked: Boolean(on), onchange: async () => { if (!fn) return; try { await fn(c.checked) } catch (e) { c.checked = !c.checked; oops(e) } } }); const w = el('span', { cls: 'sw' }, c, el('i')); w.input = c; return w }
const swRow = (title, note, sw) => el('div', { cls: 'line' }, el('div', { cls: 'g' }, el('div', { style: 'font-weight:500' }, title), note && el('div', { cls: 'xs mut' }, note)), sw)
const empty = (t, d, ...k) => el('div', { cls: 'empty' }, el('h2', {}, t), el('p', { cls: 'mut', style: 'margin-bottom:16px' }, d), k)
const chips = (list, cur, fn) => { const w = el('div', { cls: 'chips' }, list.map(([v, t]) => el('button', { type: 'button', 'aria-pressed': String(v === cur), onclick: e => { for (const b of w.children) b.setAttribute('aria-pressed', 'false'); e.currentTarget.setAttribute('aria-pressed', 'true'); fn(v) } }, t))); return w }
const two = n => String(n).padStart(2, '0')
function when(t) { const d = new Date(t), n = new Date(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), diff = Math.round((day(n) - day(d)) / 864e5); return diff === 0 ? `${two(d.getHours())}.${two(d.getMinutes())}` : diff === 1 ? 'Kemarin' : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) }
const full = t => new Date(t).toLocaleString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const ST = { paused: ['Dijeda', 'wait'], connecting: ['Menyambung', 'wait'], qr: ['Menunggu ditautkan', 'wait'], connected: ['Terhubung', 'ok'], disconnected: ['Terputus', 'err'], logged_out: ['Belum ditautkan', 'err'] }
const admin = () => me?.role === 'admin'
const phoneFmt = p => p ? '+' + p : ''
let sessCache = []
const loadSessions = async () => (sessCache = await get('sessions'))
const sessPick = v => pick(v, sessCache.map(s => [s.id, s.name + (s.phone ? ` (${phoneFmt(s.phone)})` : '')]))
const needSession = () => empty('Belum ada nomor', admin() ? 'Tautkan nomor WhatsApp dulu.' : 'Minta admin menautkan nomor WhatsApp.', admin() && btn('Tautkan nomor', () => go(numbers)))

// ---------- Navigasi ----------
const NAV = [['home', 'Beranda', () => home], ['chat', 'Chat', () => chatList], ['auto', 'Otomatis', () => auto], ['log', 'Log', () => logs], ['set', 'Atur', () => setup]]
async function show() {
  clearInterval(timer)
  const [fn, arg] = stack.at(-1), mine = {}
  view = mine
  const main = el('main'), title = el('h1'), right = el('span'), foot = el('div', { hidden: true }), top = el('div')
  const root = stack.length === 1
  const cur = root && NAV.findIndex(n => n[2]() === fn)
  $('#app').replaceChildren(
    el('header', {}, !root && el('button', { cls: 'ico', style: 'margin-left:-12px', 'aria-label': 'Kembali', onclick: back }, icon('back')), title, right), top, main, foot,
    ...(root ? [el('nav', { 'aria-label': 'Menu utama' }, NAV.map((n, i) => el('button', { type: 'button', 'aria-current': i === cur ? 'page' : null, onclick: () => { stack = [[n[2]()]]; show() } }, icon(n[0]), n[1])))] : []))
  const ctx = { main, top, foot, right, arg, title: t => { title.textContent = t }, alive: () => view === mine, set: (...k) => { if (view === mine) main.replaceChildren(...k.flat(9).filter(Boolean)) } }
  try {
    const refresh = await fn(ctx, arg)
    if (typeof refresh === 'function' && view === mine) timer = setInterval(() => { if (!document.hidden) refresh().catch(() => {}) }, 3000)
  } catch (e) { if (!e.quiet && view === mine) ctx.set(empty('Tidak bisa dimuat', e.message, btn('Coba lagi', show))) }
}
const go = (fn, arg) => { stack.push([fn, arg]); return show() }
const back = () => { if (stack.length > 1) { stack.pop(); show(); return true } return false }
const reset = fn => { stack = [[fn]]; return show() }
window.appBack = () => { const d = $('dialog'); if (d) { d.close(); return true } if (!me) return false; if (back()) return true; if (stack[0][0] !== home) { reset(home); return true } return false }

// ---------- Login ----------
function lock() { if (sess) fetch('/ui/logout', { method: 'POST', headers: { 'x-app-token': appToken, 'x-session': sess }, body: '{}' }).catch(() => {}); for (const u of imgCache.values()) URL.revokeObjectURL(u); imgCache.clear(); me = null; sess = ''; clearInterval(timer); view = null; document.querySelectorAll('dialog').forEach(d => d.remove()); loginPage() }
async function enter(r) { me = r; sess = r.token; lastTouch = Date.now(); await loadSessions(); reset(home); if (admin() && !sessCache.length) go(numbers) }
async function loginPage() {
  let s
  try { s = await get('status') } catch (e) { $('#app').replaceChildren(empty('Server belum siap', e.message, btn('Coba lagi', loginPage))); return }
  const u = inp('', { autocapitalize: 'none', autocomplete: 'username' }), p = inp('', { type: 'password', autocomplete: s.setup ? 'new-password' : 'current-password' }), p2 = inp('', { type: 'password', autocomplete: 'new-password' }), e = el('p', { cls: 'err sm', role: 'alert' })
  const hasLock = HP?.hasLock?.(), dev = toggle(true, 'Buka dengan sidik jari')
  const b = el('button', { cls: 'btn w' }, s.setup ? 'Buat akun' : 'Masuk')
  const f = el('form', { cls: 'pad stack', style: 'padding:24px', onsubmit: async ev => {
    ev.preventDefault(); e.textContent = ''
    if (s.setup && p.value !== p2.value) { e.textContent = 'Kata sandi tidak sama'; return }
    b.disabled = true
    try { await enter(await post(s.setup ? 'setup' : 'login', { username: u.value, password: p.value, device: Boolean(hasLock && dev.input.checked) })) } catch (x) { e.textContent = x.message; p.value = ''; p2.value = '' } finally { b.disabled = false }
  } }, field('Nama pengguna', u), field('Kata sandi', p, s.setup && 'Minimal 8 karakter'), s.setup && field('Ulangi kata sandi', p2), s.setup && hasLock && swRow('Buka dengan sidik jari', 'Memakai sidik jari atau kunci layar HP', dev), e, b,
  !s.setup && s.device && hasLock && el('button', { type: 'button', cls: 'btn sub w between', style: 'justify-content:center', onclick: () => HP.unlock() }, icon('finger'), 'Pakai sidik jari'),
  el('p', { cls: 'sm mut' }, s.setup ? 'Akun hanya tersimpan di HP ini.' : 'Setelah 5 kali salah, login dikunci selama 5 menit.'))
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); g.setAttribute('width', 56); g.setAttribute('height', 56); g.setAttribute('viewBox', '0 0 60 60'); g.setAttribute('aria-hidden', 'true'); const gp = document.createElementNS('http://www.w3.org/2000/svg', 'path'); gp.setAttribute('d', 'M12 22h36M39 13l9 9-9 9M48 39H12M21 30l-9 9 9 9'); gp.setAttribute('style', 'fill:none;stroke:#fff;stroke-width:5;stroke-linecap:round;stroke-linejoin:round'); g.append(gp)
  $('#app').replaceChildren(el('main', {}, el('div', { cls: 'hero' }, g, el('h1', {}, 'Gateway WA'), el('p', {}, s.setup ? 'Buat akun admin untuk mulai.' : 'Masuk untuk membuka gateway di HP ini.')), f))
}
window.onUnlock = j => { try { const r = JSON.parse(j); if (r.token) enter(r).catch(oops); else toast(r.detail || 'Tidak bisa dibuka') } catch { toast('Tidak bisa dibuka') } }
setInterval(() => { if (me?.autolock && Date.now() - lastTouch > me.autolock * 60000) lock() }, 5000)

// ---------- Beranda ----------
async function home(c) {
  c.title('Beranda'); c.right.append(el('button', { cls: 'ico', style: 'margin-right:-10px', 'aria-label': 'Kunci aplikasi', onclick: lock }, icon('lock')))
  const draw = async () => {
    const d = await get('dashboard'); sessCache = d.sessions
    const max = Math.max(1, ...d.days.map(x => Math.max(x.out, x.in))), up = Math.floor(d.uptime / 6e4), upT = up < 60 ? `${up} menit` : up < 1440 ? `${Math.floor(up / 60)} jam ${up % 60} menit` : `${Math.floor(up / 1440)} hari ${Math.floor(up % 1440 / 60)} jam`
    const stat = (n, t, cls, fn) => el('button', { type: 'button', onclick: fn }, el('b', { cls: n ? cls : '' }, n.toLocaleString('id-ID')), el('span', { cls: 'xs mut' }, t))
    c.set(el('div', { cls: 'pad stack', style: 'gap:20px' },
      d.sessions.length ? d.sessions.map(s => el('section', { cls: 'card' }, el('div', { cls: 'between' }, el('div', {}, el('div', { style: 'font-size:20px;font-weight:700' }, ST[s.status][0]), el('div', { cls: 'sm' }, s.name + (s.phone ? ', ' + phoneFmt(s.phone) : ''))),
        s.status === 'disconnected' || s.status === 'connecting' && s.error ? btn('Sambung ulang', async () => { await post('session/reconnect', { id: s.id }); await draw() }) : s.status === 'logged_out' && admin() ? btn('Tautkan', () => go(numberPage, s.id)) : null), el('div', { cls: 'sm', style: 'margin-top:8px' }, s.error || `${s.total_out.toLocaleString('id-ID')} pesan keluar, ${s.total_in.toLocaleString('id-ID')} masuk`))) : needSession(),
      d.drafts ? el('button', { cls: 'btn sub between', onclick: () => go(chatList, 'draft') }, `${d.drafts} draf AI menunggu persetujuan`, icon('next', 18)) : null,
      el('section', { cls: 'stats', 'aria-label': 'Hari ini' }, stat(d.sent, 'Terkirim', '', () => reset(logs)), stat(d.got, 'Masuk', '', () => reset(chatList)), stat(d.queued, 'Antre', 'wait', () => go(queue)), stat(d.failed, 'Gagal', 'err', () => { stack = [[logs, 'error']]; show() })),
      el('section', {}, el('div', { cls: 'between' }, el('h2', {}, 'Pesan 7 hari'), el('span', { cls: 'xs mut' }, el('span', { cls: 'key' }, el('i'), 'Terkirim'), el('span', { cls: 'key' }, el('i'), 'Masuk'))),
        el('div', { cls: 'chart' }, d.days.map(x => el('div', { role: 'img', 'aria-label': `${new Date(x.at).toLocaleDateString('id-ID', { weekday: 'long' })}: ${x.out} terkirim, ${x.in} masuk` }, el('div', { cls: 'bars' }, el('i', { style: `height:${x.out / max * 100}px` }), el('i', { style: `height:${x.in / max * 100}px` })), new Date(x.at).toLocaleDateString('id-ID', { weekday: 'short' }))))),
      el('section', {}, el('div', { cls: 'between' }, el('h2', {}, 'Aktivitas terakhir'), btn('Lihat log', () => reset(logs), 'txt')), d.logs.map(l => logRow(l, true))),
      el('p', { cls: 'xs mut' }, `Server menyala ${upT}.`)))
  }
  await draw(); return draw
}
const logRow = (l, slim) => el('div', { cls: 'row', style: (slim ? 'padding-left:0;padding-right:0;' : '') + 'min-height:0;align-items:flex-start' }, el('div', { cls: 'g' }, el('div', { cls: l.level === 'error' ? 'err' : '', style: 'font-size:15px;font-weight:500;overflow-wrap:anywhere' }, l.title), el('div', { cls: 'xs mut', style: 'overflow-wrap:anywhere' }, slim ? l.detail : [l.kind, l.detail].filter(Boolean).join(' · '))), el('span', { cls: 'xs mut' }, when(l.at)))
async function queue(c) {
  c.title('Antrean kirim')
  const draw = async () => { const q = await get('queue'); c.set(q.length ? q.map(m => el('div', { cls: 'row' }, el('div', { cls: 'g' }, el('b', { cls: 't' }, m.name), el('span', { cls: 't sm mut' }, m.body), el('span', { cls: 'xs mut' }, m.send_at > Date.now() ? 'Dikirim ' + full(m.send_at) : 'Menunggu giliran')), m.origin !== 'broadcast' && btn('Batal', async () => { await post('queue/cancel', { id: m.id }); await draw() }, 'bad'))) : empty('Antrean kosong', 'Semua pesan sudah diproses.')) }
  await draw(); return draw
}

// ---------- Chat ----------
async function chatList(c, start) {
  c.title('Chat'); let f = start || '', q = '', sig = '', wait
  const list = el('div')
  c.top.append(el('div', { cls: 'pad stack', style: 'gap:10px;padding:12px 16px;border-bottom:1px solid var(--line)' }, inp('', { type: 'search', placeholder: 'Cari nama, nomor, atau isi pesan', 'aria-label': 'Cari chat', oninput: e => { q = e.target.value; clearTimeout(wait); wait = setTimeout(() => draw().catch(oops), 300) } }), chips([['', 'Semua'], ['unread', 'Belum dibaca'], ['group', 'Grup'], ['draft', 'Draf AI']], f, v => { f = v; draw().catch(oops) })))
  c.foot.hidden = false; c.foot.className = 'foot'; c.foot.append(btn('Pesan baru', () => go(compose), 'w')); c.set(list)
  const draw = async () => {
    const d = await get('chats', { q, f }), s = JSON.stringify(d); if (s === sig) return; sig = s
    list.replaceChildren(...(d.length ? d.map(m => el('button', { type: 'button', cls: 'row', onclick: () => go(chat, m) }, el('span', { cls: 'av', 'aria-hidden': 'true' }, m.name.replace(/^\+/, '').split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase()),
      el('span', { cls: 'g' }, el('span', { cls: 'between' }, el('b', { cls: 't' }, m.name), el('span', { cls: 'xs mut' }, when(m.at))), el('span', { cls: 'between sm mut' }, el('span', { cls: 't' + (m.status === 'failed' ? ' err' : '') }, (m.status === 'draft' ? 'Draf AI: ' : m.status === 'failed' ? 'Gagal: ' : m.out ? 'Anda: ' : '') + (m.body || `[${m.kind}]`)), m.unread ? el('b', { cls: 'badge', 'aria-label': m.unread + ' belum dibaca' }, m.unread) : null)))) : [empty(q || f ? 'Tidak ada yang cocok' : 'Belum ada pesan', q || f ? 'Ubah kata pencarian atau filternya.' : 'Pesan yang masuk setelah nomor ditautkan akan muncul di sini.')]))
  }
  await draw(); return draw
}
const ORG = { api: 'API', auto: 'Balas otomatis', ai: 'AI', schedule: 'Jadwal', broadcast: 'Broadcast' }
async function chat(c, a) {
  c.title(a.name); let sig = '', old = [], more = false
  const box = el('div', { cls: 'log' }), text = el('textarea', { rows: 1, placeholder: 'Tulis pesan', 'aria-label': 'Tulis pesan' })
  const tpl = await get('templates')
  c.right.append(btn('', () => {}, 'txt')); c.right.firstChild.hidden = true
  const aiBtn = el('button', { type: 'button', cls: 'ico s', style: 'height:48px', 'aria-label': 'Buat balasan dengan AI', onclick: async () => { aiBtn.disabled = true; text.placeholder = 'AI sedang menulis…'; try { text.value = (await post('ai/draft', { session_id: a.session_id, chat: a.chat })).text; text.style.height = '120px' } catch (e) { oops(e) } finally { aiBtn.disabled = false; text.placeholder = 'Tulis pesan' } } }, icon('spark'))
  const pic = photoPick(null, true); pic.view.classList.add('pad')
  const go1 = btn('Kirim', async () => { await post('send', { session_id: a.session_id, to: a.chat, text: text.value, media_id: pic.id }); pic.clear(); text.value = ''; text.style.height = ''; await draw(); c.main.scrollTop = 1e9 })
  c.foot.hidden = false; c.foot.append(tpl.length ? el('div', { cls: 'chips', style: 'padding:10px 12px 0;border-top:1px solid var(--line)' }, tpl.map(t => el('button', { type: 'button', onclick: () => { text.value = t.body.replace(/\{\{?\s*(name|nama)\s*\}?\}/gi, a.name.startsWith('+') ? '' : a.name).replace(/\{\{?\s*tanggal\s*\}?\}/gi, new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })); text.style.height = '120px' } }, t.name))) : '', pic.view, pic.file, el('div', { cls: 'bar', style: tpl.length ? 'border:0' : null }, pic.btn, aiBtn, text, go1))
  c.set(box)
  const one = m => {
    if (m.status === 'draft') {
      const t = el('textarea', { value: m.body, 'aria-label': 'Draf balasan AI', rows: 4 })
      return el('div', { cls: 'm me draft', style: 'width:100%' }, el('div', { cls: 'sm', style: 'font-weight:700;margin-bottom:6px' }, 'Draf AI'), m.media && photo(m.media, m.w, m.h), t, el('div', { cls: 'btns', style: 'margin-top:8px' }, btn('Buang', async () => { await post('draft', { id: m.id, ok: false }); await draw() }, 'sub'), btn('Kirim', async () => { await post('draft', { id: m.id, ok: true, text: t.value }); await draw() })))
    }
    const st = m.out ? { queued: 'Antre', failed: 'Gagal', sent: ['Terkirim', 'Sampai', 'Dibaca'][m.ack] }[m.status] : ''
    return el('div', { cls: 'm' + (m.out ? ' me' : '') }, m.sender && el('div', { cls: 'xs', style: 'font-weight:700' }, m.sender), m.media ? photo(m.media, m.w, m.h) : m.kind !== 'text' ? `[${m.kind}]${m.body ? '\n' : ''}` : '', m.body, !m.out && (m.kind === 'aplikasi' || /\.apk\b/i.test(m.body)) && el('div', { cls: 'sm err', style: 'margin-top:6px;font-weight:700' }, 'Hati-hati: jangan memasang file APK dari chat. Ini modus penipuan yang umum.'), el('small', { cls: m.status === 'failed' ? 'err' : '' }, [ORG[m.origin], st, when(m.at)].filter(Boolean).join(', ') + (m.error ? '\n' + m.error : '')), m.status === 'failed' && btn('Kirim ulang', async () => { await post('retry', { id: m.id }); await draw() }, 'txt'))
  }
  const paint = new_ => { const all = [...old, ...new_]; box.replaceChildren(...[more && btn('Muat pesan lama', async () => { const d = await get('chat', { session_id: a.session_id, chat: a.chat, before: all[0].id }); old = [...d.messages, ...old]; more = d.more; paint(new_) }, 'sub'), ...all.map(one)].filter(Boolean)) }
  const draw = async () => {
    const d = await get('chat', { session_id: a.session_id, chat: a.chat }), s = JSON.stringify(d.messages); if (s === sig || !c.alive()) return
    if (sig && box.contains(document.activeElement)) return // jangan ganti draf yang sedang diedit
    const low = !sig || c.main.scrollHeight - c.main.scrollTop - c.main.clientHeight < 80; if (!sig) more = d.more; sig = s; c.title(d.name)
    const b = c.right.firstChild; b.hidden = d.saved || a.chat.includes('@'); b.textContent = 'Simpan'; b.onclick = () => go(contactForm, { name: d.name.startsWith('+') ? '' : d.name, phone: a.chat })
    paint(d.messages.filter(m => !old.some(o => o.id === m.id))); if (low) c.main.scrollTop = 1e9
  }
  await draw(); return draw
}
async function compose(c, a = {}) {
  c.title('Pesan baru'); await loadSessions(); if (!sessCache.length) return c.set(needSession())
  const [contacts, tpl] = await Promise.all([get('contacts'), get('templates')])
  const pic = photoPick(), s = sessPick(a.session_id || sessCache.find(x => x.status === 'connected')?.id), to = inp(a.to, { placeholder: '08123456789', inputmode: 'tel' }), text = el('textarea', { rows: 5 }), grp = el('div')
  c.set(el('div', { cls: 'pad stack' }, field('Dari nomor', s), field('Nomor tujuan', to),
    contacts.length ? field('Atau pilih kontak', pick('', [['', 'Pilih kontak'], ...contacts.map(x => [x.phone, x.name])], { onchange: e => { if (e.target.value) to.value = e.target.value } })) : null, grp,
    btn('Pilih grup', async b => { const g = await get('groups', { session_id: s.value }); if (!g.length) return toast('Nomor ini tidak ada di grup mana pun'); b.hidden = true; grp.replaceChildren(field('Grup', pick('', [['', 'Pilih grup'], ...g.map(x => [x.id, `${x.name} (${x.size})`])], { onchange: e => { if (e.target.value) to.value = e.target.value } }))) }, 'txt'),
    tpl.length ? field('Template', pick('', [['', 'Tanpa template'], ...tpl.map(t => [t.id, t.name])], { onchange: e => { const t = tpl.find(x => String(x.id) === e.target.value); if (t) text.value = t.body } })) : null, field('Pesan', text), pic.field,
    btn('Kirim', async () => { await post('send', { session_id: s.value, to: to.value, text: text.value, media_id: pic.id }); toast('Masuk antrean kirim'); reset(chatList) }, 'w')))
}

// ---------- Otomatis ----------
// ---------- Gambar ----------
const imgCache = new Map()
async function shrink(file) {
  let b
  try { b = await createImageBitmap(file) } catch { throw new Error('Gambar ini tidak bisa dibaca. Coba format JPG atau PNG.') }
  const draw = (max, q) => { const k = Math.min(1, max / Math.max(b.width, b.height)), c = el('canvas'); c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height); return { data: c.toDataURL('image/jpeg', q).split(',')[1], w: c.width, h: c.height } }
  let big = draw(1600, .85); if (big.data.length > 3.8e6) big = draw(1200, .7)
  return { ...big, thumb: draw(72, .6).data }
}
function photo(id, w, h) {
  const i = el('img', { alt: 'Gambar', style: w && h ? `aspect-ratio:${w}/${h}` : null }), show = u => { i.src = u }
  if (imgCache.has(id)) show(imgCache.get(id))
  else get('media', { id }).then(r => fetchBlob(r.data)).then(u => { imgCache.set(id, u); show(u) }).catch(() => { i.replaceWith(el('span', { cls: 'sm mut' }, '[gambar tidak ada]')) })
  return el('button', { type: 'button', cls: 'ph', 'aria-label': 'Perbesar gambar', onclick: () => { const d = el('dialog', { cls: 'view', 'aria-label': 'Gambar', onclose: () => d.remove(), onclick: () => d.close() }, el('img', { alt: 'Gambar', src: i.src })); document.body.append(d); d.showModal() } }, i)
}
const fetchBlob = b64 => { const s = atob(b64), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return URL.createObjectURL(new Blob([a], { type: 'image/jpeg' })) }
/** Pemilih gambar. Nilai .id berisi ID gambar yang sudah tersimpan, atau null. */
function photoPick(id, small) {
  const box = el('div', { cls: small ? 'pick sm1' : 'pick' }), file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => { const f = file.files[0]; file.value = ''; if (!f) return; b.disabled = true; try { const r = await post('media', await shrink(f)); box.id_ = r.id; draw() } catch (e) { oops(e) } finally { b.disabled = false } } })
  const b = small ? el('button', { type: 'button', cls: 'ico s', style: 'height:48px', 'aria-label': 'Kirim gambar', onclick: () => file.click() }, icon('img')) : btn('Tambah gambar', () => file.click(), 'sub w'), view = el('div', { cls: 'pv' })
  const draw = () => { view.hidden = !box.id_; view.replaceChildren(...(box.id_ ? [photo(box.id_), btn('Hapus gambar', () => { box.id_ = null; draw() }, 'bad')] : [])); if (!small) b.textContent = box.id_ ? 'Ganti gambar' : 'Tambah gambar' }
  box.id_ = id || null; draw()
  return { btn: b, view, file, get id() { return box.id_ }, clear() { box.id_ = null; draw() }, field: small ? null : el('div', {}, el('span', { cls: 'lbl' }, 'Gambar'), view, b, file, el('div', { cls: 'xs mut', style: 'margin-top:5px' }, 'Opsional. Isi pesan menjadi keterangan gambar.')) }
}
const DAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']
let autoTab = 'rules'
async function auto(c) {
  c.title('Otomatis')
  const tabs = el('div', { cls: 'tabs' }, [['rules', 'Balasan'], ['sched', 'Jadwal'], ['bc', 'Broadcast'], ['tpl', 'Template']].map(([v, t]) => el('button', { type: 'button', 'aria-pressed': String(v === autoTab), onclick: () => { autoTab = v; show() } }, t))); c.top.append(tabs)
  await loadSessions(); const add = (t, fn) => { c.foot.hidden = false; c.foot.className = 'foot'; c.foot.replaceChildren(btn(t, fn, 'w')) }, sname = id => sessCache.find(s => s.id === id)?.name || ''
  if (autoTab === 'rules') {
    const r = await get('rules'); if (admin()) add('Tambah aturan', () => go(ruleForm))
    const M = { contains: 'Berisi', equals: 'Sama dengan', starts_with: 'Diawali' }
    return void c.set(el('p', { cls: 'pad sm mut' }, 'Diperiksa berurutan. Aturan pertama yang cocok yang dipakai. Berlaku untuk chat pribadi.'), r.length ? r.map(x => el('div', { cls: 'row' }, el('button', { type: 'button', cls: 'g', style: 'border:0;background:none;padding:0;text-align:left', disabled: !admin(), onclick: () => go(ruleForm, x) }, el('b', { cls: 't' }, `${x.priority}. ${x.name}`), el('span', { cls: 't sm mut' }, [x.match_type === 'any' ? 'Semua pesan' : `${M[x.match_type]} "${x.keyword}"`, x.win_from && `${x.win_from} sampai ${x.win_to}`, x.session_id && sname(x.session_id)].filter(Boolean).join(', ')), el('span', { cls: 't sm' }, x.action === 'ai' ? 'Dibalas AI' : (x.media_id ? '[gambar] ' : '') + x.reply)), admin() && toggle(x.active, 'Aktifkan ' + x.name, v => post('rule/toggle', { id: x.id, active: v })))) : empty('Belum ada aturan', 'Tambahkan aturan supaya pesan tertentu dibalas otomatis.'))
  }
  if (autoTab === 'sched') {
    const r = await get('schedules'); if (admin()) add('Tambah jadwal', () => go(schedForm))
    return void c.set(el('p', { cls: 'pad sm mut' }, 'Dikirim otomatis selama server menyala. Jadwal yang terlewat lebih dari 1 jam tidak dikirim.'), r.length ? r.map(x => el('div', { cls: 'row' }, el('button', { type: 'button', cls: 'g', style: 'border:0;background:none;padding:0;text-align:left', disabled: !admin(), onclick: () => go(schedForm, x) }, el('b', { cls: 't' }, x.name), el('span', { cls: 't sm mut' }, x.repeat === 'once' ? `${x.at_date}, ${x.at_time}` : `${x.days === '1111111' ? 'Setiap hari' : DAYS.filter((_, i) => x.days[i] === '1').join(', ')}, ${x.at_time}`), el('span', { cls: 't sm' }, 'Ke ' + x.target_name)), admin() && toggle(x.active, 'Aktifkan ' + x.name, v => post('schedule/toggle', { id: x.id, active: v })))) : empty('Belum ada jadwal', 'Kirim pengingat atau rekap pada jam tertentu.'))
  }
  if (autoTab === 'tpl') {
    const r = await get('templates'); add('Tambah template', () => go(tplForm))
    return void c.set(el('p', { cls: 'pad sm mut' }, 'Pakai {nama} dan {tanggal} untuk mengisi data otomatis.'), r.length ? r.map(x => el('button', { type: 'button', cls: 'row', onclick: () => go(tplForm, x) }, el('span', { cls: 'g' }, el('b', { cls: 't' }, x.name), el('span', { cls: 't sm mut' }, x.body)), icon('next', 18))) : empty('Belum ada template', 'Simpan pesan yang sering dipakai.'))
  }
  add('Buat broadcast', () => go(bcForm))
  const draw = async () => { const r = await get('broadcasts'); c.set(r.length ? r.map(x => el('button', { type: 'button', cls: 'row', onclick: () => go(bcPage, x.id) }, el('span', { cls: 'g' }, el('span', { cls: 'between' }, el('b', { cls: 't' }, x.name), el('span', { cls: 'xs ' + BC[x.status][1] }, BC[x.status][0])), el('span', { cls: 'sm mut' }, `${x.sent} dari ${x.total} terkirim${x.failed ? `, ${x.failed} gagal` : ''}`)))) : empty('Belum ada broadcast', 'Broadcast punya risiko blokir paling tinggi. Kirim hanya ke orang yang mengenal nomor Anda.')) }
  await draw(); return draw
}
const BC = { pending_approval: ['Menunggu persetujuan', 'wait'], scheduled: ['Terjadwal', 'mut'], running: ['Berjalan', 'ok'], paused: ['Dijeda', 'wait'], done: ['Selesai', 'mut'], rejected: ['Ditolak', 'err'], cancelled: ['Dibatalkan', 'mut'] }
const saveBar = (c, save, del) => { c.foot.hidden = false; c.foot.className = 'foot'; c.foot.append(btn('Simpan', async () => { await save(); toast('Tersimpan'); back() }, 'w')); if (del) c.right.append(btn('Hapus', async () => { if (await ask('Hapus data ini?', 'Data yang dihapus tidak bisa dikembalikan.', 'Hapus')) { await del(); back() } }, 'bad')) }
async function ruleForm(c, x) {
  c.title(x ? 'Ubah aturan' : 'Tambah aturan'); const n = x || { match_type: 'contains', delay_max: 10, priority: 10, action: 'text', active: 1 }
  const pic = photoPick(n.media_id), name = inp(n.name), ses = pick(n.session_id, [['', 'Semua nomor'], ...sessCache.map(s => [s.id, s.name])]), kw = inp(n.keyword), kwF = field('Kata kunci', kw, 'Huruf besar dan kecil dianggap sama'), rep = el('textarea', { rows: 4, value: n.reply || '' }), repL = el('div', { cls: 'xs mut' })
  const m = pick(n.match_type, [['contains', 'Pesan berisi kata'], ['equals', 'Pesan sama persis'], ['starts_with', 'Pesan diawali kata'], ['any', 'Semua pesan']], { onchange: () => upd() }), act = pick(n.action, [['text', 'Kirim teks'], ['ai', 'Dibalas AI']], { onchange: () => upd() })
  const wf = inp(n.win_from, { type: 'time' }), wt = inp(n.win_to, { type: 'time' }), d = inp(n.delay_max, { type: 'number', min: 10, max: 300 }), pr = inp(n.priority, { type: 'number', min: 1, max: 999 })
  const upd = () => { kwF.hidden = m.value === 'any'; repL.textContent = act.value === 'ai' ? 'Opsional: dikirim kalau AI sedang tidak bisa dipakai' : 'Bisa memakai {nama} dan {tanggal}' }; upd()
  c.set(el('div', { cls: 'pad stack' }, field('Nama aturan', name), field('Berlaku untuk', ses), field('Kapan membalas', m), kwF, el('div', {}, el('span', { cls: 'lbl' }, 'Hanya pada jam'), el('div', { cls: 'btns' }, wf, wt), el('div', { cls: 'xs mut', style: 'margin-top:5px' }, 'Kosongkan untuk sepanjang hari. Untuk di luar jam kerja, isi 17.00 sampai 08.00.')), field('Tindakan', act), field('Isi balasan', rep), repL, pic.field, el('div', { cls: 'btns' }, field('Jeda maksimal (detik)', d), field('Urutan', pr)), el('p', { cls: 'xs mut' }, 'Jeda dibuat acak supaya tidak terlihat seperti bot. Urutan terkecil diperiksa lebih dulu.')))
  saveBar(c, () => post('rule', { id: x?.id, name: name.value, session_id: ses.value, match_type: m.value, keyword: kw.value, win_from: wf.value, win_to: wt.value, action: act.value, reply: rep.value, media_id: pic.id, delay_max: d.value, priority: pr.value, active: Boolean(n.active) }), x && (() => post('rule/delete', { id: x.id })))
}
async function schedForm(c, x) {
  c.title(x ? 'Ubah jadwal' : 'Tambah jadwal'); if (!sessCache.length) return c.set(needSession()); const n = x || { repeat: 'weekly', days: '1111111', at_time: '09:00' }, contacts = await get('contacts')
  let days = n.days; const pic = photoPick(n.media_id), name = inp(n.name), s = sessPick(n.session_id), to = inp(n.target, { placeholder: 'Nomor atau ID grup' }), body = el('textarea', { rows: 4, value: n.body || '' }), t = inp(n.at_time, { type: 'time' }), date = inp(n.at_date, { type: 'date' }), dateF = field('Tanggal', date), grp = el('div')
  const dayF = el('div', {}, el('span', { cls: 'lbl' }, 'Hari'), el('div', { cls: 'days' }, DAYS.map((d, i) => el('button', { type: 'button', 'aria-pressed': String(days[i] === '1'), onclick: e => { days = days.slice(0, i) + (days[i] === '1' ? '0' : '1') + days.slice(i + 1); e.currentTarget.setAttribute('aria-pressed', String(days[i] === '1')) } }, d))))
  const rep = pick(n.repeat, [['weekly', 'Berulang'], ['once', 'Sekali saja']], { onchange: () => upd() }), upd = () => { dateF.hidden = rep.value !== 'once'; dayF.hidden = rep.value === 'once' }; upd()
  c.set(el('div', { cls: 'pad stack' }, field('Nama jadwal', name), field('Dari nomor', s), field('Tujuan', to), contacts.length ? field('Atau pilih kontak', pick('', [['', 'Pilih kontak'], ...contacts.map(k => [k.phone, k.name])], { onchange: e => { if (e.target.value) to.value = e.target.value } })) : null, grp, btn('Pilih grup', async b => { const g = await get('groups', { session_id: s.value }); b.hidden = true; grp.append(field('Grup', pick('', [['', 'Pilih grup'], ...g.map(k => [k.id, k.name])], { onchange: e => { if (e.target.value) to.value = e.target.value } }))) }, 'txt'), field('Isi pesan', body, 'Bisa memakai {nama} dan {tanggal}'), pic.field, field('Pengulangan', rep), dayF, dateF, field('Jam', t)))
  saveBar(c, () => post('schedule', { id: x?.id, name: name.value, session_id: s.value, target: to.value, body: body.value, media_id: pic.id, repeat: rep.value, days, at_date: date.value, at_time: t.value }), x && (() => post('schedule/delete', { id: x.id })))
}
async function tplForm(c, x) { c.title(x ? 'Ubah template' : 'Tambah template'); const n = inp(x?.name), b = el('textarea', { rows: 7, value: x?.body || '' }); c.set(el('div', { cls: 'pad stack' }, field('Nama', n), field('Isi pesan', b, 'Bisa memakai {nama} dan {tanggal}'))); saveBar(c, () => post('template', { id: x?.id, name: n.value, body: b.value }), x && (() => post('template/delete', { id: x.id }))) }
async function bcForm(c) {
  c.title('Buat broadcast'); await loadSessions(); if (!sessCache.length) return c.set(needSession())
  const [contacts, tpl] = await Promise.all([get('contacts'), get('templates')]), pic = photoPick(), on = new Set(), name = inp(), s = sessPick(), body = el('textarea', { rows: 5 }), nums = el('textarea', { rows: 3, placeholder: 'Satu nomor per baris' }), delay = inp(20, { type: 'number', min: 5, max: 300 }), at = inp('', { type: 'datetime-local' }), count = el('span', { cls: 'lbl' })
  const list = el('div', { style: 'max-height:260px;overflow-y:auto;border:1px solid var(--edge);border-radius:10px' }), upd = () => { count.textContent = `Kontak dipilih: ${on.size}` }
  const draw = tag => list.replaceChildren(...contacts.filter(k => !tag || k.tags.split(', ').includes(tag)).map(k => el('label', { cls: 'row' }, el('input', { type: 'checkbox', style: 'width:22px;height:22px', checked: on.has(k.id), onchange: e => { e.target.checked ? on.add(k.id) : on.delete(k.id); upd() } }), el('span', { cls: 'g' }, el('b', { cls: 't' }, k.name), el('span', { cls: 'sm mut' }, phoneFmt(k.phone)))))); draw(); upd()
  const tags = [...new Set(contacts.flatMap(k => k.tags.split(', ').filter(Boolean)))]; let tag = ''
  c.set(el('div', { cls: 'pad stack' }, el('p', { cls: 'sm wait' }, 'Broadcast paling sering membuat nomor diblokir. Kirim hanya ke orang yang mengenal nomor Anda dan mau menerima pesan ini.'), field('Nama broadcast', name), field('Dari nomor', s), contacts.length ? el('div', { cls: 'stack', style: 'gap:8px' }, count, tags.length ? chips([['', 'Semua'], ...tags.map(t => [t, t])], '', t => { tag = t; draw(t) }) : null, list, btn('Pilih semua yang tampil', () => { for (const k of contacts) if (!tag || k.tags.split(', ').includes(tag)) on.add(k.id); draw(tag); upd() }, 'txt')) : null, field('Nomor lain', nums), tpl.length ? field('Template', pick('', [['', 'Tanpa template'], ...tpl.map(t => [t.id, t.name])], { onchange: e => { const t = tpl.find(x => String(x.id) === e.target.value); if (t) body.value = t.body } })) : null, field('Isi pesan', body, 'Pakai {nama} supaya setiap pesan berbeda'), pic.field, field('Jeda antar pesan (detik)', delay, 'Minimal 5. Jeda sebenarnya dibuat acak di sekitar angka ini.'), field('Mulai pada', at, 'Kosongkan untuk langsung mulai')))
  c.foot.hidden = false; c.foot.className = 'foot'; c.foot.append(btn('Lanjut', async () => { const n = on.size + nums.value.split(/[\n,;]+/).filter(x => x.trim()).length; if (!await ask(`Kirim ke ${n} tujuan?`, `Contoh pesan:\n${pic.id ? '[gambar] ' : ''}${body.value.slice(0, 300)}`, 'Kirim', false)) return; const r = await post('broadcast', { name: name.value, session_id: s.value, body: body.value, media_id: pic.id, delay: delay.value, contact_ids: [...on], numbers: nums.value, scheduled_at: at.value ? new Date(at.value).getTime() : null }); toast(r.status === 'pending_approval' ? 'Menunggu persetujuan admin' : 'Broadcast dibuat'); autoTab = 'bc'; stack.pop(); go(bcPage, r.id) }, 'w'))
}
async function bcPage(c, id) {
  c.title('Broadcast'); const T = { pending: 'Menunggu', queued: 'Antre', sent: 'Terkirim', failed: 'Gagal', cancelled: 'Dibatalkan' }
  const draw = async () => {
    const b = await get('broadcast', { id }); c.title(b.name); const act = (t, a, cls) => btn(t, async () => { if (a === 'cancel' && !await ask('Batalkan broadcast?', 'Tujuan yang belum dikirim tidak akan menerima pesan.', 'Batalkan')) return; await post('broadcast/action', { id, action: a }); await draw() }, cls), S = b.status, A = admin()
    c.set(el('div', { cls: 'pad stack' }, el('div', { cls: 'between' }, el('b', { cls: BC[S][1] }, BC[S][0]), el('span', { cls: 'sm mut' }, `${b.sent} dari ${b.total} terkirim`)), el('div', { cls: 'prog' }, el('i', { style: `width:${(b.sent + b.failed) / b.total * 100}%` })), b.note && el('p', { cls: 'sm wait' }, b.note), S === 'scheduled' && el('p', { cls: 'sm' }, 'Mulai ' + full(b.scheduled_at)), el('div', { cls: 'm' }, b.media_id && photo(b.media_id), b.body), el('p', { cls: 'xs mut' }, `Dari ${b.session}, jeda sekitar ${b.delay} detik, dibuat ${b.created_by}`),
      el('div', { cls: 'btns' }, S === 'running' && act('Jeda', 'pause', 'sub'), S === 'paused' && A && act('Lanjutkan', 'resume'), S === 'pending_approval' && A && act('Setujui', 'approve'), S === 'pending_approval' && A && act('Tolak', 'reject', 'sub'), ['running', 'paused', 'scheduled', 'pending_approval'].includes(S) && act('Batalkan', 'cancel', 'bad'))), el('div', { cls: 'sec' }, 'Tujuan'), b.targets.map(t => el('div', { cls: 'row' }, el('div', { cls: 'g' }, el('span', { cls: 't' }, t.name || phoneFmt(t.phone)), t.error && el('span', { cls: 'xs err' }, t.error)), el('span', { cls: 'xs ' + (t.status === 'failed' ? 'err' : t.status === 'sent' ? 'ok' : 'mut') }, T[t.status]))))
  }
  await draw(); return draw
}

// ---------- Log ----------
const saveFile = (name, mime, text) => { if (HP) HP.saveFile(name, mime, text); else { const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: mime })), download: name }); a.click() } }
const stamp = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` }
async function logs(c, start) {
  c.title('Log'); let k = start || '', extra = []
  c.right.append(btn('Ekspor CSV', async () => saveFile(`log-gateway-${stamp()}.csv`, 'text/csv', '\ufeff' + (await get('export/logs')).text), 'txt'))
  if (admin()) { c.foot.hidden = false; c.foot.className = 'foot'; c.foot.append(btn('Bersihkan log', async () => { if (!await ask('Bersihkan semua log?', 'Semua catatan aktivitas dihapus dan tidak bisa dikembalikan. Ekspor CSV dulu kalau masih dibutuhkan. Riwayat pesan tidak ikut terhapus.', 'Bersihkan')) return; const r = await post('logs/clear'); extra = []; sig = ''; await draw(); toast(`${r.deleted} catatan dihapus`) }, 'bad w')) }
  c.top.append(el('div', { style: 'padding:12px 16px;border-bottom:1px solid var(--line)' }, chips([['', 'Semua'], ['error', 'Gagal'], ['Kirim', 'Kirim'], ['Login', 'Login'], ['API', 'API'], ['Webhook', 'Webhook'], ['AI', 'AI'], ['Sistem', 'Sistem']], k, v => { k = v; extra = []; sig = ''; draw().catch(oops) }))); let sig = ''
  const draw = async () => { const d = await get('logs', { kind: k }), s = k + (d[0]?.id || '') + extra.length; if (s === sig) return; sig = s; const all = [...d, ...extra.filter(e => e.id < (d.at(-1)?.id || 0))]; c.set(all.length ? all.map(l => logRow(l)) : empty('Belum ada catatan', 'Aktivitas gateway akan muncul di sini.'), all.length >= 60 && el('div', { cls: 'pad' }, btn('Muat lebih banyak', async () => { const m = await get('logs', { kind: k, before: all.at(-1).id }); extra = [...all, ...m]; sig = ''; await draw() }, 'sub w'))) }
  await draw(); return draw
}

// ---------- Pengaturan ----------
async function setup(c) {
  c.title('Pengaturan'); await loadSessions()
  const it = (t, d, fn) => el('button', { type: 'button', cls: 'row', onclick: fn }, el('span', { cls: 'g' }, el('span', { style: 'display:block;font-weight:500' }, t), d && el('span', { cls: 'xs mut' }, d)), icon('next', 18)), sec = t => el('h2', { cls: 'sec' }, t), A = admin()
  c.set(sec('Data'), it('Kontak', 'Tambah, ubah, dan impor', () => go(contacts)), sec('Keamanan'), it('Kata sandi dan sidik jari', me.username, () => go(security)), A && it('Pengguna', 'Admin dan operator', () => go(users)),
    A && [sec('Gateway'), it('Nomor WhatsApp', sessCache.length ? sessCache.map(s => `${s.name}: ${ST[s.status][0].toLowerCase()}`).join(', ') : 'Belum ada', () => go(numbers)), it('API dan webhook', 'Untuk aplikasi dan script lain', () => go(apiPage)), it('AI', 'Balasan dengan Gemini atau lainnya', () => go(aiPage)), it('Jeda, batas, dan riwayat', 'Pengaman supaya nomor tidak cepat diblokir', () => go(limits)), it('Cadangkan dan pulihkan', 'Kontak, template, aturan, jadwal', () => go(backup))],
    HP && [sec('HP'), it('Baterai', HP.batteryOk() ? 'Izin, batas persentase, dan mode dicas' : 'Masih dibatasi, server bisa dihentikan Android', () => go(batteryPage)), it('Bagikan log teknis', 'Kalau ada masalah', () => HP.shareLog())],
    el('div', { style: 'padding:12px 16px' }, btn('Keluar', lock, 'bad')))
}
async function contacts(c) {
  c.title('Kontak'); const all = await get('contacts'), list = el('div'); let q = ''
  const draw = () => { const k = q.toLowerCase(), r = all.filter(x => !k || `${x.name} ${x.phone} ${x.tags}`.toLowerCase().includes(k)); list.replaceChildren(...(r.length ? r.map(x => el('button', { type: 'button', cls: 'row', onclick: () => go(contactForm, x) }, el('span', { cls: 'g' }, el('b', { cls: 't' }, x.name), el('span', { cls: 't sm mut' }, [phoneFmt(x.phone), x.tags].filter(Boolean).join(', '))), icon('next', 18))) : [empty(all.length ? 'Tidak ada yang cocok' : 'Belum ada kontak', all.length ? 'Ubah kata pencariannya.' : 'Tambahkan satu per satu atau impor sekaligus.')])) }
  c.top.append(el('div', { style: 'padding:12px 16px;border-bottom:1px solid var(--line)' }, inp('', { type: 'search', placeholder: 'Cari kontak', 'aria-label': 'Cari kontak', oninput: e => { q = e.target.value; draw() } }))); c.right.append(btn('Impor', () => go(importPage), 'txt')); c.foot.hidden = false; c.foot.className = 'foot'; c.foot.append(btn('Tambah kontak', () => go(contactForm), 'w')); draw(); c.set(list)
}
async function contactForm(c, x) { c.title(x?.id ? 'Ubah kontak' : 'Tambah kontak'); const n = inp(x?.name), p = inp(x?.phone, { inputmode: 'tel', placeholder: '08123456789' }), t = inp(x?.tags, { placeholder: 'tim, pelanggan' }); window.onContact = (a, b) => { n.value = a; p.value = b }; c.set(el('div', { cls: 'pad stack' }, HP && !x?.id && btn('Ambil dari kontak HP', () => HP.pickContact(), 'sub w'), field('Nama', n), field('Nomor', p), field('Tag', t, 'Pisahkan dengan koma'))); saveBar(c, () => post('contact', { id: x?.id, name: n.value, phone: p.value, tags: t.value }), x?.id && (() => post('contact/delete', { id: x.id }))) }
async function importPage(c) { c.title('Impor kontak'); const t = el('textarea', { rows: 12, placeholder: 'Budi,08123456789,tim\nAni,08129876543' }); window.onFile = s => { t.value = s }; c.set(el('div', { cls: 'pad stack' }, el('p', { cls: 'mut' }, 'Satu kontak per baris: nama, nomor, lalu tag kalau ada.'), HP && btn('Pilih file CSV', () => HP.openFile(), 'sub w'), t)); c.foot.hidden = false; c.foot.className = 'foot'; c.foot.append(btn('Impor', async () => { const r = await post('contact/import', { text: t.value }); toast(`${r.added} ditambahkan, ${r.skipped} dilewati`); back() }, 'w')) }

async function numbers(c) {
  c.title('Nomor WhatsApp'); const name = inp('', { placeholder: 'Misalnya: Nomor alert' })
  const draw = async () => { await loadSessions(); if (!sessCache.length) return c.set(el('div', { cls: 'pad stack' }, el('h2', {}, 'Tambahkan nomor pertama'), el('p', { cls: 'mut' }, 'Sebaiknya pakai nomor kedua. WhatsApp bisa memblokir nomor yang dipakai lewat gateway tidak resmi.'), field('Nama nomor', name), btn('Lanjut', add, 'w'))); c.set(sessCache.map(s => el('button', { type: 'button', cls: 'row', onclick: () => go(numberPage, s.id) }, el('span', { cls: 'g' }, el('b', { cls: 't' }, s.name), el('span', { cls: 'sm mut' }, phoneFmt(s.phone) || 'Belum ada nomor')), el('span', { cls: 'sm ' + ST[s.status][1] }, ST[s.status][0]))), el('div', { cls: 'pad stack' }, field('Tambah nomor lain', name), btn('Tambah nomor', add, 'sub w'))) }
  const add = async () => { const r = await post('session', { name: name.value || (sessCache.length ? '' : 'Utama') }); go(numberPage, r.id) }
  await draw()
}
async function numberPage(c, id) {
  let sig = '', mode = 'code'; const ph = inp('', { inputmode: 'tel', placeholder: '08123456789' })
  const steps = last => el('ol', {}, ['Buka WhatsApp, lalu Perangkat tertaut', 'Tekan Tautkan perangkat', ...last].map(x => el('li', {}, x)))
  const draw = async () => {
    const s = await get('session', { id }), k = JSON.stringify(s) + mode; if (k === sig) return; sig = k; c.title(s.name)
    const h = el('div', { cls: 'between' }, el('b', { cls: ST[s.status][1] }, ST[s.status][0]), el('span', { cls: 'mut' }, phoneFmt(s.phone))), body = []
    if (s.error) body.push(el('p', { cls: 'sm err' }, s.error))
    if (s.code && s.code.length === 8) body.push(el('div', { cls: 'code' }, s.code.slice(0, 4) + '-' + s.code.slice(4)), el('div', { cls: 'btns' }, btn('Salin kode', () => copy(s.code)), HP && btn('Buka WhatsApp', () => HP.openWhatsApp(), 'sub')), steps(['Pilih Tautkan dengan nomor telepon', 'Masukkan kode di atas']), btn('Batal', async () => { await post('session/cancel', { id }); await draw() }, 'bad'))
    else if (s.qr) { const n = s.qr.length + 8, v = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); v.setAttribute('viewBox', `0 0 ${n} ${n}`); v.setAttribute('role', 'img'); v.setAttribute('aria-label', 'Kode QR'); v.setAttribute('style', 'width:100%;max-width:320px;align-self:center;background:#fff;border-radius:10px'); v.setAttribute('shape-rendering', 'crispEdges'); p.setAttribute('d', s.qr.map((r, y) => [...r].map((x, i) => (x === '1' ? `M${i + 4} ${y + 4}h1v1h-1z` : '')).join('')).join('')); p.setAttribute('fill', '#000'); v.append(p); body.push(v, steps(['Scan QR ini dari HP yang memakai nomor tersebut']), btn('Batal', async () => { await post('session/cancel', { id }); await draw() }, 'bad')) }
    else if (s.status === 'logged_out') body.push(chips([['code', 'Pakai kode'], ['qr', 'Scan QR']], mode, m => { mode = m; draw().catch(oops) }), mode === 'code' ? [el('p', { cls: 'mut' }, 'Untuk nomor yang WhatsApp-nya ada di HP ini.'), field('Nomor WhatsApp', ph), btn('Minta kode', async b => { b.textContent = 'Meminta kode…'; try { await post('session/code', { id, phone: ph.value }) } finally { b.textContent = 'Minta kode' } sig = ''; await draw() }, 'w')] : [el('p', { cls: 'mut' }, 'Untuk nomor yang WhatsApp-nya ada di HP lain.'), btn('Tampilkan QR', async () => { await post('session/qr', { id }); await draw() }, 'w')])
    else body.push(s.status !== 'connected' && btn('Sambung ulang', async () => { await post('session/reconnect', { id }); await draw() }, 'w'), btn('Putuskan dari WhatsApp', async () => { if (await ask('Putuskan nomor ini?', 'Anda perlu menautkan ulang untuk memakainya lagi.', 'Putuskan')) { await post('session/logout', { id }); await draw() } }, 'bad'))
    if (document.activeElement === ph && s.status === 'logged_out' && c.main.contains(ph)) return
    c.set(el('div', { cls: 'pad stack' }, h, body, el('hr', { style: 'width:100%;border:0;border-top:1px solid var(--line)' }), btn('Hapus nomor', async () => { if (await ask(`Hapus ${s.name}?`, 'Aturan, jadwal, broadcast, dan API key nomor ini ikut dihapus. Riwayat pesan tetap ada.', 'Hapus')) { await post('session/delete', { id }); back() } }, 'bad')))
  }
  await draw(); return draw
}
async function apiPage(c) {
  c.title('API dan webhook'); await loadSessions(); const s = await get('settings'), base = `http://127.0.0.1:${s.port}/api/v1`
  const keys = el('div'), kn = inp('', { placeholder: 'Misalnya: bq-alert' }), ks = sessPick(), kr = toggle(true, 'Boleh membaca pesan'), made = el('div')
  const drawK = async () => { const k = await get('keys'); keys.replaceChildren(...k.map(x => el('div', { cls: 'row', style: 'padding:8px 0' }, el('div', { cls: 'g' }, el('b', { cls: 't' }, x.name), el('div', { cls: 'xs mut' }, `${x.session}, ${x.can_read ? 'kirim dan baca' : 'kirim saja'}, dipakai ${x.uses} kali${x.last_used ? ', terakhir ' + when(x.last_used) : ''}`)), btn('Cabut', async () => { if (await ask(`Cabut ${x.name}?`, 'Aplikasi yang memakai key ini tidak bisa mengirim lagi.', 'Cabut')) { await post('key/delete', { id: x.id }); await drawK() } }, 'bad')))) }; await drawK()
  const url = inp(s.webhook_url, { type: 'url', placeholder: 'http://127.0.0.1:5678/webhook/wa' }), on = toggle(s.webhook_on, 'Webhook aktif')
  c.set(el('div', { cls: 'pad stack', style: 'gap:26px' }, el('section', { cls: 'stack', style: 'gap:8px' }, el('h2', {}, 'Alamat API'), el('pre', {}, `Kirim  POST ${base}/gateway/send\nTarik  GET  ${base}/gateway/messages\nStatus GET  ${base}/health`), btn('Salin contoh perintah', () => copy(`curl -X POST ${base}/gateway/send -H "X-API-Key: API_KEY" -H "Content-Type: application/json" -d '{"to":"08123456789","text":"Tes"}'`), 'txt')),
    el('section', { cls: 'stack', style: 'gap:12px' }, el('h2', {}, 'API key'), keys, made, sessCache.length ? [field('Nama key baru', kn), field('Untuk nomor', ks), swRow('Boleh membaca pesan', 'Kalau mati, key hanya bisa mengirim', kr), btn('Buat API key', async () => { const r = await post('key', { name: kn.value, session_id: ks.value, can_read: kr.input.checked }); kn.value = ''; made.replaceChildren(el('div', { cls: 'stack', style: 'gap:8px' }, el('b', {}, 'Simpan sekarang, key ini hanya tampil sekali'), el('pre', {}, r.key), btn('Salin key', () => copy(r.key), 'sub w'))); await drawK() }, 'sub w')] : el('p', { cls: 'mut' }, 'Tambahkan nomor WhatsApp dulu.')),
    el('section', { cls: 'stack', style: 'gap:12px' }, el('h2', {}, 'Webhook pesan masuk'), swRow('Teruskan pesan masuk', 'Setiap pesan dikirim ke alamat di bawah', on), field('Alamat tujuan', url, 'Kalau gagal, dicoba lagi 3 kali'), s.webhook_secret && el('div', {}, el('span', { cls: 'lbl' }, 'Kunci tanda tangan'), el('div', { cls: 'xs mut' }, 'X-Signature = sha256 HMAC dari X-Timestamp, titik, lalu isi'), btn('Salin kunci', () => copy(s.webhook_secret), 'txt')), el('div', { cls: 'btns' }, btn('Kirim tes', async () => toast((await post('webhook/test')).detail), 'sub'), btn('Simpan', async () => { await post('settings', { webhook_url: url.value, webhook_on: on.input.checked }); toast('Tersimpan'); show() }))),
    el('section', { cls: 'stack', style: 'gap:8px' }, el('h2', {}, 'Mode LAN'), swRow('Izinkan perangkat lain di Wi-Fi yang sama', `Lewat port ${s.lan_port}. Isinya tidak terenkripsi, jadi nyalakan hanya di jaringan yang dipercaya.`, toggle(s.lan, 'Mode LAN', async v => { if (v && !await ask('Nyalakan mode LAN?', 'API key dan isi pesan dikirim tanpa enkripsi di jaringan Wi-Fi.', 'Nyalakan')) throw Object.assign(new Error(), { quiet: true }); await post('settings', { lan: v }) })))))
}
async function aiPage(c) {
  c.title('AI'); let s = await get('settings'), models = s.models.map(m => m.name); const state = () => Object.fromEntries(s.models.map(m => [m.name, m]))
  const on = toggle(s.ai_on, 'AI aktif'), prov = pick(s.ai_provider, [['gemini', 'Google Gemini'], ['openai', 'Lainnya (kompatibel OpenAI)']], { onchange: () => { baseF.hidden = prov.value === 'gemini' } }), base = inp(s.ai_base), baseF = field('Alamat API', base), key = inp('', { type: 'password', placeholder: s.ai_key_set ? 'Sudah tersimpan. Isi untuk mengganti.' : 'Tempel API key' }), prompt = el('textarea', { rows: 5, value: s.ai_prompt }), mask = toggle(s.ai_mask, 'Samarkan data'), appr = toggle(s.ai_approval, 'Minta persetujuan'), list = el('div'), nm = inp('', { placeholder: 'Nama model', 'aria-label': 'Nama model', autocapitalize: 'none' }); baseF.hidden = s.ai_provider === 'gemini'
  const draw = () => list.replaceChildren(...models.map((m, i) => { const x = state()[m]; return el('div', { cls: 'row', style: 'padding:6px 0' }, el('b', { cls: 'mut' }, i + 1), el('div', { cls: 'g' }, el('b', { cls: 't', style: 'font-size:15px' }, m), el('span', { cls: 'xs ' + (x?.until ? 'err' : 'mut') }, x?.until ? `${x.why}, dicoba lagi ${full(x.until)}` : 'Siap')), i > 0 && el('button', { type: 'button', cls: 'ico s', 'aria-label': 'Naikkan ' + m, onclick: () => { models.splice(i - 1, 0, models.splice(i, 1)[0]); draw() } }, icon('up', 20)), el('button', { type: 'button', cls: 'ico', 'aria-label': 'Hapus ' + m, onclick: () => { models.splice(i, 1); draw() } }, icon('x', 20))) })); draw()
  const save = async () => { await post('settings', { ai_on: on.input.checked, ai_provider: prov.value, ...(prov.value === 'openai' && { ai_base: base.value }), ai_models: models, ai_prompt: prompt.value, ai_mask: mask.input.checked, ai_approval: appr.input.checked, ...(key.value && { ai_key: key.value }) }); key.value = ''; s = await get('settings') }
  c.set(el('div', { cls: 'pad stack' }, swRow('Nyalakan AI', 'Untuk tombol AI di chat dan aturan "Dibalas AI"', on), field('Penyedia', prov), baseF, field('API key', key, 'Tersimpan terenkripsi di HP ini'), el('section', {}, el('h2', {}, 'Urutan model'), el('p', { cls: 'xs mut' }, 'Kalau satu model kena limit, otomatis pindah ke model berikutnya.'), list, el('div', { cls: 'line', style: 'margin-top:8px' }, nm, btn('Tambah', () => { const v = nm.value.trim(); if (v && !models.includes(v)) models.push(v); nm.value = ''; draw() }, 'sub'))), field('Instruksi untuk AI', prompt),
    swRow('Samarkan data', 'Nomor, email, nominal, dan nama kontak sebelum dikirim. Tidak menjamin semuanya tertangkap.', mask), swRow('Minta persetujuan saya', 'AI membuat draf, saya yang menekan Kirim', appr), el('p', { cls: 'sm wait' }, 'Di tier gratis Gemini, isi chat bisa dipakai Google untuk mengembangkan produknya. Jangan pakai untuk data kantor atau pelanggan.'), s.ai_key_set && btn('Hapus API key', async () => { if (await ask('Hapus API key?', 'Fitur AI akan dimatikan.', 'Hapus')) { await post('ai/clear'); show() } }, 'bad')))
  c.foot.hidden = false; c.foot.className = 'foot'; c.foot.append(el('div', { cls: 'btns' }, btn('Simpan dan tes', async () => { await save(); try { toast('Berhasil, dijawab ' + (await post('ai/test')).model) } finally { s = await get('settings'); draw() } }, 'sub'), btn('Simpan', async () => { await save(); toast('Tersimpan'); draw() })))
}
async function limits(c) {
  c.title('Jeda, batas, riwayat'); const s = await get('settings'), F = [['gap_min', 'Jeda minimum antar pesan (detik)'], ['gap_max', 'Jeda maksimum antar pesan (detik)', 'Berlaku untuk semua kiriman dari satu nomor'], ['broadcast_daily', 'Batas pesan broadcast per hari'], ['reply_per_hour', 'Batas balasan otomatis per orang per jam', 'Mencegah balas-membalas dengan bot lain'], ['queue_ttl_h', 'Batas waktu di antrean (jam)', 'Pesan yang lebih lama dianggap gagal'], ['retention_days', 'Hapus riwayat setelah (hari)', 'Isi 0 untuk menyimpan selamanya']].map(([k, t, n]) => { const i = inp(s[k], { type: 'number', step: 'any' }); return { k, i, f: field(t, i, n) } }), g = toggle(s.save_groups, 'Simpan pesan grup')
  c.set(el('div', { cls: 'pad stack' }, F.map(x => x.f), swRow('Simpan pesan grup', 'Pesan grup ikut tampil di Chat. Tidak dibalas otomatis.', g), btn('Ekspor semua pesan (CSV)', async () => { if (await ask('Ekspor pesan?', 'File berisi nomor dan isi chat tanpa enkripsi.', 'Ekspor', false)) saveFile(`pesan-gateway-${stamp()}.csv`, 'text/csv', '\ufeff' + (await get('export/messages')).text) }, 'txt'), btn('Hapus semua riwayat pesan', async () => { if (await ask('Hapus semua riwayat pesan?', 'Semua chat di aplikasi ini dihapus dan tidak bisa dikembalikan. Chat di WhatsApp Anda tidak terpengaruh. Pesan yang masih antre, draf, dan broadcast hari ini tetap disimpan.', 'Hapus')) toast(`${(await post('messages/clear')).deleted} pesan dihapus`) }, 'bad'))); saveBar(c, () => post('settings', { ...Object.fromEntries(F.map(x => [x.k, x.i.value])), save_groups: g.input.checked }))
}
async function batteryPage(c) {
  c.title('Baterai'); const s = await get('battery'), A = admin(), top = el('div', { cls: 'card' }), perm = el('div', { cls: 'stack', style: 'gap:10px' })
  const slide = (v, min, max, label) => { const o = el('b', { style: 'font-size:20px' }, v + '%'), i = el('input', { type: 'range', min, max, step: 1, value: v, 'aria-label': label, disabled: !A, oninput: () => { o.textContent = i.value + '%'; tie(i) } }); return { i, o, box: el('div', {}, el('div', { cls: 'between' }, el('span', { style: 'font-weight:500' }, label), o), i) } }
  const stop = slide(s.bat_stop, 5, 90, 'Jeda kalau baterai sampai'), res = slide(s.bat_resume, 6, 100, 'Lanjut lagi mulai')
  // Batas lanjut selalu di atas batas jeda
  function tie(moved) { if (Number(res.i.value) <= Number(stop.i.value)) { if (moved === stop.i) res.i.value = Number(stop.i.value) + 1; else stop.i.value = Number(res.i.value) - 1; stop.o.textContent = stop.i.value + '%'; res.o.textContent = res.i.value + '%' } }
  const box = el('div', { cls: 'stack', hidden: !s.bat_on }, stop.box, res.box), on = toggle(s.bat_on, 'Jeda saat baterai rendah'), ch = toggle(s.bat_charge_only, 'Hanya jalan saat dicas'); on.input.addEventListener('change', () => { box.hidden = !on.input.checked }); if (!A) on.input.disabled = ch.input.disabled = true
  c.set(el('div', { cls: 'pad stack', style: 'gap:24px' }, top, el('section', { cls: 'stack' }, el('h2', {}, 'Batas baterai'), swRow('Jeda saat baterai rendah', 'Berdasarkan persentase baterai HP', on), box, swRow('Hanya jalan saat dicas', 'Gateway dijeda begitu charger dicabut', ch), el('p', { cls: 'sm mut' }, 'Saat dijeda, sambungan WhatsApp diputus sementara. Pesan keluar tetap di antrean, dan pesan masuk diterima setelah gateway lanjut lagi. Kalau sedang dicas, gateway selalu jalan.')), el('section', { cls: 'stack' }, el('h2', {}, 'Izin baterai Android'), perm)))
  if (A) { c.foot.hidden = false; c.foot.className = 'foot'; c.foot.append(btn('Simpan', async () => { await post('settings', { bat_on: on.input.checked, bat_stop: stop.i.value, bat_resume: res.i.value, bat_charge_only: ch.input.checked }); toast('Tersimpan'); await draw() }, 'w')) }
  let last = null
  const draw = async () => {
    const b = await get('battery'); top.replaceChildren(el('div', { style: 'font-size:28px;font-weight:700' }, b.level == null ? 'Membaca baterai…' : b.level + '%'), el('div', { cls: 'sm' }, [b.charging ? 'Sedang dicas' : 'Tidak dicas', b.paused ? 'gateway dijeda' : 'gateway jalan'].join(', ')), ...(b.why ? [el('div', { cls: 'sm', style: 'margin-top:6px' }, b.why)] : []))
    const ok = HP ? HP.batteryOk() : true; if (ok === last) return; last = ok
    perm.replaceChildren(el('div', {}, el('b', { cls: ok ? 'ok' : 'err' }, ok ? 'Tidak dibatasi' : 'Dibatasi'), el('p', { cls: 'sm mut' }, ok ? 'Android tidak menghentikan server di latar belakang.' : 'Android bisa menghentikan server saat layar mati.')), ...(HP ? [ok ? '' : btn('Izinkan jalan di latar belakang', () => HP.battery(), 'w'), btn('Ubah di setelan HP', () => HP.batterySettings(), 'sub w')] : []))
  }
  await draw(); return draw
}
async function security(c) {
  c.title('Kata sandi dan sidik jari'); const m = await get('me'); me = { ...me, ...m }; const o = inp('', { type: 'password' }), p = inp('', { type: 'password', autocomplete: 'new-password' }), p2 = inp('', { type: 'password', autocomplete: 'new-password' })
  c.set(el('div', { cls: 'pad stack', style: 'gap:22px' }, HP?.hasLock() ? swRow('Buka dengan sidik jari', 'Siapa pun yang bisa membuka kunci HP ini bisa masuk sebagai Anda', toggle(m.device, 'Buka dengan sidik jari', async v => { await post('device', { on: v }) })) : el('p', { cls: 'sm mut' }, 'Pasang kunci layar di HP untuk memakai sidik jari.'),
    HP?.secure && swRow('Blokir screenshot', 'Layar aplikasi ini tidak bisa difoto atau direkam, termasuk oleh Anda', toggle(HP.isSecure(), 'Blokir screenshot', async v => HP.secure(v))),
    admin() && field('Kunci otomatis', pick(m.autolock, [[1, 'Setelah 1 menit'], [5, 'Setelah 5 menit'], [15, 'Setelah 15 menit'], [60, 'Setelah 1 jam'], [0, 'Tidak pernah']], { onchange: async e => { try { await post('settings', { autolock_min: e.target.value }); me.autolock = Number(e.target.value); toast('Tersimpan') } catch (x) { oops(x) } } }), 'Server tetap jalan saat aplikasi terkunci'),
    el('section', { cls: 'stack' }, el('h2', {}, 'Ganti kata sandi'), !m.via_device && field('Kata sandi lama', o), field('Kata sandi baru', p, 'Minimal 8 karakter'), field('Ulangi kata sandi baru', p2), btn('Ganti kata sandi', async () => { if (p.value !== p2.value) return toast('Kata sandi tidak sama'); await post('password', { old: o.value, password: p.value }); o.value = p.value = p2.value = ''; toast('Kata sandi diganti') }, 'w'))))
}
async function users(c) {
  c.title('Pengguna'); const u = await get('users'), n = inp('', { autocapitalize: 'none' }), p = inp('', { type: 'password', autocomplete: 'new-password' }), r = pick('operator', [['operator', 'Operator'], ['admin', 'Admin']])
  c.set(u.map(x => el('div', { cls: 'row' }, el('div', { cls: 'g' }, el('b', {}, x.username), el('div', { cls: 'sm mut' }, x.role === 'admin' ? 'Admin' : 'Operator')), x.username !== me.username && btn('Hapus', async () => { if (await ask(`Hapus ${x.username}?`, 'Pengguna ini langsung keluar.', 'Hapus')) { await post('user/delete', { id: x.id }); show() } }, 'bad'))), el('div', { cls: 'pad stack' }, el('h2', {}, 'Tambah pengguna'), field('Nama pengguna', n), field('Kata sandi', p, 'Minimal 8 karakter'), field('Peran', r, 'Operator bisa chat dan mengelola kontak. Broadcast dari operator perlu persetujuan admin.'), btn('Tambah pengguna', async () => { await post('user', { username: n.value, password: p.value, role: r.value }); toast('Pengguna ditambahkan'); show() }, 'w')))
}
async function backup(c) {
  c.title('Cadangkan dan pulihkan'); const p = inp('', { type: 'password', autocomplete: 'new-password' }), p2 = inp('', { type: 'password' }), t = el('textarea', { rows: 3, placeholder: 'Isi file cadangan' }); window.onFile = s => { t.value = s; toast('File terbaca') }
  c.set(el('div', { cls: 'pad stack', style: 'gap:26px' }, el('section', { cls: 'stack' }, el('h2', {}, 'Buat cadangan'), el('p', { cls: 'sm mut' }, 'Berisi kontak, template, aturan, jadwal, dan pengaturan. Sesi WhatsApp, akun, API key, dan riwayat pesan tidak ikut.'), field('Kata sandi cadangan', p, 'Dibutuhkan untuk memulihkan. Tidak bisa dilihat lagi.'), btn('Simpan cadangan', async () => { saveFile(`cadangan-gateway-${stamp()}.json`, 'application/json', (await post('backup', { password: p.value })).text) }, 'w')), el('section', { cls: 'stack' }, el('h2', {}, 'Pulihkan'), HP && btn('Pilih file cadangan', () => HP.openFile(), 'sub w'), t, field('Kata sandi cadangan', p2), btn('Pulihkan', async () => { if (!await ask('Pulihkan cadangan?', 'Kontak, template, aturan, dan jadwal yang ada sekarang diganti.', 'Pulihkan')) return; const r = await post('restore', { text: t.value, password: p2.value }); toast(r.schedules_skipped ? 'Dipulihkan. Jadwal dilewati karena belum ada nomor.' : r.schedules_off ? 'Dipulihkan. Nyalakan lagi jadwalnya satu per satu.' : 'Dipulihkan') }, 'w'))))
}
window.saved = ok => toast(ok ? 'File tersimpan' : 'File tidak tersimpan')
loginPage()
