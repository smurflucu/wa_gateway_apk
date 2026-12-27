# Gateway WA

Balas chat WhatsApp otomatis dari HP Android sendiri. Mesin, database, API, dan tampilannya ada di dalam satu APK, jadi tidak perlu server atau komputer.

> **Tidak resmi.** Aplikasi ini tidak terkait dengan WhatsApp dan melanggar ketentuannya. Nomor bisa diblokir. Pakai nomor kedua, dan kirim broadcast hanya ke orang yang mau menerimanya.

**[Unduh APK versi terbaru](https://github.com/smurflucu/wa_gateway_apk/releases/latest)** · [Catatan perubahan](CHANGELOG.md)

![Beranda, daftar chat, dan pengaturan (data contoh)](docs/tampilan.png)

## Fitur

- **Balasan otomatis** berdasarkan kata kunci dan jam, dengan teks atau gambar. Hanya untuk chat pribadi, bukan grup.
- **Balasan AI** lewat Gemini atau layanan yang kompatibel dengan OpenAI, memakai API key sendiri. Kalau satu model kena limit, pindah ke model berikutnya. Bisa diatur supaya disetujui dulu sebelum terkirim.
- **Kirim pesan, jadwal, dan broadcast**, dengan teks atau gambar, jeda acak, dan batas harian.
- **Beberapa nomor**, kontak, template, dan log.
- **Admin dan operator.** Broadcast dari operator perlu persetujuan admin.
- **Hemat baterai:** jeda otomatis di persentase tertentu, atau hanya jalan saat dicas.
- **API lokal dan webhook** untuk dihubungkan ke aplikasi lain.
- **Cadangan** berkata sandi untuk kontak, template, aturan, jadwal, dan pengaturan.

## Memasang

Butuh HP arm64 dengan Android 7 ke atas.

1. Unduh file `.apk` dari [Releases](https://github.com/smurflucu/wa_gateway_apk/releases/latest).
2. Buka filenya, lalu izinkan pemasangan. Android bisa menampilkan peringatan karena aplikasinya dari luar Play Store.
3. Buat akun admin. Akun ini hanya tersimpan di HP.
4. Tautkan nomor dengan kode atau QR, lewat **Perangkat tertaut** di WhatsApp.
5. Buka **Atur**, lalu izinkan aplikasi jalan di latar belakang supaya tidak dihentikan Android.

Pasang update di atas versi lama. Jangan di-uninstall, karena data dan kuncinya ikut terhapus.

## Batasan

- Satu gambar per pesan. Video dan dokumen belum bisa dikirim.
- Kirim lewat API baru teks.
- Riwayat chat dan gambar tidak ikut di file cadangan.
- HP harus menyala dan terhubung ke internet.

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

## Susunan

| Bagian | Isi |
|---|---|
| `app/src` | Server Node: sesi WhatsApp (Baileys), antrean, auto-reply, jadwal, broadcast, AI, webhook, API |
| `app/ui` | Tampilan |
| `java`, `native` | Aplikasi Android dan jembatan ke Node.js 18 |
| `test` | `run.mjs` uji otomatis, `demo.mjs` server contoh; keduanya memakai WhatsApp tiruan |

## Membangun

Ubuntu dengan Node, JDK, clang, lld, dan `aapt apksigner zipalign dalvik-exchange android-sdk-platform-23`. Taruh `signing.jks` dan `signing.pass` di folder ini (jangan di-commit), lalu:

    bash build.sh

Uji: `node -r ./test/noicu.cjs --experimental-global-webcrypto test/run.mjs` memakai Node 18.

## Lisensi

Belum ditentukan. Kode boleh dilihat, tapi belum ada izin untuk dipakai ulang atau disebarkan.
