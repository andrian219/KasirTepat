#!/usr/bin/env python3
"""Deploy Worker kasir-api + route kasir.riellabs.web.id/api*.
Garam PIN (KASIR_SALT) dibuat sekali pada deploy pertama; deploy berikutnya
memakai keep_bindings supaya garam — dan PIN yang bergantung padanya — utuh.
Pakai: python3 deploy_kasir.py [worker.js]"""
import json
import secrets
import sys
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request

ACC = "84b86097b8264dbf49c056c70a365bd5"
ZONE = "810cece71a56ec20b0a57f9467de8b1e"
BASE = "https://api.cloudflare.com/client/v4"
NAMA = "kasir-api"
POLA_ROUTE = "kasir.riellabs.web.id/api*"


def panggil(method, path, data=None, ctype="application/json"):
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", ctype)
    add_surrogate_to_request(req, "custom.cloudflare", allowed_hosts=["api.cloudflare.com"])
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read())
        except Exception:
            return {"success": False, "http_status": e.code}


def bindings_sekarang():
    r = panggil("GET", f"/accounts/{ACC}/workers/scripts/{NAMA}/settings")
    return (r.get("result") or {}).get("bindings") or []


if __name__ == "__main__":
    berkas = sys.argv[1] if len(sys.argv) > 1 else "worker.js"
    db_id = json.load(open("kasir-config.json"))["db_id"]
    kode = open(berkas, "rb").read()

    ada = bindings_sekarang()
    punya_garam = any(b.get("name") == "KASIR_SALT" for b in ada)
    bindings = [{"type": "d1", "name": "DB", "database_id": db_id}]
    metadata = {
        "main_module": "worker.js",
        "compatibility_date": "2024-11-01",
        "bindings": bindings,
    }
    if punya_garam:
        metadata["keep_bindings"] = ["secret_text"]
        print("garam PIN sudah ada — dipertahankan")
    else:
        bindings.append({"type": "secret_text", "name": "KASIR_SALT", "text": secrets.token_hex(16)})
        print("garam PIN baru dibuat (deploy pertama)")

    batas = "----batas" + uuid.uuid4().hex
    badan = b""

    def bagian(nm, ctype, isi, berkas_nm=None):
        global badan
        badan += ("--" + batas + "\r\n").encode()
        cd = 'Content-Disposition: form-data; name="' + nm + '"'
        if berkas_nm:
            cd += '; filename="' + berkas_nm + '"'
        badan += (cd + "\r\n").encode()
        badan += ("Content-Type: " + ctype + "\r\n\r\n").encode()
        badan += isi + b"\r\n"

    bagian("metadata", "application/json", json.dumps(metadata).encode())
    bagian("worker.js", "application/javascript+module", kode, berkas_nm="worker.js")
    badan += ("--" + batas + "--\r\n").encode()
    r = panggil("PUT", f"/accounts/{ACC}/workers/scripts/{NAMA}", badan,
                "multipart/form-data; boundary=" + batas)
    print("unggah worker:", r.get("success"), r.get("errors"))
    if not r.get("success"):
        raise SystemExit(1)
    sesudah = sorted((b.get("type"), b.get("name")) for b in bindings_sekarang())
    print("bindings sesudah:", sesudah)

    rute = panggil("GET", f"/zones/{ZONE}/workers/routes")
    pola = [x for x in (rute.get("result") or []) if x.get("pattern") == POLA_ROUTE]
    if pola:
        print("route sudah ada:", pola[0].get("script"))
    else:
        r2 = panggil("POST", f"/zones/{ZONE}/workers/routes",
                     json.dumps({"pattern": POLA_ROUTE, "script": NAMA}).encode())
        print("route dibuat:", r2.get("success"), (r2.get("result") or {}).get("id"), r2.get("errors"))
