# AdminKelas — Aplikasi Web Administrasi Kelas (Absensi & Penilaian)

Aplikasi web statis (HTML5, CSS3, Vanilla JS) untuk **GitHub Pages** yang terintegrasi penuh dengan **Google Sheets** melalui **Google Apps Script Web App API** (`doGet` & `doPost`).

## Struktur File Repository

```text
adminkelas/
├── index.html             # Halaman utama SPA & PWA (siap di-host di GitHub Pages)
├── panduan.html           # Halaman tutorial lengkap bergambar + tombol salin Code.gs 1-klik
├── manifest.webmanifest   # Web App Manifest (installable PWA Android, iOS, & Desktop)
├── sw.js                  # Service Worker (offline cache App Shell & SheetJS)
├── assets/
│   ├── icons/             # Ikon PWA (192x192, 512x512, maskable, apple-touch-icon, favicon)
│   └── tutorial/          # Screenshot tampilan aplikasi untuk halaman panduan
├── css/
│   └── styles.css         # Styling responsif Desktop/HP + Print CSS A4/F4 resmi
├── js/
│   └── app.js        # Logika frontend, koneksi GAS CORS-safe, SheetJS Import/Export
├── gas/
│   └── Code.gs       # Kode backend Google Apps Script (copy ke Extensions > Apps Script)
└── README.md         # Dokumentasi struktur database & panduan deploy
```

## 1. Desain Struktur Google Sheets (7 Tab)

`Code.gs` otomatis membuat ketujuh tab beserta header dan format teks `@` (Plain Text) saat pertama kali dijalankan sehingga angka `0` di awal **NIS**, **NISN**, dan **NIP** 18 digit tidak pernah terpotong:

| Nama Tab | Header Kolom |
| :--- | :--- |
| `Settings` | `key` \| `value` \| `updated_at` |
| `Classes` | `id` \| `nama_kelas` \| `keterangan` \| `created_at` |
| `Students` | `id` \| `class_id` \| `nis` \| `nisn` \| `nama_lengkap` \| `created_at` |
| `Attendance` | `id` \| `class_id` \| `student_id` \| `tanggal` \| `tahun_ajaran` \| `semester` \| `status` \| `updated_at` |
| `Assessments` | `id` \| `class_id` \| `tahun_ajaran` \| `semester` \| `tipe` \| `judul` \| `deskripsi` \| `tanggal` \| `created_at` |
| `Grades` | `id` \| `assessment_id` \| `class_id` \| `student_id` \| `nilai` \| `updated_at` |
| `Journals` | `id` \| `class_id` \| `tahun_ajaran` \| `semester` \| `tanggal` \| `materi` \| `keterangan` \| `created_at` \| `updated_at` |

## 2. Panduan Deploy Google Apps Script

1. Buat spreadsheet kosong baru di [Google Sheets](https://sheets.new) dan beri nama (misal: `DB_AdminKelas`).
2. Klik menu **Extensions** > **Apps Script**.
3. Hapus isi `Code.gs` bawaan, salin seluruh isi file `gas/Code.gs`, lalu tekan **Ctrl+S**.
4. Klik tombol **Deploy** > **New deployment**:
   - Pilih tipe (ikon roda gigi): **Web app**
   - **Description:** `AdminKelas API v1`
   - **Execute as:** `Me` (email Anda)
   - **Who has access:** `Anyone` *(agar frontend GitHub Pages dapat mengakses endpoint tanpa blokir CORS Google Login; keamanan data dijaga lewat validasi PIN & HMAC session token di backend)*.
5. Klik **Deploy**, berikan izin akses (**Authorize access** > **Advanced** > **Go to project (unsafe)** > **Allow**).
6. Salin **Web app URL** yang berakhiran `/exec`.
7. **PIN Awal:** `123456`. Segera ubah melalui menu **Identitas & Bobot > Ubah PIN / Password Akses** setelah login pertama (atau ubah lewat **Project Settings > Script Properties > `APP_PIN`** di Apps Script).

## 3. Menghubungkan Frontend & Deploy ke GitHub Pages

1. *(Opsional)* Buka `js/app.js` baris ke-7 dan isi konstanta `DEFAULT_GAS_URL` dengan URL `/exec` Anda:
   ```js
   const DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycb.../exec';
   ```
   *(Jika dibiarkan kosong, Anda tetap dapat menempelkan URL `/exec` langsung pada halaman Login di browser dan menekan tombol **Tes Koneksi API**).*
2. Push seluruh file ke repository GitHub Anda (`main` branch).
3. Buka **Settings** > **Pages** pada repository GitHub:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` / `/(root)` lalu klik **Save**.
4. Buka URL GitHub Pages Anda (`https://username.github.io/adminkelas/`), login dengan PIN, dan aplikasi siap digunakan.
