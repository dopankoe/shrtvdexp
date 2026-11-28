# Katalog Pengetahuan YouTube Otomatis (100% Gratis, Tanpa Google Sheets)

Sistem otomasi tanpa server berbayar yang mengubah video pendek dari **Playlist YouTube** dan arsip **Liked Videos** lama Anda menjadi katalog web publik berformat artikel digital satu halaman A4—lengkap dengan verifikasi fakta tiga tingkat, taksonomi kategori dinamis, penggabungan video berkemiripan tinggi (>= 85%), diagram SVG, dan animasi CSS ringan.

## Cara Kerja Singkat
1. **Video Baru**: Simpan video ke satu **Playlist YouTube khusus** (misalnya *Analisa AI*). GitHub Actions mengecek playlist secara berkala dan memproses video baru otomatis. Jika topiknya di luar 6 kategori awal (Teknologi, Sejarah, Arkeologi, Filsafat, Paleontologi, Misteri), AI otomatis membuat kategori baru dan menu filter web langsung menyesuaikan.
2. **Arsip ~100 Video Lama**: Ekspor daftar *Liked Videos* lewat [Google Takeout](https://takeout.google.com/) (pilih YouTube -> playlists -> `liked-videos.csv`), unggah ke `data/takeout-liked.csv`, lalu klik tombol **Run workflow** pada *Triage Backlog*. AI (`gemini-3.5-flash-lite`) menyaring konten edukatif/pengetahuan vs hiburan, lalu antrean diproses bertahap **5 video per hari** agar aman di kuota gratis.
3. **Verifikasi Fakta 3 Tingkat**: Sebelum menyusun penjelasan mendalam, `gemini-3.8-flash` memverifikasi klaim inti video dan memberi label:
   - **Terverifikasi** (Hijau): Fakta valid, dilanjutkan penjelasan mendalam + konteks terkait.
   - **Masih Diperdebatkan** (Kuning): Khusus misteri/hipotesis ilmiah belum final, menyajikan fakta terkonfirmasi berdampingan dengan perdebatan peneliti.
   - **Halusinasi AI / Keliru** (Merah): Memberi label peringatan + klarifikasi korektif berbasis sumber valid.

## Panduan Setup (Tanpa Terminal / 100% Lewat Browser)

### Langkah 1: Buat Repositori Publik di GitHub
1. Masuk ke [GitHub](https://github.com/) dan buat repositori **Public** baru (misalnya `katalog-shorts`). *(Wajib Public agar GitHub Actions dan GitHub Pages 100% gratis.)*
2. Klik **Add file -> Upload files**, lalu seret seluruh isi folder paket ini (termasuk folder `.github`, `scripts`, `data`, `articles`, `index.html`, dan `README.md`). Klik **Commit changes**.

### Langkah 2: Siapkan 3 Kunci di GitHub Secrets
Buka tab **Settings -> Secrets and variables -> Actions -> New repository secret**, lalu tambahkan 3 *secret* berikut:
1. `GEMINI_API_KEY` — Ambil gratis tanpa kartu kredit di [Google AI Studio](https://aistudio.google.com/apikey).
2. `YOUTUBE_API_KEY` — Buat gratis di [Google Cloud Console](https://console.cloud.google.com/) dengan mengaktifkan **YouTube Data API v3**.
3. `YOUTUBE_PLAYLIST_ID` — ID Playlist YouTube khusus Anda (bagian setelah `list=` pada URL playlist, misalnya `PLxxxxxxxxxxxx`). Pastikan privasi playlist disetel ke **Unlisted** atau **Public** agar bisa dibaca dengan API Key tanpa login OAuth.

### Langkah 3: Aktifkan GitHub Pages
1. Buka tab **Settings -> Pages**.
2. Pada bagian **Build and deployment**, pilih **Source: Deploy from a branch**, lalu pilih branch `main` dan folder `/ (root)`. Klik **Save**.
3. Dalam 1–2 menit, katalog web publik Anda aktif di `https://<username>.github.io/<nama-repo>/`.

### Langkah 4: Jalankan Uji Coba Pertama
1. Tambahkan 1–2 video ke Playlist YouTube khusus Anda.
2. Buka tab **Actions -> Analisa Video YouTube Otomatis -> Run workflow**.
3. Tunggu selesai; artikel baru dan `index.html` akan terbit otomatis di web katalog Anda.

### Langkah 5 (Opsional): Masukkan Arsip ~100 Video Lama
1. Unduh file `liked-videos.csv` dari [Google Takeout](https://takeout.google.com/) (YouTube and YouTube Music -> playlists).
2. Unggah file tersebut ke folder `data/` di GitHub dan ganti namanya menjadi `data/takeout-liked.csv`.
3. Buka tab **Actions -> Saring Backlog Video Lama -> Run workflow**.
4. Video edukatif yang lolos saringan masuk ke `data/backlog.json` dan akan diproses otomatis 5 video per hari pada jadwal rutin.
