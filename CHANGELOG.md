# Catatan perubahan

## 2.3.2

Perbaikan keamanan. Disarankan untuk semua pengguna.

- Aplikasi lain di HP tidak bisa lagi menyamar sebagai server Gateway WA
- File cadangan dari orang lain tidak bisa mengalihkan API key atau isi chat
- Webhook ke internet wajib `https://`
- Balasan AI yang berisi tautan asing ditahan sebagai draf
- Mode LAN hanya menerima perangkat di jaringan lokal, dan `GET /health` tidak lagi menampilkan status nomor
- Isi chat tidak tampil di daftar aplikasi terbaru (Android 13 ke atas), plus pilihan Blokir screenshot
- Peringatan untuk file APK yang dikirim lewat chat

## 2.3.1

- Seluruh database dienkripsi dengan kunci dari Android Keystore. Data lama dikonversi otomatis.

## 2.3.0

- Gambar untuk kirim manual, broadcast, balasan otomatis, dan jadwal
- Gambar masuk tampil di chat

## 2.2.0

- Versi pertama di repo ini
