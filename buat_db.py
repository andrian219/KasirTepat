#!/usr/bin/env python3
"""Buat database D1 KasirTepat + skema tabelnya (sekali jalan).
Hasil (id database) disimpan ke kasir-config.json untuk skrip deploy."""
import json
import sys
import urllib.error
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request

ACC = "84b86097b8264dbf49c056c70a365bd5"
BASE = "https://api.cloudflare.com/client/v4"


def panggil(method, path, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    add_surrogate_to_request(req, "custom.cloudflare", allowed_hosts=["api.cloudflare.com"])
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read())
        except Exception:
            return {"success": False, "http_status": e.code}


def sql(db_id, perintah):
    r = panggil("POST", f"/accounts/{ACC}/d1/database/{db_id}/query", {"sql": perintah})
    if not r.get("success"):
        raise SystemExit(f"SQL gagal: {perintah[:60]}... -> {r.get('errors')}")
    return r


if __name__ == "__main__":
    daftar = panggil("GET", f"/accounts/{ACC}/d1/database")
    sudah = [d for d in (daftar.get("result") or []) if d.get("name") == "kasirtepat-db"]
    if sudah:
        db_id = sudah[0]["uuid"]
        print("database sudah ada:", db_id)
    else:
        r = panggil("POST", f"/accounts/{ACC}/d1/database", {"name": "kasirtepat-db"})
        if not r.get("success"):
            raise SystemExit(f"gagal buat database: {r.get('errors')}")
        db_id = r["result"]["uuid"]
        print("database dibuat:", db_id)

    skema = [
        """CREATE TABLE IF NOT EXISTS barang (
             kode TEXT PRIMARY KEY, nama TEXT NOT NULL,
             harga INTEGER NOT NULL DEFAULT 0, stok INTEGER NOT NULL DEFAULT 0,
             satuan TEXT DEFAULT 'pcs', kategori TEXT DEFAULT 'Umum')""",
        """CREATE TABLE IF NOT EXISTS transaksi (
             id TEXT PRIMARY KEY, local_id TEXT UNIQUE,
             waktu_iso TEXT, tanggal TEXT, waktu_tampil TEXT,
             total INTEGER NOT NULL DEFAULT 0, bayar INTEGER NOT NULL DEFAULT 0,
             kembali INTEGER NOT NULL DEFAULT 0,
             metode TEXT, kasir TEXT, status TEXT NOT NULL DEFAULT 'Selesai')""",
        """CREATE TABLE IF NOT EXISTS detail (
             id_transaksi TEXT NOT NULL, kode TEXT, nama TEXT,
             harga INTEGER NOT NULL DEFAULT 0, jumlah INTEGER NOT NULL DEFAULT 0,
             subtotal INTEGER NOT NULL DEFAULT 0)""",
        "CREATE INDEX IF NOT EXISTS idx_detail_trx ON detail(id_transaksi)",
        "CREATE INDEX IF NOT EXISTS idx_trx_tanggal ON transaksi(tanggal)",
        """CREATE TABLE IF NOT EXISTS pengaturan (
             kunci TEXT PRIMARY KEY, nilai TEXT)""",
        """CREATE TABLE IF NOT EXISTS akun (
             username TEXT PRIMARY KEY, nama TEXT NOT NULL,
             peran TEXT NOT NULL DEFAULT 'kasir', sandi_hash TEXT NOT NULL,
             aktif INTEGER NOT NULL DEFAULT 1)""",
        """CREATE TABLE IF NOT EXISTS sesi (
             token TEXT PRIMARY KEY, username TEXT NOT NULL,
             dibuat INTEGER NOT NULL, kedaluwarsa INTEGER NOT NULL)""",
    ]
    for perintah in skema:
        sql(db_id, perintah)
    print("skema: 4 tabel + 2 indeks OK")

    with open("kasir-config.json", "w") as f:
        json.dump({"db_id": db_id}, f, indent=2)
    print("kasir-config.json ditulis")
