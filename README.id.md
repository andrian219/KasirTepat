<p align="center"><a href="README.md">English</a> | <a href="README.id.md">Bahasa Indonesia</a></p>

<p align="center">
  <img src="docs/logo.svg" alt="Logo KasirTepat" width="140">
</p>

# KasirTepat

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/Lisensi-MIT-blue.svg" alt="Lisensi MIT"></a>
</p>

<p align="center">
  <a href="https://kasir.riellabs.web.id"><img src="https://img.shields.io/badge/Buka_Aplikasi-Langsung-1DB954?style=for-the-badge" alt="Buka aplikasi" height="40"></a>
</p>

KasirTepat adalah aplikasi kasir (point of sale) berbasis web untuk toko kecil. Aplikasi ini berjalan sepenuhnya di Cloudflare: halaman statis di Pages, API di Worker, dan data di D1 (SQLite). Aplikasi dapat digunakan langsung dari peramban telepon genggam tanpa pemasangan.

Alamat langsung: https://kasir.riellabs.web.id

## Fitur

- **Masuk dengan akun** dalam dua peran, yaitu Kasir dan Pemilik, dilengkapi kode pemulihan sekali pakai apabila Pemilik lupa kata sandi.
- **Penjualan luring** — transaksi tersimpan di perangkat dan tersinkron secara otomatis ketika koneksi internet kembali; stok berkurang secara otomatis, dan transaksi yang dibatalkan mengembalikan stok.
- **Kode batang (barcode)** — pemindaian menggunakan kamera telepon genggam, atau pemindai USB/Bluetooth yang berfungsi sebagai papan ketik (mode HID).
- **Struk PDF** dibuat di dalam aplikasi tanpa pustaka luar, kemudian dibagikan sebagai berkas melalui WhatsApp.
- **Struk melalui email** — pemilik mendaftarkan alamat email pengirim tokonya sendiri (layanan Brevo, kunci API milik toko, tersimpan di server) dan pembeli menerima struk PDF langsung di kotak masuknya.
- **QRIS** — foto kode QRIS milik toko diunggah dari Pengaturan dan ditampilkan di layar pembayaran; pembayaran dikonfirmasi secara manual oleh kasir.
- **Rekap penjualan** per hari untuk Pemilik, serta pengelolaan akun pengguna dari dalam aplikasi.

## Isi Repositori

- `situs/index.html` — seluruh aplikasi kasir (satu berkas).
- `worker.js` — API Worker `kasir-api` (rute `kasir.riellabs.web.id/api*`).
- `buat_db.py` — skema basis data D1 (barang, transaksi, detail, pengaturan, akun, sesi).
- `deploy_kasir.py` — skrip penerapan Worker.
- `kasir-config.contoh.json` — contoh berkas konfigurasi (ID basis data D1).

## Catatan

Tidak ada rahasia di repositori ini. Garam kata sandi merupakan *secret* di Cloudflare Worker, dan kunci API Brevo disimpan di basis data lalu diatur dari halaman Pengaturan aplikasi. Keduanya tidak pernah dimasukkan ke dalam kode.

## Lisensi

Proyek ini dilisensikan di bawah Lisensi MIT. Lihat berkas [LICENSE](LICENSE) untuk keterangan lengkap.

## Dukung

<p align="center"><a href="https://trakteer.id/riel283"><img src="https://img.shields.io/badge/Dukung_di-Trakteer-BF1E2E?style=for-the-badge" alt="Dukung di Trakteer" height="40"></a></p>
