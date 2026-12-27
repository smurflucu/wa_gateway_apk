# Gateway WA

Gateway WhatsApp yang jalan sepenuhnya di satu HP Android (arm64, Android 7 ke atas): mesin, database, API, dan tampilan ada di dalam APK.

> Aplikasi ini tidak resmi, tidak terkait dengan WhatsApp, dan melanggar ketentuannya. Nomor bisa diblokir.

## Susunan

| Bagian | Isi |
|---|---|
| `app/src` | Server Node: sesi WhatsApp (Baileys), antrean, auto-reply, jadwal, broadcast, AI, webhook, API |
| `app/ui` | Tampilan |
| `java`, `native` | Aplikasi Android dan jembatan ke Node.js 18 |
| `test` | `run.mjs` uji otomatis, `demo.mjs` server contoh; keduanya memakai WhatsApp tiruan |

## Enkripsi

Seluruh database (chat, nomor, kontak, aturan, log) dienkripsi AES-256-XTS per blok, gambar dengan AES-256-GCM. Kuncinya acak per HP dan dijaga Android Keystore, jadi file data tidak bisa dibuka di perangkat lain. Kalau kunci hilang (misalnya aplikasi di-uninstall), data hanya kembali dari file cadangan. File ekspor CSV tidak terenkripsi.

## Keamanan

- Server hanya mendengarkan di `127.0.0.1`. Mode LAN mati dari awal dan hanya melayani API dari alamat jaringan lokal, tanpa enkripsi.
- Kode Android memastikan identitas server (HMAC) sebelum mengirim token, jadi aplikasi lain yang menempati port yang sama tidak bisa menyamar.
- Webhook ke internet wajib `https://`.
- Balasan AI yang berisi tautan di luar instruksi ditahan sebagai draf.
- Unduh APK hanya dari halaman Releases repo ini dan cocokkan SHA-256-nya.
- Node.js 18 yang tertanam sudah tidak mendapat pembaruan keamanan dari Node.js, karena versi untuk Android belum ada yang lebih baru. Karena itu jangan buka port ke internet.
- Menemukan celah? Jangan tulis di Issues publik. Laporkan lewat tab Security.

## API lokal

Alamat `http://127.0.0.1:8787/api/v1`, header `X-API-Key`. Mode LAN memakai port 8788.

- `POST /gateway/send` dengan `{"to":"0812...","text":"..."}`. Menunggu hasil sampai 30 detik, lalu menjawab `queued`.
- `GET /gateway/messages?since_id=&direction=in|out&limit=1-200`
- `GET /health` hanya menjawab `{"status":"ok"}`

Webhook: `X-Signature: sha256=HMAC_SHA256(kunci, X-Timestamp + "." + isi)`.

## Membangun

Ubuntu dengan Node, JDK, clang, lld, dan `aapt apksigner zipalign dalvik-exchange android-sdk-platform-23`. Taruh `signing.jks` dan `signing.pass` di folder ini (jangan di-commit), lalu:

    bash build.sh

Uji: `node -r ./test/noicu.cjs --experimental-global-webcrypto test/run.mjs` memakai Node 18.
