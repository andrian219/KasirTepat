# KasirTepat

Aplikasi kasir (point of sale) berbasis web untuk toko kecil. Berjalan
sepenuhnya di Cloudflare: halaman statis di Pages, API di Worker, data di
D1 (SQLite). Dipakai langsung dari browser HP — tanpa instalasi.

Live: https://kasir.riellabs.web.id

## Fitur

- **Login akun** dengan dua peran: Kasir dan Pemilik, plus kode pemulihan
  sekali pakai bila Pemilik lupa kata sandi.
- **Penjualan offline** — transaksi tersimpan di perangkat dan tersinkron
  sendiri saat internet kembali; stok berkurang otomatis, transaksi yang
  dibatalkan mengembalikan stok.
- **Barcode** — pindai memakai kamera HP, atau scanner USB/Bluetooth yang
  berjalan sebagai keyboard (mode HID).
- **Struk PDF** dibuat di dalam aplikasi tanpa pustaka luar, lalu dibagikan
  sebagai berkas lewat WhatsApp.
- **Struk via email** — pemilik mendaftarkan email pengirim tokonya sendiri
  (layanan Brevo, kunci API milik toko, tersimpan di server) dan pembeli
  menerima struk PDF langsung di inbox-nya.
- **QRIS** — foto kode QRIS milik toko diunggah dari Pengaturan dan tampil
  di layar pembayaran; pembayaran dikonfirmasi manual oleh kasir.
- **Rekap penjualan** per hari untuk Pemilik, dan pengelolaan akun
  pengguna dari dalam aplikasi.

## Isi repo

- `situs/index.html` — seluruh aplikasi kasir (satu berkas).
- `worker.js` — API Worker `kasir-api` (rute `kasir.riellabs.web.id/api*`).
- `buat_db.py` — skema database D1 (barang, transaksi, detail, pengaturan,
  akun, sesi).
- `deploy_kasir.py` — skrip deploy Worker.
- `kasir-config.contoh.json` — contoh berkas konfigurasi (ID database D1).

## Catatan

Tidak ada rahasia di repo ini. Garam kata sandi adalah *secret* di
Cloudflare Worker, dan kunci API Brevo disimpan di database lalu diatur
dari halaman Pengaturan aplikasi — keduanya tidak pernah masuk ke kode.
