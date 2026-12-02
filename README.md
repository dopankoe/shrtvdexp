# Artikel Video Pendek Youtube
Sistem ini mengubah video pendek dari **Playlist YouTube Khusus** menjadi katalog artikel digital yang memberikan penjelasan lebih lanjut dari topik yang diangkat di video pendek tersebut. Topik-topik tersebut antara lain tentang teknologi, sains eksakta/non eksakta, dan juga topik apa pun yang bisa disesuaikan nantinya. Artikel yang dihasilkan dilengkapi dengan verifikasi fakta, ilustrasi interaktif, dan daftar referensi yang kredibel dan dibuat menjadi 4 halaman bergaya flipbook

## Cara Kerja Singkat
1. Pengambilan Antrean: Workflow membaca hingga 1.000 video dari Playlist YouTube khusus (prioritas utama) dan antrean arsip lama di data/backlog.json, lalu melewati video yang sudah terbit di data/catalog.json atau dikarantina di data/failures.json.
2. Audit Independen: Gemini membaca audio dan visual video memakai MEDIA_RESOLUTION_LOW (hemat token), menerapkan Topic Boundary Control (core, supporting, excluded), pertahanan prompt injection, penyaringan konten hiburan (shouldSkip), dan mengaudit 3–5 klaim inti satu per satu.
3. Status 5 Tingkat Deterministik: Kode JavaScript menghitung label akhir artikel secara objektif berdasarkan hasil audit per klaim (dan menampilkannya pada panel Hasil Pemeriksaan Klaim Utama di Halaman 4):
   - Terverifikasi (VERIFIED): Seluruh klaim inti didukung bukti kuat.
   - Masih Diperdebatkan (DEBATED): Topik sains, sejarah, atau misteri dengan perdebatan ilmiah terbuka.
   - Informasi Campuran (MIXED): Gabungan klaim valid dengan klaim keliru atau belum terverifikasi.
   - Klaim Keliru (FALSE_CLAIM): Klaim inti bertentangan dengan bukti mapan (disertai klarifikasi korektif).
   - Belum Terverifikasi (UNVERIFIED): Bukti yang tersedia belum memadai.
4. Pengayaan Referensi & Uji Tautan: Sistem mencari publikasi ilmiah gratis via OpenAlex API dan Wikipedia API, lalu menguji setiap tautan lewat permintaan HTTP aktif (VERIFY_URLS) agar URL mati (404) tidak ikut terbit.
5. Penulisan 4 Halaman & Adaptasi Ilustrasi: Gemini menyusun artikel 4 halaman dari hasil audit, lalu mengambil gambar referensi bebas dari Wikimedia Commons / Openverse untuk direkonstruksi menjadi infografis perbandingan 2 kolom HTML + CSS.
6. Penggabungan & Publikasi Otomatis: Video dengan kemiripan konteks tinggi (>= 85%) otomatis digabung ke artikel yang sama. Setelah setiap video selesai, data/catalog.json, file HTML artikel di articles/, dan katalog utama index.html langsung disimpan dan tayang otomatis di GitHub Pages.
7. Ketahanan Kuota & Error: Jika model utama terkena batas laju (429) atau lonjakan beban (503), sistem otomatis melakukan retry dan berpindah ke rantai model cadangan (gemini-3.6-flash -> gemini-3.5-flash-lite), menyimpan progres per video secara aman (atomic write), dan mencatat kegagalan permanen di data/failures.json.

## Panduan Setup
**Langkah 1 — Buat Repositori Publik & Unggah File**
1. Buat repositori Public baru di GitHub (wajib Public agar GitHub Actions dan GitHub Pages 100% gratis).
2. Unggah seluruh folder scripts/, data/, articles/, index.html, dan README.md langsung ke halaman utama repositori (branch main).
3. Penting untuk folder .github: Karena folder bertitik sering tidak ikut terunggah lewat drag-and-drop, pastikan file .github/workflows/analyze-videos.yml tersedia (jika belum ada, buat manual lewat Add file -> Create new file lalu ketik .github/workflows/analyze-videos.yml).

**Langkah 2 — Siapkan 3 Kunci API**
1. Gemini API Key (GEMINI_API_KEY): Masuk ke Google AI Studio, buat API Key gratis (tanpa kartu kredit), lalu salin kuncinya (AIza...).
2. YouTube API Key (YOUTUBE_API_KEY):
   - Buka Google Cloud Console, buat proyek baru, lalu cari dan aktifkan YouTube Data API v3.
   - Buka APIs & Services -> Credentials -> + Create Credentials -> API key (jika diminta memilih tipe data, pilih Public data), lalu salin kuncinya (AIza...).
5. ID Playlist YouTube (YOUTUBE_PLAYLIST_ID):
   - Buat 1 Playlist khusus di YouTube dan setel privasinya ke Unlisted atau Public.
   - Buka playlist tersebut dan salin hanya kode setelah list= pada URL (contoh: list=PLxxxxxxxxx).

**Langkah 3 — Masukkan ke GitHub Secrets**
Buka Settings -> Secrets and variables -> Actions -> New repository secret, lalu masukkan 3 entri berikut (langsung nilainya saja di kotak Secret, tanpa tanda kutip dan tanpa nama variabel di depannya):
- GEMINI_API_KEY
- YOUTUBE_API_KEY
- YOUTUBE_PLAYLIST_ID

**Langkah 4 — Aktifkan GitHub Pages & Atur Jadwal Otomatis**
1. Buka Settings -> Pages, pilih Source: Deploy from a branch, pilih branch main dan folder / (root), lalu klik Save.
2. Di .github/workflows/analyze-videos.yml, pastikan pengaturan env dan jadwalnya memakai model stabil serta menit ganjil (agar tidak tertunda antrean menit :00 GitHub Actions):
   - cron: '23 * * * *' (cek otomatis tiap jam pada menit ke-23)
   - GEMINI_MODEL_ANALYSIS: 'gemini-3.6-flash'
   - GEMINI_MODEL_FALLBACK: 'gemini-3.5-flash-lite'
   - GEMINI_MODEL_LITE: 'gemini-3.5-flash-lite'
   - MAX_VIDEOS_PER_RUN: '5'

**Langkah 5 — Uji Coba Pertama & Arsip Video Lama (Opsional)**
1. Tambahkan 2–3 video ke Playlist khusus Anda.
2. Buka tab Actions -> Analisa Video YouTube Otomatis -> Run workflow, isi max_videos: 3, lalu klik Run workflow.
3. Setelah selesai (centang hijau), buka alamat GitHub Pages Anda—artikel flipbook 4 halaman sudah langsung tayang.
4. (Opsional untuk arsip Liked Videos): Ekspor liked-videos.csv dari Google Takeout, unggah ke repositori sebagai data/takeout-liked.csv, lalu jalankan workflow Saring Backlog Video Lama di tab Actions.

## NB : SISTEM INI DIBUAT DENGAN MENGGUNAKAN VIBE CODING DARI ARSITEKTUR GEMINI!!!
