<p align="center"><a href="README.md">English</a> | <a href="README.id.md">Bahasa Indonesia</a></p>

<p align="center">
  <img src="docs/logo.svg" alt="KasirTepat logo" width="140">
</p>

# KasirTepat

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License"></a>
</p>

<p align="center">
  <a href="https://kasir.riellabs.web.id"><img src="https://img.shields.io/badge/Open_App-Directly-1DB954?style=for-the-badge" alt="Open the application" height="40"></a>
</p>

KasirTepat is a web-based point-of-sale (cashier) application for small shops. It runs entirely on Cloudflare: static pages on Pages, the API on a Worker, and data in D1 (SQLite). The application can be used directly from a mobile phone browser without installation.

Direct address: https://kasir.riellabs.web.id

## Features

- **Account sign-in** in two roles, Cashier and Owner, complete with a one-time recovery code if the owner forgets the password.
- **Offline sales** — transactions are stored on the device and synchronise automatically when the internet connection is restored; stock decreases automatically, and cancelled transactions restore stock.
- **Barcodes** — scanning using the mobile phone camera, or a USB/Bluetooth scanner that works as a keyboard (HID mode).
- **PDF receipts** created within the application without external libraries, then shared as a file through WhatsApp.
- **Receipts by email** — the owner registers the shop's own sender email address (Brevo service, the shop's API key, stored on the server) and the buyer receives the PDF receipt directly in their inbox.
- **QRIS** — a photo of the shop's QRIS code is uploaded from Settings and displayed on the payment screen; payment is confirmed manually by the cashier.
- **Daily sales summaries** for the owner, as well as user account management from within the application.

## Repository Contents

- `situs/index.html` — the entire cashier application (one file).
- `worker.js` — the `kasir-api` Worker API (route `kasir.riellabs.web.id/api*`).
- `buat_db.py` — the D1 database schema (goods, transactions, details, settings, accounts, sessions).
- `deploy_kasir.py` — the Worker deployment script.
- `kasir-config.contoh.json` — an example configuration file (D1 database ID).

## Notes

There are no secrets in this repository. The password salt is a *secret* in the Cloudflare Worker, and the Brevo API key is stored in the database and configured from the application's Settings page. Neither is ever included in the code.

## License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for full details.

## Support

<p align="center"><a href="https://trakteer.id/riel283"><img src="https://img.shields.io/badge/Support_on-Trakteer-BF1E2E?style=for-the-badge" alt="Support on Trakteer" height="40"></a></p>
