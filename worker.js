// KasirTepat API — Worker Cloudflare + D1 (pengganti Apps Script, dibangun 2026-11-30).
// Satu alamat: POST https://kasir.riellabs.web.id/api  {action, ...}
// Semua jawaban POST selalu HTTP 200 JSON {success, ...} — pola yang sama
// seperti server lama, karena halaman membaca data.success lalu data.message.
// Masuk memakai AKUN (username + password): Kasir hanya melayani transaksi,
// Pemilik membuka semua menu. Password TIDAK disimpan polos: yang tersimpan
// hanya hash SHA-256 (garam rahasia KASIR_SALT + password). Sesudah masuk,
// halaman memegang token sesi (berlaku 30 hari) sebagai pengganti password.

const BAWAH = {
  namaToko: "",
  alamat: "",
  urlGambarQRIS: "",
  batasStokMenipis: "5",
  daftarKasir: '["Kasir 1","Kasir 2"]',
};
const UMUR_SESI = 30 * 24 * 60 * 60 * 1000; // 30 hari

function cors() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function json(isi) {
  return new Response(JSON.stringify(isi), {
    status: 200,
    headers: { "Content-Type": "application/json", ...cors() },
  });
}

function gagal(message) {
  return { success: false, message };
}

async function hashSandi(env, sandi) {
  const bahan = new TextEncoder().encode((env.KASIR_SALT || "") + ":" + String(sandi));
  const ringkasan = await crypto.subtle.digest("SHA-256", bahan);
  return [...new Uint8Array(ringkasan)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function ambilPengaturan(env) {
  const { results } = await env.DB.prepare("SELECT kunci, nilai FROM pengaturan").all();
  const peta = {};
  for (const r of results) peta[r.kunci] = r.nilai;
  return peta;
}

// Isi pengaturan bawaan sekali saja (pertama kali server disentuh).
async function pastikanPengaturan(env) {
  const peta = await ambilPengaturan(env);
  const kurang = Object.keys(BAWAH).filter((k) => !(k in peta));
  if (kurang.length) {
    await env.DB.batch(
      kurang.map((k) =>
        env.DB.prepare("INSERT OR IGNORE INTO pengaturan (kunci, nilai) VALUES (?, ?)").bind(k, BAWAH[k])
      )
    );
    Object.assign(peta, BAWAH);
  }
  return peta;
}

// Ambil akun dari token sesi. Null bila token tidak ada / kedaluwarsa / akun nonaktif.
async function akunDariToken(env, token) {
  if (!token) return null;
  const baris = await env.DB.prepare(
    "SELECT a.username AS username, a.nama AS nama, a.peran AS peran, s.kedaluwarsa AS kedaluwarsa " +
    "FROM sesi s JOIN akun a ON a.username = s.username WHERE s.token = ? AND a.aktif = 1"
  ).bind(String(token)).first();
  if (!baris) return null;
  if (baris.kedaluwarsa < Date.now()) {
    await env.DB.prepare("DELETE FROM sesi WHERE token = ?").bind(String(token)).run();
    return null;
  }
  return baris;
}

// Gerbang menu pemilik. Mengembalikan pesan galat, atau null bila lolos.
async function wajibPemilik(env, body) {
  const akun = await akunDariToken(env, body.token);
  if (!akun) return "Sesi berakhir. Silakan masuk lagi.";
  if (akun.peran !== "pemilik") return "Menu ini khusus akun Pemilik.";
  return null;
}

function tanggalWIB(iso) {
  const d = iso ? new Date(iso) : new Date();
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d); // YYYY-MM-DD
}

function tampilWIB(iso) {
  const d = iso ? new Date(iso) : new Date();
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(d);
}

function angka(x) {
  return Math.round(Number(x) || 0);
}

// Simpan satu transaksi + kurangi stok. Aman dari kiriman ganda:
// localId yang sama tidak akan tersimpan dua kali (cukup kembalikan id lama).
async function simpanTransaksi(env, t) {
  if (!t || !Array.isArray(t.items) || t.items.length === 0) {
    throw new Error("Transaksi kosong.");
  }
  if (t.localId) {
    const lama = await env.DB.prepare("SELECT id, waktu_tampil FROM transaksi WHERE local_id = ?")
      .bind(String(t.localId)).first();
    if (lama) return { id: lama.id, waktu: lama.waktu_tampil, duplikat: true };
  }
  const tanggal = tanggalWIB(t.waktu);
  const hariIni = await env.DB.prepare("SELECT COUNT(*) AS n FROM transaksi WHERE tanggal = ?")
    .bind(tanggal).first();
  const nomor = String((hariIni ? hariIni.n : 0) + 1).padStart(3, "0");
  const id = "TRX-" + tanggal.replace(/-/g, "") + "-" + nomor;
  const tampil = tampilWIB(t.waktu);

  const langkah = [
    env.DB.prepare(
      "INSERT INTO transaksi (id, local_id, waktu_iso, tanggal, waktu_tampil, total, bayar, kembali, metode, kasir, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Selesai')"
    ).bind(id, t.localId ? String(t.localId) : null, t.waktu || new Date().toISOString(),
      tanggal, tampil, angka(t.total), angka(t.bayar), angka(t.kembali),
      String(t.metode || "Tunai"), String(t.kasir || "")),
  ];
  for (const it of t.items) {
    langkah.push(
      env.DB.prepare("INSERT INTO detail (id_transaksi, kode, nama, harga, jumlah, subtotal) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, String(it.kode || ""), String(it.nama || ""), angka(it.harga), angka(it.jumlah), angka(it.subtotal))
    );
    langkah.push(
      env.DB.prepare("UPDATE barang SET stok = MAX(0, stok - ?) WHERE kode = ?")
        .bind(angka(it.jumlah), String(it.kode || ""))
    );
  }
  await env.DB.batch(langkah);
  return { id, waktu: tampil, duplikat: false };
}

async function simpanPengaturanMap(env, pasangan) {
  await env.DB.batch(pasangan.map(([k, v]) =>
    env.DB.prepare("INSERT INTO pengaturan (kunci, nilai) VALUES (?, ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai").bind(k, String(v))
  ));
}

async function brevoPanggil(kunci, metode, jalur, isi) {
  let res;
  try {
    res = await fetch("https://api.brevo.com/v3" + jalur, {
      method: metode,
      headers: { "api-key": kunci, "content-type": "application/json", accept: "application/json" },
      body: isi ? JSON.stringify(isi) : undefined,
    });
  } catch (e) {
    return { ok: false, status: 0, data: { message: "Tidak dapat menghubungi Brevo." } };
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { ok: res.ok, status: res.status, data };
}

function ringkasGalatBrevo(hasil) {
  const d = hasil.data || {};
  return String(d.message || d.code || ("HTTP " + hasil.status)).slice(0, 160);
}

// Cek ke Brevo apakah email pengirim sudah aktif; simpan hasilnya.
async function sinkronStatusEmail(env, kunci, email) {
  const daftar = await brevoPanggil(kunci, "GET", "/senders", null);
  let aktif = false;
  if (daftar.ok && daftar.data && Array.isArray(daftar.data.senders)) {
    const ketemu = daftar.data.senders.find((s) => String(s.email || "").toLowerCase() === email.toLowerCase());
    aktif = !!(ketemu && ketemu.active);
  }
  await simpanPengaturanMap(env, [["emailPengirimStatus", aktif ? "aktif" : "menunggu"]]);
  return aktif;
}

function formatAngka(n) {
  return String(angka(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function formatRp(n) {
  return "Rp" + formatAngka(n);
}

// Penulis PDF struk di server — susunan sama persis dengan yang di halaman
// (80 mm, huruf Courier bawaan PDF), hasilnya string PDF siap di-base64.
function buatPdfStrukServer(t) {
  const LEBAR = 227, TEPI = 14, ISI = LEBAR - TEPI * 2;
  const baris = [];
  const pecah = (teks, ukuran) => {
    const maks = Math.max(4, Math.floor(ISI / (ukuran * 0.6)));
    const hasil = [];
    String(teks || "").split("\n").forEach((paragraf) => {
      let sisa = paragraf.trim();
      if (!sisa) { hasil.push(""); return; }
      while (sisa.length > maks) {
        let potong = sisa.lastIndexOf(" ", maks);
        if (potong < 1) potong = maks;
        hasil.push(sisa.slice(0, potong).trim());
        sisa = sisa.slice(potong).trim();
      }
      if (sisa) hasil.push(sisa);
    });
    return hasil.length ? hasil : [""];
  };
  const teksBaris = (teks, gaya) => {
    const g = Object.assign({ rata: "kiri", tebal: false, ukuran: 9 }, gaya || {});
    pecah(teks, g.ukuran).forEach((x) => baris.push({ jenis: "teks", teks: x, rata: g.rata, tebal: g.tebal, ukuran: g.ukuran }));
  };
  const pasangan = (kiri, kanan, tebal, ukuran) => baris.push({ jenis: "pasangan", kiri, kanan, tebal: !!tebal, ukuran: ukuran || 9 });
  const garis = () => baris.push({ jenis: "garis", ukuran: 9 });

  teksBaris(t.namaToko || "KasirTepat", { rata: "tengah", tebal: true, ukuran: 13 });
  if (t.alamat) teksBaris(t.alamat, { rata: "tengah" });
  garis();
  teksBaris("No: " + t.id);
  teksBaris("Waktu: " + t.waktu);
  teksBaris("Kasir: " + t.kasir);
  garis();
  (t.items || []).forEach((it) => {
    teksBaris(it.nama);
    pasangan("  " + it.jumlah + " x " + formatAngka(it.harga), formatRp(it.subtotal));
  });
  garis();
  pasangan("TOTAL", formatRp(t.total), true, 10);
  pasangan("Bayar (" + t.metode + ")", formatRp(t.bayar));
  pasangan("Kembali", formatRp(t.kembali));
  garis();
  teksBaris("Terima kasih", { rata: "tengah" });

  const tinggiBaris = (r) => (r.jenis === "garis" ? 7 : r.ukuran * 1.28 + 2);
  const TINGGI = 16 + baris.reduce((s, r) => s + tinggiBaris(r), 0) + 8;
  const bersih = (x) => String(x).replace(/[\\()]/g, "\\$&").replace(/[^\x20-\x7E]/g, "?");
  let isi = "";
  let y = 16;
  baris.forEach((r) => {
    if (r.jenis === "garis") {
      const yg = (TINGGI - y - 2).toFixed(1);
      isi += TEPI + " " + yg + " m " + (LEBAR - TEPI) + " " + yg + " l 0.5 w S\n";
    } else if (r.jenis === "pasangan") {
      const fon = r.tebal ? "F2" : "F1";
      const yp = (TINGGI - y - r.ukuran).toFixed(1);
      const xKanan = (LEBAR - TEPI - r.kanan.length * r.ukuran * 0.6).toFixed(1);
      isi += "BT /" + fon + " " + r.ukuran + " Tf " + TEPI + " " + yp + " Td (" + bersih(r.kiri) + ") Tj ET\n";
      isi += "BT /" + fon + " " + r.ukuran + " Tf " + xKanan + " " + yp + " Td (" + bersih(r.kanan) + ") Tj ET\n";
    } else {
      let x = TEPI;
      if (r.rata === "tengah") x = (LEBAR - r.teks.length * r.ukuran * 0.6) / 2;
      isi += "BT /" + (r.tebal ? "F2" : "F1") + " " + r.ukuran + " Tf " + x.toFixed(1) + " " + (TINGGI - y - r.ukuran).toFixed(1) + " Td (" + bersih(r.teks) + ") Tj ET\n";
    }
    y += tinggiBaris(r);
  });

  const objek = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + LEBAR + " " + TINGGI.toFixed(1) + "] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>",
    "<< /Length " + isi.length + " >>\nstream\n" + isi + "endstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>",
  ];
  let pdf = "%PDF-1.4\n";
  const ofset = [];
  objek.forEach((konten, i) => {
    ofset.push(pdf.length);
    pdf += (i + 1) + " 0 obj\n" + konten + "\nendobj\n";
  });
  const awalXref = pdf.length;
  pdf += "xref\n0 " + (objek.length + 1) + "\n0000000000 65535 f \n";
  ofset.forEach((o) => { pdf += String(o).padStart(10, "0") + " 00000 n \n"; });
  pdf += "trailer\n<< /Size " + (objek.length + 1) + " /Root 1 0 R >>\nstartxref\n" + awalXref + "\n%%EOF";
  return pdf;
}

const AKSI = {
  // ---------- Masuk / sesi ----------
  async login(env, body) {
    const username = String(body.username || "").trim().toLowerCase();
    const akun = await env.DB.prepare("SELECT * FROM akun WHERE username = ?").bind(username).first();
    if (!akun || !akun.aktif) return gagal("Username atau password salah.");
    if ((await hashSandi(env, body.password || "")) !== akun.sandi_hash) {
      return gagal("Username atau password salah.");
    }
    const tokenBytes = new Uint8Array(32);
    crypto.getRandomValues(tokenBytes);
    const token = [...tokenBytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    const kini = Date.now();
    await env.DB.prepare("INSERT INTO sesi (token, username, dibuat, kedaluwarsa) VALUES (?, ?, ?, ?)")
      .bind(token, username, kini, kini + UMUR_SESI).run();
    return { success: true, token, username, nama: akun.nama, peran: akun.peran };
  },

  async logout(env, body) {
    if (body.token) {
      await env.DB.prepare("DELETE FROM sesi WHERE token = ?").bind(String(body.token)).run();
    }
    return { success: true, message: "Sampai jumpa." };
  },

  async cekSesi(env, body) {
    const akun = await akunDariToken(env, body.token);
    if (!akun) return gagal("Sesi tidak ditemukan. Silakan masuk lagi.");
    return { success: true, username: akun.username, nama: akun.nama, peran: akun.peran };
  },

  // Penabur akun awal: HANYA bekerja selama tabel akun masih kosong.
  async semaiAkun(env, body) {
    const { results } = await env.DB.prepare("SELECT username FROM akun LIMIT 1").all();
    if (results.length) return gagal("Akun sudah ada. Penaburan ditolak.");
    const daftar = Array.isArray(body.akun) ? body.akun : [];
    if (!daftar.length) return gagal("Daftar akun kosong.");
    const langkah = [];
    for (const a of daftar) {
      langkah.push(
        env.DB.prepare("INSERT INTO akun (username, nama, peran, sandi_hash, aktif) VALUES (?, ?, ?, ?, 1)")
          .bind(String(a.username || "").trim().toLowerCase(), String(a.nama || ""),
            a.peran === "pemilik" ? "pemilik" : "kasir", await hashSandi(env, a.password || ""))
      );
    }
    await env.DB.batch(langkah);
    return { success: true, message: daftar.length + " akun awal dibuat." };
  },

  // ---------- Kelola akun (pemilik) ----------
  async daftarAkun(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const { results } = await env.DB.prepare(
      "SELECT username, nama, peran, aktif FROM akun ORDER BY peran DESC, username"
    ).all();
    return { success: true, akun: results };
  },

  async simpanAkun(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const saya = await akunDariToken(env, body.token);
    const username = String(body.username || "").trim().toLowerCase();
    const nama = String(body.nama || "").trim();
    const peran = body.peran === "pemilik" ? "pemilik" : "kasir";
    const aktif = body.aktif ? 1 : 0;
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) return gagal("Username 3-30 huruf/angka, tanpa spasi.");
    if (!nama) return gagal("Nama tampil wajib diisi.");
    if (username === saya.username && (!aktif || peran !== "pemilik")) {
      return gagal("Akunmu sendiri tidak bisa dinonaktifkan atau diturunkan perannya.");
    }
    const sandiBaru = String(body.passwordBaru || "");
    if (sandiBaru && sandiBaru.length < 4) return gagal("Password minimal 4 karakter.");
    const ada = await env.DB.prepare("SELECT username FROM akun WHERE username = ?").bind(username).first();
    if (!ada && !sandiBaru) return gagal("Akun baru wajib diberi password.");
    if (ada) {
      await env.DB.prepare("UPDATE akun SET nama = ?, peran = ?, aktif = ? WHERE username = ?")
        .bind(nama, peran, aktif, username).run();
    } else {
      await env.DB.prepare("INSERT INTO akun (username, nama, peran, sandi_hash, aktif) VALUES (?, ?, ?, '', ?)")
        .bind(username, nama, peran, aktif).run();
    }
    if (sandiBaru || !aktif) {
      // Password diganti atau akun dimatikan: akhiri semua sesi akun itu.
      if (sandiBaru) {
        await env.DB.prepare("UPDATE akun SET sandi_hash = ? WHERE username = ?")
          .bind(await hashSandi(env, sandiBaru), username).run();
      }
      await env.DB.prepare("DELETE FROM sesi WHERE username = ?").bind(username).run();
    }
    return { success: true, message: "Akun " + username + " tersimpan." };
  },

  // ---------- Struk via email (Brevo, kunci milik toko) ----------
  async daftarEmailPengirim(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const email = String(body.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return gagal("Alamat email pengirim tidak sah.");
    const peta = await ambilPengaturan(env);
    const kunciBaru = String(body.kunciApi || "").trim();
    const kunci = kunciBaru || peta.emailKunciBrevo || "";
    if (!kunci) return gagal("Isi Kunci API Brevo dulu. Buat akun gratis di brevo.com, lalu buat kuncinya di menu SMTP & API.");
    const nama = peta.namaToko || "KasirTepat";
    const buat = await brevoPanggil(kunci, "POST", "/senders", { name: nama, email });
    if (buat.status === 401 || buat.status === 403) {
      return gagal("Kunci API Brevo ditolak. Periksa lagi kunci yang ditempel.");
    }
    if (!buat.ok && !(buat.status === 400 && JSON.stringify(buat.data || {}).toLowerCase().includes("already"))) {
      return gagal("Brevo menolak pendaftaran pengirim ini: " + ringkasGalatBrevo(buat));
    }
    const tulis = [["emailPengirim", email]];
    if (kunciBaru) tulis.push(["emailKunciBrevo", kunciBaru]);
    await simpanPengaturanMap(env, tulis);
    const aktif = await sinkronStatusEmail(env, kunci, email);
    return {
      success: true,
      status: aktif ? "aktif" : "menunggu",
      message: aktif
        ? "Email pengirim sudah aktif. Struk sekarang bisa dikirim lewat email."
        : "Pendaftaran terkirim. Buka inbox " + email + " dan klik tautan verifikasi dari Brevo, lalu tekan Periksa Status.",
    };
  },

  async statusEmailPengirim(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const peta = await ambilPengaturan(env);
    const email = peta.emailPengirim || "";
    const kunci = peta.emailKunciBrevo || "";
    if (!email || !kunci) return { success: true, status: "belum", email };
    const aktif = await sinkronStatusEmail(env, kunci, email);
    return { success: true, status: aktif ? "aktif" : "menunggu", email };
  },

  async kirimStrukEmail(env, body) {
    const akun = await akunDariToken(env, body.token);
    if (!akun) return gagal("Sesi tidak sah — silakan masuk lagi.");
    const tujuan = String(body.emailTujuan || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(tujuan)) return gagal("Alamat email pembeli tidak sah.");
    const peta = await ambilPengaturan(env);
    const pengirim = peta.emailPengirim || "";
    const kunci = peta.emailKunciBrevo || "";
    if (!pengirim || !kunci) return gagal("Pengiriman email belum diatur Pemilik.");
    if (peta.emailPengirimStatus !== "aktif") {
      const aktif = await sinkronStatusEmail(env, kunci, pengirim);
      if (!aktif) return gagal("Email pengirim belum terverifikasi. Pemilik perlu mengklik tautan verifikasi dari Brevo dulu.");
    }
    const trx = await env.DB.prepare("SELECT * FROM transaksi WHERE id = ?").bind(String(body.trxId || "")).first();
    if (!trx) return gagal("Transaksi tidak ditemukan.");
    if (trx.status === "Batal") return gagal("Transaksi ini sudah dibatalkan.");
    const { results: items } = await env.DB.prepare(
      "SELECT nama, harga, jumlah, subtotal FROM detail WHERE id_transaksi = ?"
    ).bind(trx.id).all();
    const hariIni = tanggalWIB(null);
    const hitung = (peta.emailHitung || "").split(":");
    let jumlahHariIni = hitung[0] === hariIni ? angka(hitung[1]) : 0;
    if (jumlahHariIni >= 100) return gagal("Batas kirim email hari ini (100) sudah tercapai. Coba lagi besok.");
    const pdf = buatPdfStrukServer({
      namaToko: peta.namaToko || "KasirTepat",
      alamat: peta.alamat || "",
      id: trx.id,
      waktu: trx.waktu_tampil || "",
      kasir: trx.kasir || "",
      metode: trx.metode || "Tunai",
      total: trx.total, bayar: trx.bayar, kembali: trx.kembali,
      items,
    });
    const barisTeks = [
      "Struk " + (peta.namaToko || "KasirTepat"),
      "No: " + trx.id,
      "Waktu: " + (trx.waktu_tampil || ""),
      "Kasir: " + (trx.kasir || ""),
      "Total: " + formatRp(trx.total) + " (" + (trx.metode || "Tunai") + ")",
      "",
      "Struk lengkap terlampir sebagai berkas PDF.",
      "Terima kasih sudah berbelanja.",
    ].join("\n");
    const kirim = await brevoPanggil(kunci, "POST", "/smtp/email", {
      sender: { name: peta.namaToko || "KasirTepat", email: pengirim },
      to: [{ email: tujuan }],
      subject: "Struk " + (peta.namaToko || "KasirTepat") + " — " + trx.id,
      textContent: barisTeks,
      attachment: [{ name: "Struk-" + trx.id + ".pdf", content: btoa(pdf) }],
    });
    if (!kirim.ok) {
      if (kirim.status === 401 || kirim.status === 403) return gagal("Kunci API Brevo ditolak. Pemilik perlu memeriksa kuncinya di Pengaturan.");
      return gagal("Gagal mengirim email: " + ringkasGalatBrevo(kirim));
    }
    jumlahHariIni += 1;
    await simpanPengaturanMap(env, [["emailHitung", hariIni + ":" + jumlahHariIni]]);
    return { success: true, message: "Struk terkirim ke " + tujuan + "." };
  },

  // ---------- Kode pemulihan pemilik ----------
  async buatKodePemulihan(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const ABJAD = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const acak = new Uint8Array(12);
    crypto.getRandomValues(acak);
    let mentah = "";
    for (const b of acak) mentah += ABJAD[b % ABJAD.length];
    const kode = mentah.slice(0, 4) + "-" + mentah.slice(4, 8) + "-" + mentah.slice(8, 12);
    const tulis = [
      ["pemulihanHash", await hashSandi(env, mentah)],
      ["pemulihanGagal", "0"],
      ["pemulihanTerkunci", "0"],
    ];
    await env.DB.batch(tulis.map(([k, v]) =>
      env.DB.prepare("INSERT INTO pengaturan (kunci, nilai) VALUES (?, ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai").bind(k, v)
    ));
    return { success: true, kode, message: "Kode pemulihan dibuat. Simpan sekarang — kode hanya tampil sekali ini." };
  },

  async pulihkanAkun(env, body) {
    const peta = await ambilPengaturan(env);
    if (!peta.pemulihanHash) return gagal("Belum ada kode pemulihan untuk toko ini.");
    const kini = Date.now();
    if (angka(peta.pemulihanTerkunci) > kini) {
      return gagal("Pemulihan sedang terkunci karena terlalu banyak percobaan gagal. Coba lagi nanti.");
    }
    const username = String(body.username || "").trim().toLowerCase();
    const kodeMentah = String(body.kode || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const sandiBaru = String(body.passwordBaru || "");
    const akun = await env.DB.prepare("SELECT * FROM akun WHERE username = ?").bind(username).first();
    const cocok = !!akun && !!akun.aktif && akun.peran === "pemilik" &&
      (await hashSandi(env, kodeMentah)) === peta.pemulihanHash;
    if (!cocok) {
      const gagalKe = angka(peta.pemulihanGagal) + 1;
      const tulis = [["pemulihanGagal", String(gagalKe)]];
      if (gagalKe >= 5) {
        tulis.push(["pemulihanTerkunci", String(kini + 30 * 60 * 1000)]);
        tulis.push(["pemulihanGagal", "0"]);
      }
      await env.DB.batch(tulis.map(([k, v]) =>
        env.DB.prepare("INSERT INTO pengaturan (kunci, nilai) VALUES (?, ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai").bind(k, v)
      ));
      return gagal("Kode pemulihan atau username tidak cocok.");
    }
    if (sandiBaru.length < 4) return gagal("Password baru minimal 4 karakter.");
    await env.DB.batch([
      env.DB.prepare("UPDATE akun SET sandi_hash = ? WHERE username = ?").bind(await hashSandi(env, sandiBaru), username),
      env.DB.prepare("DELETE FROM sesi WHERE username = ?").bind(username),
      env.DB.prepare("DELETE FROM pengaturan WHERE kunci IN ('pemulihanHash', 'pemulihanGagal', 'pemulihanTerkunci')"),
    ]);
    return { success: true, message: "Password berhasil diatur ulang. Silakan masuk dengan password baru, lalu buat kode pemulihan baru." };
  },

  // ---------- Data toko ----------
  async getInitData(env) {
    const peta = await pastikanPengaturan(env);
    const { results } = await env.DB.prepare(
      "SELECT kode, nama, harga, stok, satuan, kategori FROM barang ORDER BY nama"
    ).all();
    let kasir = [];
    try { kasir = JSON.parse(peta.daftarKasir || "[]"); } catch { kasir = []; }
    return {
      success: true,
      barang: results,
      pengaturan: {
        namaToko: peta.namaToko || "",
        alamat: peta.alamat || "",
        urlGambarQRIS: peta.urlGambarQRIS || "",
        adaKodePemulihan: !!peta.pemulihanHash,
        emailPengirim: peta.emailPengirim || "",
        emailPengirimStatus: peta.emailPengirimStatus || "belum",
        emailKunciAda: !!peta.emailKunciBrevo,
        batasStokMenipis: angka(peta.batasStokMenipis ?? 5),
        daftarKasir: kasir,
      },
    };
  },

  // Foto QRIS toko untuk layar pembayaran. Semua akun yang masuk boleh
  // mengambilnya; isinya data URL gambar, atau "" bila belum diatur.
  async ambilGambarQris(env, body) {
    const akun = await akunDariToken(env, body.token);
    if (!akun) return gagal("Sesi tidak sah — silakan masuk lagi.");
    const peta = await ambilPengaturan(env);
    return { success: true, gambar: peta.gambarQris || "" };
  },

  async saveProduct(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const p = body.product || {};
    const kode = String(p.kode || "").trim();
    const nama = String(p.nama || "").trim();
    if (!kode || !nama) return gagal("Kode dan nama barang wajib diisi.");
    const ada = await env.DB.prepare("SELECT kode FROM barang WHERE kode = ?").bind(kode).first();
    if (body.isEdit) {
      if (!ada) return gagal("Barang tidak ditemukan.");
      await env.DB.prepare("UPDATE barang SET nama = ?, harga = ?, stok = ?, satuan = ?, kategori = ? WHERE kode = ?")
        .bind(nama, angka(p.harga), angka(p.stok), String(p.satuan || "pcs"), String(p.kategori || "Umum"), kode).run();
      return { success: true, message: "Barang " + nama + " diperbarui." };
    }
    if (ada) return gagal("Kode " + kode + " sudah dipakai barang lain. Gunakan kode lain atau edit barang itu.");
    await env.DB.prepare("INSERT INTO barang (kode, nama, harga, stok, satuan, kategori) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(kode, nama, angka(p.harga), angka(p.stok), String(p.satuan || "pcs"), String(p.kategori || "Umum")).run();
    return { success: true, message: "Barang " + nama + " tersimpan." };
  },

  async deleteProduct(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const kode = String(body.kode || "").trim();
    const hasil = await env.DB.prepare("DELETE FROM barang WHERE kode = ?").bind(kode).run();
    if (!hasil.meta.changes) return gagal("Barang tidak ditemukan.");
    return { success: true, message: "Barang " + kode + " dihapus." };
  },

  async importProducts(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const daftar = Array.isArray(body.products) ? body.products : [];
    const valid = daftar.filter((p) => String(p.kode || "").trim() && String(p.nama || "").trim());
    if (!valid.length) return gagal("Tidak ada baris barang yang valid di berkas itu.");
    await env.DB.batch(valid.map((p) =>
      env.DB.prepare(
        "INSERT INTO barang (kode, nama, harga, stok, satuan, kategori) VALUES (?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(kode) DO UPDATE SET nama = excluded.nama, harga = excluded.harga, stok = excluded.stok, satuan = excluded.satuan, kategori = excluded.kategori"
      ).bind(String(p.kode).trim(), String(p.nama).trim(), angka(p.harga), angka(p.stok),
        String(p.satuan || "pcs"), String(p.kategori || "Umum"))
    ));
    return { success: true, message: valid.length + " barang berhasil diimpor." };
  },

  async saveTransaction(env, body) {
    const hasil = await simpanTransaksi(env, body.transaction);
    return { success: true, id: hasil.id, waktu: hasil.waktu };
  },

  async syncOfflineTransactions(env, body) {
    const antrean = Array.isArray(body.transactions) ? body.transactions : [];
    let terkirim = 0;
    for (const t of antrean) {
      try {
        await simpanTransaksi(env, t);
        terkirim++;
      } catch {
        // Satu transaksi rusak tidak boleh menggagalkan sisanya.
      }
    }
    return { success: true, syncedCount: terkirim };
  },

  async getRecap(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const hariIni = tanggalWIB(null);
    const dari = /^\d{4}-\d{2}-\d{2}$/.test(body.startDate || "") ? body.startDate : hariIni;
    const sampai = /^\d{4}-\d{2}-\d{2}$/.test(body.endDate || "") ? body.endDate : hariIni;

    const ringkasan = await env.DB.prepare(
      "SELECT COALESCE(SUM(total), 0) AS totalPenjualan, COUNT(*) AS jumlahTransaksi, " +
      "COALESCE(SUM(CASE WHEN metode = 'Tunai' THEN total ELSE 0 END), 0) AS totalTunai, " +
      "COALESCE(SUM(CASE WHEN metode = 'QRIS' THEN total ELSE 0 END), 0) AS totalQRIS " +
      "FROM transaksi WHERE tanggal BETWEEN ? AND ? AND status != 'Batal'"
    ).bind(dari, sampai).first();

    const { results: laris } = await env.DB.prepare(
      "SELECT d.nama AS nama, SUM(d.jumlah) AS terjual, SUM(d.subtotal) AS omzet " +
      "FROM detail d JOIN transaksi t ON t.id = d.id_transaksi " +
      "WHERE t.tanggal BETWEEN ? AND ? AND t.status != 'Batal' " +
      "GROUP BY d.nama ORDER BY terjual DESC LIMIT 10"
    ).bind(dari, sampai).all();

    const { results: baris } = await env.DB.prepare(
      "SELECT id, waktu_tampil, total, bayar, kembali, metode, kasir, status FROM transaksi " +
      "WHERE tanggal BETWEEN ? AND ? ORDER BY waktu_iso DESC LIMIT 200"
    ).bind(dari, sampai).all();

    const riwayat = [];
    for (const t of baris) {
      const { results: items } = await env.DB.prepare(
        "SELECT kode, nama, harga, jumlah, subtotal FROM detail WHERE id_transaksi = ?"
      ).bind(t.id).all();
      riwayat.push({
        id: t.id, waktu: t.waktu_tampil, total: t.total, bayar: t.bayar, kembali: t.kembali,
        metode: t.metode, kasir: t.kasir, status: t.status, items,
      });
    }

    return {
      success: true,
      ringkasan: {
        totalPenjualan: ringkasan.totalPenjualan,
        jumlahTransaksi: ringkasan.jumlahTransaksi,
        totalTunai: ringkasan.totalTunai,
        totalQRIS: ringkasan.totalQRIS,
      },
      barangTerlaris: laris,
      riwayat,
    };
  },

  async voidTransaction(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const id = String(body.id || "").trim();
    const trx = await env.DB.prepare("SELECT status FROM transaksi WHERE id = ?").bind(id).first();
    if (!trx) return gagal("Transaksi tidak ditemukan.");
    if (trx.status === "Batal") return gagal("Transaksi ini sudah dibatalkan sebelumnya.");
    const { results: items } = await env.DB.prepare("SELECT kode, jumlah FROM detail WHERE id_transaksi = ?").bind(id).all();
    const langkah = [env.DB.prepare("UPDATE transaksi SET status = 'Batal' WHERE id = ?").bind(id)];
    for (const it of items) {
      langkah.push(env.DB.prepare("UPDATE barang SET stok = stok + ? WHERE kode = ?").bind(angka(it.jumlah), String(it.kode || "")));
    }
    await env.DB.batch(langkah);
    return { success: true, message: "Transaksi " + id + " dibatalkan, stok dikembalikan." };
  },

  async saveSettings(env, body) {
    const salah = await wajibPemilik(env, body);
    if (salah) return gagal(salah);
    const s = body.settings || {};
    const tulis = [
      ["namaToko", String(s.namaToko || "")],
      ["alamat", String(s.alamat || "")],
      ["urlGambarQRIS", String(s.urlGambarQRIS || "")],
      ["batasStokMenipis", String(angka(s.batasStokMenipis ?? 5))],
    ];
    if (Object.prototype.hasOwnProperty.call(s, "gambarQris")) {
      const g = String(s.gambarQris || "");
      if (g === "" || (g.startsWith("data:image/") && g.length <= 500000)) {
        tulis.push(["gambarQris", g]);
      }
    }
    if (Array.isArray(s.daftarKasir)) {
      tulis.push(["daftarKasir", JSON.stringify(s.daftarKasir.length ? s.daftarKasir : ["Kasir 1"])]);
    }
    await env.DB.batch(tulis.map(([k, v]) =>
      env.DB.prepare("INSERT INTO pengaturan (kunci, nilai) VALUES (?, ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai").bind(k, v)
    ));
    return { success: true, message: "Pengaturan tersimpan." };
  },
};

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors() });
    if (req.method === "GET") {
      return json({ success: true, app: "KasirTepat API", status: "Aktif", timestamp: new Date().toISOString() });
    }
    if (req.method !== "POST") return json(gagal("Metode tidak didukung."));
    let body;
    try {
      body = await req.json();
    } catch {
      return json(gagal("Isi permintaan tidak valid."));
    }
    const aksi = AKSI[body.action];
    if (!aksi) return json(gagal("Action tidak dikenal: " + String(body.action || "")));
    try {
      return json(await aksi(env, body));
    } catch (e) {
      return json(gagal("Kesalahan server: " + (e && e.message ? e.message : String(e))));
    }
  },
};
