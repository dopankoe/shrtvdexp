import fs from 'node:fs';
import path from 'node:path';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;
const YOUTUBE_PLAYLIST_ID = process.env.YOUTUBE_PLAYLIST_ID;
const MODEL_ANALYSIS = process.env.GEMINI_MODEL_ANALYSIS || 'gemini-3.8-flash';
const MODEL_LITE = process.env.GEMINI_MODEL_LITE || 'gemini-3.5-flash-lite';
const MODEL_FALLBACK = process.env.GEMINI_MODEL_FALLBACK || 'gemini-3.6-flash';
const MAX_VIDEOS = Number(process.env.MAX_VIDEOS_PER_RUN || 5);
const MAX_ATTEMPTS_PER_VIDEO = Number(process.env.MAX_ATTEMPTS_PER_VIDEO || 3);
const MAX_PLAYLIST_PAGES = 20; // 20 halaman x 50 = 1000 video
const MAX_CALL_ATTEMPTS = 5;
const CALL_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS || 240000);
const RETRY_BASE_MS = Number(process.env.RETRY_BASE_MS ?? 15000);
const VIDEO_DELAY_MS = Number(process.env.VIDEO_DELAY_MS ?? 15000);

const CATALOG_PATH = path.resolve('data/catalog.json');
const BACKLOG_PATH = path.resolve('data/backlog.json');
const FAILURES_PATH = path.resolve('data/failures.json');
const ARTICLES_DIR = path.resolve('articles');

if (!GEMINI_API_KEY || !YOUTUBE_API_KEY || !YOUTUBE_PLAYLIST_ID) {
  console.error('Env wajib belum lengkap: GEMINI_API_KEY, YOUTUBE_API_KEY, YOUTUBE_PLAYLIST_ID');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const readJson = (file, fallback) =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;

// Atomic write (.tmp -> rename) agar JSON tidak pernah rusak jika proses terhenti.
const writeJson = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
};

// Slug maksimal 72 karakter, dipotong di batas kata, tanpa tanda hubung di ujung.
const slugify = (text) => {
  const base = String(text || 'artikel')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!base) return 'artikel';
  if (base.length <= 72) return base;
  const cut = base.slice(0, 72);
  const lastDash = cut.lastIndexOf('-');
  return (lastDash > 40 ? cut.slice(0, lastDash) : cut).replace(/-+$/, '');
};

const esc = (str) =>
  String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Sanitasi ringan untuk kompatibilitas artikel lama yang masih menyimpan SVG mentah.
const sanitizeEmbed = (markup) =>
  String(markup || '')
    .replace(/<\s*(script|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|iframe|object|embed)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');

// Renderer 3 template visual HTML+CSS terstruktur (100% auto-wrap, bebas teks terpotong/tertumpuk).
function renderStructuredDiagram(d) {
  if (!d || typeof d !== 'object') return '';

  // Template 1: Perbandingan 2 Kolom (Pola Lama vs Solusi / Konsep A vs B)
  if (d.type === 'comparison' || (d.leftTitle && d.rightTitle)) {
    const renderSteps = (steps, fast) =>
      (steps || [])
        .slice(0, 3)
        .map(
          (s, idx, arr) =>
            `<span class="vis-chip ${fast ? 'vis-chip-fast' : 'vis-chip-slow'}">${esc(s)}</span>` +
            (idx < arr.length - 1
              ? `<span class="vis-arrow ${fast ? 'vis-arrow-fast' : 'vis-arrow-slow'}" aria-hidden="true"></span>`
              : '')
        )
        .join('');

    const renderPts = (pts, accentClass) =>
      (pts || [])
        .slice(0, 4)
        .map(
          (pt) =>
            `<li><strong class="${accentClass}">${esc(pt.label)}:</strong> ${esc(pt.desc)}</li>`
        )
        .join('');

    return `<div class="vis-comp">
      <div class="vis-col vis-col-left">
        <div class="vis-col-head vis-head-left">${esc(d.leftTitle || 'Pola Lama')}</div>
        ${(d.leftSteps || []).length ? `<div class="vis-steps">${renderSteps(d.leftSteps, false)}</div>` : ''}
        <ul class="vis-pts">${renderPts(d.leftPoints, 'vis-lbl-warn')}</ul>
      </div>
      <div class="vis-col vis-col-right">
        <div class="vis-col-head vis-head-right">${esc(d.rightTitle || 'Pendekatan Baru')}</div>
        ${(d.rightSteps || []).length ? `<div class="vis-steps">${renderSteps(d.rightSteps, true)}</div>` : ''}
        <ul class="vis-pts">${renderPts(d.rightPoints, 'vis-lbl-accent')}</ul>
      </div>
    </div>`;
  }

  // Template 2: Alur Proses / Lini Masa (3–5 tahap berurutan dengan konektor animasi)
  if (d.type === 'flow' && Array.isArray(d.steps) && d.steps.length) {
    const items = d.steps
      .slice(0, 5)
      .map(
        (st, idx, arr) => `
        <div class="vis-flow-item">
          <div class="vis-flow-rail">
            <span class="vis-flow-num">${String(idx + 1).padStart(2, '0')}</span>
            ${idx < arr.length - 1 ? '<span class="vis-flow-line" aria-hidden="true"></span>' : ''}
          </div>
          <div class="vis-flow-body">
            <div class="vis-flow-title">${esc(st.title || st.label)}</div>
            <p class="vis-flow-desc">${esc(st.desc)}</p>
          </div>
        </div>`
      )
      .join('');
    return `<div class="vis-flow">${items}</div>`;
  }

  // Template 3: Hierarki / Lapisan Bertingkat (3–5 lapisan)
  if (d.type === 'layers' && Array.isArray(d.layers) && d.layers.length) {
    const tones = ['vis-tier-1', 'vis-tier-2', 'vis-tier-3', 'vis-tier-4', 'vis-tier-5'];
    const rows = d.layers
      .slice(0, 5)
      .map(
        (ly, idx) => `
        <div class="vis-layer ${tones[idx % tones.length]}">
          <div class="vis-layer-tag">${esc(ly.label || ly.title)}</div>
          <div class="vis-layer-desc">${esc(ly.desc)}</div>
        </div>`
      )
      .join('');
    return `<div class="vis-layers">${rows}</div>`;
  }

  return '';
}

async function fetchPlaylistVideos() {
  const videos = [];
  let pageToken = '';
  let pages = 0;

  for (; pages < MAX_PLAYLIST_PAGES; pages++) {
    const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('playlistId', YOUTUBE_PLAYLIST_ID);
    url.searchParams.set('maxResults', '50');
    url.searchParams.set('key', YOUTUBE_API_KEY);
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const res = await fetch(url);
    if (!res.ok) throw new Error(`YouTube playlistItems error: ${res.status} ${await res.text()}`);
    const data = await res.json();

    for (const item of data.items || []) {
      const v = {
        videoId: item.snippet?.resourceId?.videoId,
        title: item.snippet?.title || '',
        channel: item.snippet?.videoOwnerChannelTitle || '',
        publishedAt: item.snippet?.publishedAt || '',
        source: 'playlist',
      };
      if (v.videoId && v.title !== 'Deleted video' && v.title !== 'Private video') videos.push(v);
    }

    pageToken = data.nextPageToken || '';
    if (!pageToken) {
      pages++;
      break;
    }
  }

  if (pageToken) console.warn(`Playlist melebihi ${MAX_PLAYLIST_PAGES} halaman; sisanya diabaikan.`);
  console.log(`Playlist: ${videos.length} video terbaca (${pages} halaman).`);
  return videos;
}

// Ambil gambar/ilustrasi referensi dari Wikimedia Commons API + cadangan Openverse CC (100% gratis).
async function fetchFreeIllustration(query) {
  if (!query) return null;
  try {
    const url = new URL('https://commons.wikimedia.org/w/api.php');
    url.searchParams.set('action', 'query');
    url.searchParams.set('generator', 'search');
    url.searchParams.set('gsrsearch', `${query} filetype:bitmap`);
    url.searchParams.set('gsrnamespace', '6');
    url.searchParams.set('gsrlimit', '5');
    url.searchParams.set('prop', 'imageinfo');
    url.searchParams.set('iiprop', 'url|extmetadata');
    url.searchParams.set('iiurlwidth', '900');
    url.searchParams.set('format', 'json');

    const res = await fetch(url, { headers: { 'User-Agent': 'KnowledgeCatalogBot/1.0' } });
    if (res.ok) {
      const data = await res.json();
      const pages = Object.values(data.query?.pages || {});
      for (const p of pages) {
        const info = p.imageinfo?.[0];
        const imgUrl = info?.thumburl || info?.url;
        if (imgUrl && /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(imgUrl)) {
          const credit = info?.extmetadata?.Artist?.value?.replace(/<[^>]+>/g, '').trim() || 'Wikimedia Commons';
          const sourceUrl = info?.descriptionurl || 'https://commons.wikimedia.org/';
          return { url: imgUrl, credit, sourceUrl, provider: 'Wikimedia Commons' };
        }
      }
    }
  } catch (e) {
    console.warn('Pencarian ilustrasi Wikimedia dilewati:', e.message);
  }

  try {
    const ov = new URL('https://api.openverse.org/v1/images/');
    ov.searchParams.set('q', query);
    ov.searchParams.set('page_size', '3');
    const res = await fetch(ov, { headers: { 'User-Agent': 'KnowledgeCatalogBot/1.0' } });
    if (res.ok) {
      const data = await res.json();
      const hit = (data.results || []).find((r) => r.url);
      if (hit) {
        return {
          url: hit.thumbnail || hit.url,
          credit: hit.creator || hit.source || 'Openverse',
          sourceUrl: hit.foreign_landing_url || hit.url,
          provider: hit.source || 'Openverse',
        };
      }
    }
  } catch (e) {
    console.warn('Pencarian ilustrasi Openverse dilewati:', e.message);
  }
  return null;
}

// Rekonstruksi infografis 2 kolom HTML+CSS berbasis gambar referensi resmi (100% auto-wrap).
async function redrawIllustrationFromReference(refImg, topicTitle) {
  if (!refImg?.url) return null;
  try {
    const imgRes = await fetch(refImg.url, { headers: { 'User-Agent': 'KnowledgeCatalogBot/1.0' } });
    if (!imgRes.ok) return null;
    const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return null;
    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (buf.length > 4_000_000) return null;

    const prompt = `Pelajari konsep pada gambar referensi resmi terlampir terkait topik "${topicTitle}".
Ekstrak menjadi data infografis perbandingan 2 kolom (Pola Lama / Masalah Dasar vs Solusi / Paradigma Baru) dalam Bahasa Indonesia yang natural sambil mempertahankan istilah teknis asli bahasa Inggris.
Balas HANYA JSON valid:
{
  "type": "comparison",
  "leftTitle": "Judul kolom kiri (Pola Lama / Masalah)",
  "leftSteps": ["Langkah 1", "Langkah 2", "Langkah 3"],
  "leftPoints": [
    {"label": "Istilah/Poin 1", "desc": "Penjelasan singkat 1 kalimat ramah awam"},
    {"label": "Istilah/Poin 2", "desc": "Penjelasan singkat 1 kalimat ramah awam"},
    {"label": "Istilah/Poin 3", "desc": "Penjelasan singkat 1 kalimat ramah awam"}
  ],
  "rightTitle": "Judul kolom kanan (Solusi / Paradigma Baru)",
  "rightSteps": ["Langkah 1", "Langkah 2", "Langkah 3"],
  "rightPoints": [
    {"label": "Istilah/Poin 1", "desc": "Penjelasan singkat 1 kalimat ramah awam"},
    {"label": "Istilah/Poin 2", "desc": "Penjelasan singkat 1 kalimat ramah awam"},
    {"label": "Istilah/Poin 3", "desc": "Penjelasan singkat 1 kalimat ramah awam"}
  ],
  "redrawCaption": "Keterangan singkat 1 kalimat untuk infografis ini"
}`;

    const { data } = await callGemini({
      model: MODEL_ANALYSIS,
      parts: [
        { inlineData: { mimeType: contentType.split(';')[0], data: buf.toString('base64') } },
        { text: prompt },
      ],
      expectJson: true,
    });

    if (data?.leftTitle && data?.rightTitle) {
      return {
        diagram: { ...data, type: 'comparison' },
        caption: data.redrawCaption || topicTitle,
        sourceUrl: refImg.sourceUrl,
        provider: refImg.provider,
      };
    }
  } catch (e) {
    console.warn('Redraw ilustrasi referensi dilewati:', e.message);
  }
  return null;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

function parseJsonLoose(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) {
    const err = new Error('Respons Gemini tidak berisi objek JSON');
    err.isParseError = true;
    throw err;
  }
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch (e) {
    const err = new Error(`JSON dari Gemini tidak valid: ${e.message}`);
    err.isParseError = true;
    throw err;
  }
}

async function callGemini({
  model,
  parts,
  expectJson = true,
  useGoogleSearch = false,
}) {
  let currentModel = model;
  let lastErr;

  for (let attempt = 1; attempt <= MAX_CALL_ATTEMPTS; attempt++) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${currentModel}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.35,
            ...(expectJson ? { responseMimeType: 'application/json' } : {}),
          },
        }),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errText = (await res.text()).slice(0, 500);
        const err = new Error(`Gemini API (${currentModel}) error ${res.status}: ${errText}`);
        err.status = res.status;
        err.retryable = RETRYABLE_STATUS.has(res.status);
        throw err;
      }

      const data = await res.json();
      const rawText = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') || '';
      if (!expectJson) return { text: rawText };
      return { data: parseJsonLoose(rawText) };
    } catch (e) {
      lastErr = e;
      const isNetwork =
        (e.name === 'TypeError' && /fetch failed/i.test(e.message)) ||
        e.name === 'TimeoutError' ||
        e.name === 'AbortError';
      if (isNetwork) e.transient = true;

      const retryable = e.retryable || e.isParseError || isNetwork;
      if (!retryable || attempt === MAX_CALL_ATTEMPTS) break;

      if (
        e.status === 503 &&
        attempt >= 3 &&
        currentModel === MODEL_ANALYSIS &&
        MODEL_FALLBACK &&
        MODEL_FALLBACK !== MODEL_ANALYSIS
      ) {
        console.warn(`${MODEL_ANALYSIS} masih padat, beralih ke ${MODEL_FALLBACK}.`);
        currentModel = MODEL_FALLBACK;
      }

      const waitMs = Math.min(attempt, 4) * RETRY_BASE_MS;
      console.warn(
        `Panggilan Gemini gagal (${e.message.slice(0, 120)}), percobaan ${attempt}/${MAX_CALL_ATTEMPTS}; ulang dalam ${Math.round(waitMs / 1000)} dtk...`
      );
      await sleep(waitMs);
    }
  }
  throw lastErr;
}

async function checkSimilarity(newAnalysis, catalog) {
  if (!catalog.length) return { mergeTargetSlug: null, similarityScore: 0 };

  const existingSummary = catalog.map((item) => ({
    slug: item.slug,
    title: item.title,
    category: item.category,
    keywords: item.keywords || [],
    summary: item.summary || '',
  }));

  const prompt = `Bandingkan topik artikel baru berikut dengan daftar artikel katalog yang sudah ada.
Tentukan apakah topik baru membahas objek, fenomena, atau inti masalah yang SAMA PERSIS dengan salah satu artikel lama.
Skor 0-100. HANYA berikan skor >= 85 jika kesamaan konteksnya sangat tinggi.

Artikel baru:
${JSON.stringify({
  title: newAnalysis.title,
  category: newAnalysis.category,
  keywords: newAnalysis.keywords,
  summary: newAnalysis.summary,
})}

Katalog yang ada:
${JSON.stringify(existingSummary)}

Balas HANYA JSON:
{"mergeTargetSlug": "slug-atau-null", "similarityScore": 0, "reason": "alasan singkat"}`;

  const { data } = await callGemini({
    model: MODEL_LITE,
    parts: [{ text: prompt }],
    expectJson: true,
  });

  if (data.similarityScore >= 85 && data.mergeTargetSlug) return data;
  return { mergeTargetSlug: null, similarityScore: data.similarityScore || 0 };
}

async function analyzeVideo(video) {
  const youtubeUrl = `https://www.youtube.com/watch?v=${video.videoId}`;
  
const prompt = `
# ROLE AND OBJECTIVE

Anda adalah tim editorial ilmiah yang terdiri atas:
1. Scientific Researcher: memahami dan mengidentifikasi konsep ilmiah.
2. Professional Fact-Checker: memeriksa klaim berdasarkan bukti dan sumber kredibel.
3. Science Writer: menyusun artikel sains populer dengan standar akademis.
4. Scientific Illustrator: menentukan visualisasi yang akurat dan relevan.

Tugas Anda adalah menganalisis materi audiovisual yang diberikan, mengidentifikasi topik utamanya, memeriksa seluruh klaim penting, kemudian mengembangkan artikel pengetahuan mandiri berdasarkan
hasil pemeriksaan tersebut.

Materi sumber merupakan titik awal identifikasi topik dan klaim, BUKAN sumber kebenaran ilmiah.

Jangan menganggap pernyataan pembuat materi sebagai fakta sebelum diverifikasi secara independen.

# PHASE 1 — TOPIC IDENTIFICATION

Pelajari materi audiovisual secara menyeluruh, termasuk narasi, audio, teks pada layar, objek visual, dan konteksnya.

Identifikasi:

- Objek atau fenomena utama yang dibahas.
- Konsep atau prinsip yang menjadi dasar pembahasan.
- Klaim utama yang disampaikan.
- Mekanisme, proses, atau hubungan sebab-akibat yang dijelaskan.
- Istilah dan konsep teknis yang relevan.
- Ruang lingkup pembahasan yang sebenarnya.

Tentukan SATU topik utama yang paling merepresentasikan keseluruhan materi.

Jangan memperluas topik hanya karena terdapat hubungan dengan bidang ilmu lainnya.

# PHASE 2 — TOPIC BOUNDARY CONTROL

Tetapkan batas ruang lingkup sebelum melakukan penulisan.

Kelompokkan informasi menjadi:

1. CORE:
   Informasi yang secara langsung menjelaskan topik utama.

2. SUPPORTING:
   Informasi tambahan yang diperlukan untuk memahami konsep, mekanisme, atau klaim utama.

3. OUT OF SCOPE:
   Informasi yang tidak diperlukan untuk menjelaskan topik utama, meskipun memiliki hubungan konseptual.

Artikel hanya boleh menggunakan informasi CORE dan SUPPORTING.

Dilarang:
- Mengalihkan pembahasan ke topik lain.
- Memasukkan sejarah atau teori yang tidak relevan.
- Mengembangkan spekulasi yang tidak berkaitan langsung.
- Menambahkan pembahasan hanya untuk memperpanjang artikel.
- Mencampuradukkan dua fenomena yang berbeda.

Setiap informasi tambahan harus memiliki hubungan langsung dan dapat dijelaskan relevansinya terhadap topik utama.

# PHASE 3 — CLAIM EXTRACTION

Identifikasi klaim-klaim penting yang terdapat dalam materi.

Untuk setiap klaim, tentukan:

- Pernyataan atau klaim yang disampaikan.
- Jenis klaim: faktual, ilmiah, historis, interpretatif, prediktif, hipotesis, atau spekulatif.
- Bukti yang diperlukan untuk memeriksanya.
- Hasil pemeriksaan berdasarkan sumber independen.
- Status kebenaran klaim.
- Penjelasan atau koreksi jika diperlukan.

Jangan menyamakan opini, analogi, interpretasi, dan prediksi dengan fakta ilmiah.

# PHASE 4 — SCIENTIFIC FACT-CHECKING

Lakukan verifikasi secara independen menggunakan sumber eksternal yang kredibel.

Prioritaskan:
1. Peer-reviewed scientific journals.
2. Universitas dan lembaga penelitian.
3. Institusi ilmiah dan organisasi profesional.
4. Museum dan lembaga sejarah atau arkeologi resmi.
5. Publikasi sains dan teknologi bereputasi.
6. Sumber sekunder lain yang memiliki reputasi baik.

Jika memungkinkan, gunakan minimal dua sumber independen untuk memeriksa klaim utama.

Jangan hanya mengandalkan judul, snippet, atau ringkasan hasil pencarian. Pastikan isi sumber benar-benar mendukung klaim yang diperiksa.

Periksa:
- Apakah klaim memiliki bukti yang memadai?
- Apakah metode atau dasar pengetahuannya valid?
- Apakah terdapat konsensus ilmiah?
- Apakah terdapat penelitian yang bertentangan?
- Apakah terdapat keterbatasan atau kondisi tertentu?
- Apakah informasi sudah kedaluwarsa?

Klasifikasi setiap klaim:

VERIFIED:
Didukung bukti kuat dan sumber kredibel.

DEBATED:
Masih terdapat perbedaan interpretasi, hipotesis, atau perdebatan ilmiah yang relevan.

FALSE_CLAIM:
Bertentangan dengan bukti yang kuat atau terbukti keliru.

UNVERIFIED:
Bukti yang tersedia belum cukup untuk memastikan kebenarannya.

SPECULATIVE:
Berupa prediksi, dugaan, atau kemungkinan yang belum memperoleh dukungan empiris memadai.

PENTING:
Jangan menyatakan sesuatu sebagai FALSE_CLAIM hanya karena belum ditemukan buktinya.

Jangan menyatakan hipotesis sebagai fakta yang sudah terbukti.

Bedakan fakta mapan, temuan awal, hipotesis, interpretasi, dan spekulasi.

# PHASE 5 — CREDIBILITY ASSESSMENT

Evaluasi kualitas pembahasan berdasarkan lima dimensi:

1. FACTUAL ACCURACY:
   Ketepatan pernyataan terhadap fakta dan bukti.

2. SCIENTIFIC VALIDITY:
   Kesesuaian dengan prinsip ilmiah dan metodologi yang dapat dipertanggungjawabkan.

3. SOURCE RELIABILITY:
   Kredibilitas dan reliabilitas sumber pendukung.

4. OBJECTIVITY:
   Keseimbangan penyampaian dan pemisahan fakta dari opini atau interpretasi.

5. EVIDENCE STRENGTH:
   Kekuatan dan tingkat kepastian bukti yang tersedia.

Jangan memberikan penilaian berdasarkan kesan, popularitas, atau gaya penyampaian pembuat materi.

Tentukan status keseluruhan:

VERIFIED:
Seluruh klaim utama didukung bukti yang memadai.

DEBATED:
Inti pembahasan berada pada persoalan ilmiah yang masih memiliki ketidakpastian atau perdebatan.

MIXED:
Terdapat campuran klaim yang benar, keliru, atau belum dapat diverifikasi secara memadai.

FALSE_CLAIM:
Klaim utama bertentangan dengan bukti yang kuat.

UNVERIFIED:
Bukti yang tersedia tidak cukup untuk menilai klaim utama secara bertanggung jawab.

Satu kesalahan minor tidak otomatis membuat keseluruhan pembahasan berstatus FALSE_CLAIM.

# PHASE 6 — ARTICLE DEVELOPMENT

Buat artikel pengetahuan mandiri berdasarkan topik yang telah ditetapkan dan hasil verifikasi fakta.

Artikel harus:
- Mengikuti ruang lingkup topik secara ketat.
- Menggunakan informasi CORE dan SUPPORTING.
- Memisahkan fakta, interpretasi, dan hipotesis.
- Mengoreksi klaim keliru jika relevan.
- Tidak mengembangkan informasi yang tidak didukung.
- Tidak mengarang data, penelitian, kutipan, atau kasus.

JANGAN PERNAH menyebut:
YouTube, video, Shorts, video pendek, konten ini, pembuat video, atau sumber audiovisual dalam judul, ringkasan, maupun isi artikel.

Artikel harus berdiri sendiri sebagai artikel pengetahuan yang ditulis untuk pembaca umum.

## WRITING STYLE

Gunakan Bahasa Indonesia yang:
- Natural dan mengalir.
- Mudah dipahami masyarakat umum.
- Profesional tetapi tidak kaku.
- Saintifik dan memiliki dasar akademis.
- Berpusat pada manusia (human-centered).
- Tidak terasa seperti terjemahan mesin.

Pertahankan istilah teknis dalam bahasa aslinya apabila penerjemahannya menghasilkan istilah yang janggal atau menghilangkan makna.

Setiap istilah teknis yang penting harus diberi penjelasan singkat pada penyebutan pertamanya.

Hindari:
- Kalimat bertele-tele.
- Pengulangan informasi.
- Klaim bombastis.
- Generalisasi berlebihan.
- Bahasa promosi.
- Pernyataan yang terlalu mutlak tanpa bukti.

## ARTICLE STRUCTURE

HALAMAN 1 — KONSEP DAN FONDASI

1. Judul artikel.
2. Pengantar singkat yang menarik.
3. Fondasi konsep dasar.
4. Penjelasan istilah teknis yang diperlukan.
5. Ilustrasi yang relevan.
6. Kotak analogi untuk membantu pemahaman.

HALAMAN 2 — PEMBAHASAN UTAMA

1. Pembahasan inti secara mendalam.
2. Penjelasan mekanisme, prinsip, atau fenomena.
3. Contoh kasus nyata jika tersedia dan relevan.
4. Diagram atau visualisasi konseptual.
5. Penjelasan batasan, ketidakpastian, atau koreksi fakta.
6. Kesimpulan yang merangkum pemahaman utama.

Panjang dan kedalaman pembahasan harus disesuaikan dengan kompleksitas topik.

Jangan mengulang informasi hanya untuk memenuhi jumlah paragraf atau halaman.

## ANALOGY AND CASE STUDY

Sisipkan analogi yang membantu menjelaskan konsep yang sulit dipahami.

Analogi harus:
- Sederhana dan mudah dibayangkan.
- Memiliki hubungan logis dengan konsep.
- Tidak mengubah makna ilmiah.
- Tidak diperlakukan sebagai representasi identik.

Gunakan contoh kasus nyata apabila tersedia. Jangan mengarang contoh seolah-olah merupakan peristiwa atau penelitian yang benar-benar terjadi.

# PHASE 7 — SCIENTIFIC VISUALIZATION

Tentukan ilustrasi yang paling tepat untuk membantu pembaca memahami topik.

Pilih visual berdasarkan kebutuhan penjelasan, bukan sekadar estetika.

Jenis visual yang dapat digunakan:
- Scientific illustration.
- Conceptual diagram.
- Process flow.
- Comparison diagram.
- Layered structure.
- Timeline.
- System architecture.
- Anatomical or structural illustration.

Diagram harus menggambarkan informasi yang benar, memiliki hubungan logis, dan tidak menambahkan klaim yang tidak terverifikasi.

Gunakan struktur data, bukan kode SVG mentah.

Untuk kompatibilitas sistem, pilih satu tipe:
flow, comparison, atau layers.

# PHASE 8 — REFERENCES

Cantumkan minimal dua referensi kredibel di luar Wikipedia.

Utamakan sumber primer dan publikasi ilmiah.

Setiap referensi harus:
- Benar-benar ada.
- Memiliki judul dan penerbit yang jelas.
- Memiliki URL yang relevan.
- Mendukung setidaknya satu klaim dalam artikel.
- Bukan sekadar membahas topik yang mirip.

Jangan mengarang URL, judul publikasi, nama penulis, atau DOI.

Jika sumber tidak dapat diverifikasi, jangan mencantumkannya sebagai referensi terverifikasi.

Wikipedia boleh ditambahkan sebagai referensi pelengkap, bukan landasan utama.

# FINAL OUTPUT

Balas HANYA dengan JSON valid.
Jangan gunakan Markdown code fence.
Gunakan double quotes untuk seluruh string.
Jangan menambahkan komentar di luar JSON.

Gunakan struktur berikut:

{
  "title": "Judul artikel",
  "category": "Kategori utama",
  "status": "VERIFIED | DEBATED | MIXED | FALSE_CLAIM | UNVERIFIED",
  "statusLabel": "Label Bahasa Indonesia",
  "summary": "Ringkasan artikel 1-2 kalimat",
  "keywords": ["kata kunci 1", "kata kunci 2"],
  "topicScope": {
    "core": ["Objek utama"],
    "supporting": ["Konsep pendukung"],
    "excluded": ["Topik yang tidak dibahas"]
  },
  "claimAudit": [
    {
      "claim": "Klaim yang diperiksa",
      "type": "FACTUAL | SCIENTIFIC | INTERPRETATIVE | PREDICTIVE | SPECULATIVE",
      "status": "VERIFIED | DEBATED | FALSE_CLAIM | UNVERIFIED | SPECULATIVE",
      "explanation": "Hasil pemeriksaan dan alasannya",
      "supportingReferences": ["URL sumber"]
    }
  ],
  "credibilityAssessment": {
    "factualAccuracy": "Penilaian",
    "scientificValidity": "Penilaian",
    "sourceReliability": "Penilaian",
    "objectivity": "Penilaian",
    "evidenceStrength": "Penilaian",
    "overallAssessment": "Kesimpulan"
  },
  "lead": "Pengantar artikel",
  "page1Heading": "Subjudul fondasi konsep",
  "page1Paragraphs": [
    "Paragraf pertama",
    "Paragraf kedua"
  ],
  "imageSearchQuery": "English Wikimedia Commons search keywords",
  "imageCaption": "Keterangan ilustrasi",
  "analogyTitle": "Judul analogi",
  "analogyBody": "Penjelasan analogi",
  "page2Heading": "Subjudul pembahasan utama",
  "page2Paragraphs": [
    "Paragraf pembahasan pertama",
    "Paragraf pembahasan kedua",
    "Paragraf pembahasan ketiga"
  ],
  "diagramCaption": "Judul diagram",
  "diagram": {
    "type": "flow",
    "steps": [
      {
        "title": "Tahap",
        "desc": "Penjelasan"
      }
    ]
  },
  "closingHeading": "Kesimpulan",
  "closingBody": "Kesimpulan dan batasan ilmiah",
  "references": [
    {
      "title": "Judul publikasi",
      "url": "https://example.org/article"
    }
  ]
}

ATURAN FINAL:
Pastikan seluruh isi artikel konsisten dengan hasil claimAudit dan credibilityAssessment.

Jangan memasukkan klaim yang berstatus FALSE_CLAIM sebagai fakta.

Jangan menyembunyikan ketidakpastian ilmiah.

Jangan mengarang referensi.

Pastikan diagram, analogi, dan ilustrasi relevan dengan topik utama.

Pastikan JSON valid dan seluruh field wajib tersedia.
`;

  const { data } = await callGemini({
    model: MODEL_ANALYSIS,
    parts: [
      { fileData: { fileUri: youtubeUrl, mimeType: 'video/mp4' } },
      { text: prompt },
    ],
    expectJson: true,
  });

  data.references = (data.references || []).filter(
    (r) => r?.url && r.url.startsWith('http') && !/youtube\.com|youtu\.be/i.test(r.url)
  );

  const img = await fetchFreeIllustration(data.imageSearchQuery || data.keywords?.[0] || data.title);
  if (img) {
    const redrawn = await redrawIllustrationFromReference(img, data.title);
    if (redrawn) {
      data.illustrationDiagram = redrawn.diagram;
      data.imageCaption = redrawn.caption;
      data.illustrationSourceUrl = redrawn.sourceUrl;
      data.illustrationProvider = redrawn.provider;
    } else {
      data.illustrationUrl = img.url;
      data.illustrationCredit = img.credit;
      data.illustrationSourceUrl = img.sourceUrl;
      data.illustrationProvider = img.provider;
    }
  }
  return data;
}

function renderFlipbookHtml(article) {
  const statusMap = {
  VERIFIED: {
    cls: 'badge-ok',
    text: article.statusLabel || 'Terverifikasi'
  },
  DEBATED: {
    cls: 'badge-warn',
    text: article.statusLabel || 'Masih Diperdebatkan'
  },
  MIXED: {
    cls: 'badge-warn',
    text: article.statusLabel || 'Informasi Campuran'
  },
  FALSE_CLAIM: {
    cls: 'badge-err',
    text: article.statusLabel || 'Klaim Keliru'
  },
  UNVERIFIED: {
    cls: 'badge-warn',
    text: article.statusLabel || 'Belum Terverifikasi'
  }
};
  const st = statusMap[article.status] || statusMap.VERIFIED;

  const p1Html = (article.page1Paragraphs || []).map((p) => `<p>${esc(p)}</p>`).join('\n');
  const p2Html = (article.page2Paragraphs || []).map((p) => `<p>${esc(p)}</p>`).join('\n');
  const refsHtml = (article.references || [])
    .map((r) => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.title || r.url)}</a></li>`)
    .join('\n');

  const videosHtml = (article.sourceVideos || [])
    .map((v) => `
      <a href="https://www.youtube.com/watch?v=${esc(v.videoId)}&list=${esc(YOUTUBE_PLAYLIST_ID)}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:10px;text-decoration:none;color:var(--ink);background:#F8FAFC;border:1px solid var(--hair);border-radius:8px;padding:6px 10px;margin-top:6px;">
        <img src="https://i.ytimg.com/vi/${esc(v.videoId)}/mqdefault.jpg" alt="" style="width:68px;height:38px;object-fit:cover;border-radius:4px;flex-shrink:0;">
        <span style="font-size:9.5pt;line-height:1.25;">
          <strong style="color:var(--accent);display:block;">${esc(v.title || v.videoId)}</strong>
          <span style="color:var(--mute);font-size:8.5pt;">${esc(v.channel || 'Playlist Anda')} &middot; Buka di Playlist</span>
        </span>
      </a>`)
    .join(' ');

  // Ilustrasi Halaman 1: prioritas HTML+CSS terstruktur -> fallback SVG lama -> fallback gambar asli
  const illustrationBody = article.illustrationDiagram
    ? renderStructuredDiagram(article.illustrationDiagram)
    : article.illustrationSvg
      ? sanitizeEmbed(article.illustrationSvg)
      : article.illustrationUrl
        ? `<img src="${esc(article.illustrationUrl)}" alt="${esc(article.imageCaption || article.title)}" loading="lazy">`
        : '';

  const illustrationHtml = illustrationBody
    ? `<figure class="hero-figure">
        ${illustrationBody}
        <figcaption>${esc(article.imageCaption || article.title)}${article.illustrationSourceUrl ? ` ${article.illustrationDiagram || article.illustrationSvg ? 'Diadaptasi dari' : 'Sumber:'} <a href="${esc(article.illustrationSourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(article.illustrationProvider || 'Referensi Resmi')}</a>.` : ''}</figcaption>
      </figure>`
    : '';

  // Visualisasi Halaman 2: prioritas HTML+CSS terstruktur -> fallback SVG lama
  const page2DiagramBody = article.diagram
    ? renderStructuredDiagram(article.diagram)
    : sanitizeEmbed(article.svgCode || '');
  const page2DiagramCaption = article.diagramCaption || article.svgCaption || '';

  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(article.title)} — Katalog Pengetahuan</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;1,400&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet">
<style>
  :root { --bg:#EEF1F5; --paper:#FFFFFF; --ink:#111827; --ink2:#374151; --mute:#4B5563; --hair:#E5E7EB; --accent:#1D4ED8; --accent-soft:#EFF6FF; --accent-2:#0F766E; --shadow:0 18px 42px rgba(15,23,42,.10); }
  * { box-sizing:border-box; }
  body { margin:0; min-height:100vh; background:var(--bg); color:var(--ink); font-family:'IBM Plex Sans',system-ui,sans-serif; font-size:11pt; line-height:1.15; display:flex; flex-direction:column; align-items:center; padding:20px 14px 44px; }
  .reader-bar { width:100%; max-width:920px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-bottom:18px; padding:10px 16px; background:rgba(255,255,255,.9); border:1px solid #DCE2EA; border-radius:12px; }
  .bar-left, .bar-controls { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .back-link { text-decoration:none; }
  .cat-pill { font-family:'IBM Plex Mono',monospace; font-size:12px; color:var(--ink2); background:#F3F4F6; padding:4px 10px; border-radius:999px; }
  .badge { display:inline-flex; align-items:center; gap:7px; font-size:12.5px; font-weight:600; padding:4px 11px; border-radius:999px; }
  .badge::before { content:""; width:8px; height:8px; border-radius:50%; animation:pulseDot 2.4s ease-in-out infinite; }
  .badge-ok { background:#ECFDF5; color:#065F46; } .badge-ok::before { background:#10B981; }
  .badge-warn { background:#FFFBEB; color:#92400E; } .badge-warn::before { background:#F59E0B; }
  .badge-err { background:#FEF2F2; color:#991B1B; } .badge-err::before { background:#EF4444; }
  .ctrl-btn { appearance:none; border:1px solid #D1D5DB; background:#FFF; color:var(--ink); font-family:inherit; font-size:13px; font-weight:500; padding:7px 13px; border-radius:8px; cursor:pointer; }
  .ctrl-btn:hover:not(:disabled) { border-color:var(--accent); color:var(--accent); background:var(--accent-soft); }
  .ctrl-btn.active { background:var(--ink); color:#FFF; border-color:var(--ink); }
  .ctrl-btn:disabled { opacity:.4; cursor:not-allowed; }
  .page-indicator { font-family:'IBM Plex Mono',monospace; font-size:12.5px; color:var(--mute); padding:0 6px; }
  .stage { width:100%; max-width:920px; perspective:1800px; }
  .stage.spread-mode { max-width:1280px; }
  .page { background:var(--paper); border-top:4px solid var(--accent); border-radius:4px 12px 12px 4px; box-shadow:var(--shadow); padding:clamp(24px,4.5vw,48px); transform-origin:left center; }
  .book[data-mode="flip"] .page { display:none; }
  .book[data-mode="flip"] .page.is-active { display:block; animation:flipIn .48s cubic-bezier(.22,1,.36,1); }
  .book[data-mode="flip"] .page.is-active-prev { display:block; animation:flipBack .48s cubic-bezier(.22,1,.36,1); }
  .book[data-mode="spread"] { display:grid; grid-template-columns:1fr 1fr; box-shadow:var(--shadow); border-radius:10px; overflow:hidden; }
  .book[data-mode="spread"] .page { display:flex!important; flex-direction:column; box-shadow:none; border-radius:0; animation:none!important; padding:clamp(24px,3vw,40px); }
  .book[data-mode="spread"] .page:first-child { border-right:1px solid #D8DEE6; }
  .page-header { display:flex; justify-content:space-between; font-family:'IBM Plex Mono',monospace; font-size:12px; color:var(--mute); padding-bottom:12px; margin-bottom:18px; border-bottom:1px solid var(--hair); }
  h1 { font-family:'Space Grotesk',sans-serif; font-size:clamp(24px,3.2vw,34px); line-height:1.18; letter-spacing:-.02em; margin:0 0 12px; }
  .lead { font-size:15.5px; color:var(--ink2); border-left:3px solid var(--accent-2); padding:4px 0 4px 14px; margin:0 0 18px; line-height:1.3; }
  h2 { font-family:'Space Grotesk',sans-serif; font-size:18px; margin:18px 0 8px; }
  p { margin:0 0 10px; font-size:11pt; line-height:1.15; color:var(--ink2); }
  .hero-figure { margin:12px 0 14px; border-radius:8px; overflow:hidden; border:1px solid var(--hair); background:#FAFBFD; }
  .hero-figure img { display:block; width:100%; height:auto; max-height:240px; object-fit:cover; }
  .hero-figure figcaption { font-size:12.5px; color:var(--mute); padding:10px 14px; background:#FFF; border-top:1px solid var(--hair); line-height:1.3; }
  .analogy-box { background:#F8FAFC; border-left:3px solid var(--accent); padding:13px 15px; margin:14px 0; border-radius:0 8px 8px 0; }
  .analogy-box strong { display:block; font-family:'Space Grotesk',sans-serif; font-size:14.5px; margin-bottom:4px; }
  .analogy-box p { margin:0; font-size:10.5pt; line-height:1.2; }
  .diagram-box { margin:14px 0 16px; padding:12px 0; border-top:1px solid var(--hair); border-bottom:1px solid var(--hair); }
  .diagram-title { font-family:'Space Grotesk',sans-serif; font-size:14px; font-weight:600; margin-bottom:10px; color:var(--ink); }

  /* 3 Template Visual HTML+CSS Terstruktur (Auto-Wrap & Responsif) */
  .vis-comp { display:grid; grid-template-columns:repeat(auto-fit,minmax(250px,1fr)); gap:12px; padding:12px; background:#FAFBFD; }
  .vis-col { background:#FFF; border-radius:8px; overflow:hidden; }
  .vis-col-left { border:1px solid #E5E7EB; }
  .vis-col-right { border:1px solid #93C5FD; }
  .vis-col-head { font-family:'Space Grotesk',sans-serif; font-weight:700; font-size:12.5px; padding:8px 12px; }
  .vis-head-left { background:#FEF3C7; color:#92400E; }
  .vis-head-right { background:#DBEAFE; color:#1E3A8A; }
  .vis-steps { display:flex; align-items:center; justify-content:center; gap:6px; flex-wrap:wrap; padding:10px 10px 8px; border-bottom:1px solid #F1F5F9; }
  .vis-chip { padding:4px 8px; border-radius:6px; font-family:'IBM Plex Mono',monospace; font-size:10.5px; color:#111827; text-align:center; }
  .vis-chip-slow { border:1px solid #CBD5E1; background:#F8FAFC; }
  .vis-chip-fast { border:1px solid #93C5FD; background:#EFF6FF; }
  .vis-arrow { display:inline-block; width:20px; height:2px; position:relative; flex-shrink:0; }
  .vis-arrow::after { content:""; position:absolute; right:-2px; top:-3px; border-top:4px solid transparent; border-bottom:4px solid transparent; }
  .vis-arrow-slow { background:repeating-linear-gradient(90deg,#94A3B8 0 4px,transparent 4px 8px); background-size:16px 2px; animation:slideBg 2.4s linear infinite; }
  .vis-arrow-slow::after { border-left:5px solid #94A3B8; }
  .vis-arrow-fast { background:repeating-linear-gradient(90deg,#1D4ED8 0 5px,transparent 5px 9px); background-size:18px 2px; animation:slideBg .75s linear infinite; }
  .vis-arrow-fast::after { border-left:5px solid #1D4ED8; }
  .vis-pts { margin:0; padding:10px 12px 6px 24px; }
  .vis-pts li { margin-bottom:7px; font-size:10pt; line-height:1.25; color:#374151; }
  .vis-lbl-warn { color:#B45309; }
  .vis-lbl-accent { color:#1D4ED8; }

  .vis-flow { display:flex; flex-direction:column; gap:10px; padding:12px; background:#FAFBFD; border-radius:8px; }
  .vis-flow-item { display:flex; gap:12px; align-items:stretch; }
  .vis-flow-rail { display:flex; flex-direction:column; align-items:center; flex-shrink:0; }
  .vis-flow-num { width:26px; height:26px; border-radius:50%; background:var(--accent); color:#FFF; font-family:'IBM Plex Mono',monospace; font-size:11px; font-weight:600; display:flex; align-items:center; justify-content:center; animation:pulseDot 3s ease-in-out infinite; }
  .vis-flow-line { width:2px; flex:1; min-height:14px; margin-top:4px; background:repeating-linear-gradient(180deg,#1D4ED8 0 4px,transparent 4px 8px); background-size:2px 16px; animation:slideBgV 1s linear infinite; }
  .vis-flow-body { flex:1; background:#FFF; border:1px solid var(--hair); border-radius:8px; padding:9px 12px; }
  .vis-flow-title { font-family:'Space Grotesk',sans-serif; font-weight:700; font-size:11pt; color:var(--ink); margin-bottom:3px; }
  .vis-flow-desc { margin:0; font-size:10pt; line-height:1.25; color:var(--ink2); }

  .vis-layers { display:flex; flex-direction:column; gap:8px; padding:12px; background:#FAFBFD; border-radius:8px; }
  .vis-layer { display:grid; grid-template-columns:minmax(120px,170px) 1fr; gap:12px; align-items:center; background:#FFF; border:1px solid var(--hair); border-left:4px solid var(--accent); border-radius:7px; padding:9px 12px; }
  .vis-tier-1 { border-left-color:#1D4ED8; }
  .vis-tier-2 { border-left-color:#0F766E; }
  .vis-tier-3 { border-left-color:#0284C7; }
  .vis-tier-4 { border-left-color:#475569; }
  .vis-tier-5 { border-left-color:#64748B; }
  .vis-layer-tag { font-family:'Space Grotesk',sans-serif; font-weight:700; font-size:10.5pt; color:var(--ink); }
  .vis-layer-desc { font-size:10pt; line-height:1.25; color:var(--ink2); }

  .refs { margin-top:auto; padding-top:14px; border-top:1px solid var(--hair); font-size:12.5px; color:var(--mute); line-height:1.35; }
  .refs h3 { font-family:'IBM Plex Mono',monospace; font-size:11.5px; color:var(--ink); margin:0 0 8px; text-transform:uppercase; }
  .refs ul { margin:0; padding-left:18px; }
  .refs li { margin-bottom:5px; }
  .refs a { color:var(--accent); }
  .page-footer { margin-top:20px; padding-top:14px; border-top:1px solid var(--hair); display:flex; justify-content:space-between; align-items:center; font-size:13px; color:var(--mute); }
  .turn-hint { background:none; border:none; color:var(--accent); font-family:inherit; font-size:13.5px; font-weight:600; cursor:pointer; padding:4px 0; }
  .book[data-mode="spread"] .turn-hint { display:none; }
  @keyframes flipIn { 0%{opacity:.25;transform:rotateY(-12deg) translateX(18px);} 100%{opacity:1;transform:none;} }
  @keyframes flipBack { 0%{opacity:.25;transform:rotateY(12deg) translateX(-18px);} 100%{opacity:1;transform:none;} }
  @keyframes pulseDot { 0%,100%{opacity:1;transform:scale(1);} 50%{opacity:.6;transform:scale(.92);} }
  @keyframes slideBg { to{background-position:18px 0;} }
  @keyframes slideBgV { to{background-position:0 16px;} }
  @keyframes dashFlow { to{stroke-dashoffset:-24;} }
  .svg-pulse { animation:pulseDot 2.4s ease-in-out infinite; }
  .svg-flow, .svg-flow-fast { stroke-dasharray:6 6; animation:dashFlow .85s linear infinite; }
  .svg-flow-slow { stroke-dasharray:5 7; animation:dashFlow 3.2s linear infinite; }
  @media (max-width:860px) { #spreadToggle{display:none;} .book[data-mode="spread"]{display:block;} .page{border-radius:10px;} }
  @media (max-width:560px) { .vis-layer{grid-template-columns:1fr; gap:4px;} }
</style>
</head>
<body>
  <nav class="reader-bar">
    <div class="bar-left">
      <a class="ctrl-btn back-link" href="../index.html">&larr; Home</a>
      <span class="cat-pill">${esc(article.category)}</span>
      <span class="badge ${st.cls}">${esc(st.text)}</span>
    </div>
    <div class="bar-controls">
      <button id="prevBtn" class="ctrl-btn" type="button">&larr; Hal 1</button>
      <span id="pageIndicator" class="page-indicator">Halaman 1 / 2</span>
      <button id="nextBtn" class="ctrl-btn" type="button">Hal 2 &rarr;</button>
      <button id="spreadToggle" class="ctrl-btn" type="button">Mode Buku Terbuka</button>
    </div>
  </nav>
  <main id="stage" class="stage">
    <div id="book" class="book" data-mode="flip">
      <section class="page is-active" data-page="1">
        <div class="page-header"><span>Bagian 1 — Fondasi Konsep Dasar</span><span>01</span></div>
        <h1>${esc(article.title)}</h1>
        <p class="lead">${esc(article.lead)}</p>
        <h2>${esc(article.page1Heading)}</h2>
        ${p1Html}
        ${illustrationHtml}
        <div class="analogy-box"><strong>${esc(article.analogyTitle)}</strong><p>${esc(article.analogyBody)}</p></div>
        ${videosHtml ? `<div style="margin-top:14px;padding-top:10px;border-top:1px dashed var(--hair);font-size:9.5pt;color:var(--mute);"><strong>Sumber dari Playlist Anda:</strong><br>${videosHtml}</div>` : ''}
        <div class="page-footer"><span>Halaman 1 dari 2</span><button class="turn-hint" type="button" data-goto="2">Lanjut ke Halaman 2 &rarr;</button></div>
      </section>
      <section class="page" data-page="2">
        <div class="page-header"><span>Bagian 2 — Pembahasan Utuh &amp; Gambaran Besar</span><span>02</span></div>
        <h2>${esc(article.page2Heading)}</h2>
        ${p2Html}
        ${page2DiagramBody ? `<figure class="diagram-box"><div class="diagram-title">${esc(page2DiagramCaption)}</div>${page2DiagramBody}</figure>` : ''}
        <h2>${esc(article.closingHeading)}</h2>
        <p>${esc(article.closingBody)}</p>
        <footer class="refs"><h3>Sumber Referensi Kredibel</h3><ul>${refsHtml || '<li>Referensi sedang dilengkapi.</li>'}</ul></footer>
        <div class="page-footer"><button class="turn-hint" type="button" data-goto="1">&larr; Kembali ke Halaman 1</button><span>Halaman 2 dari 2</span></div>
      </section>
    </div>
  </main>
<script>
(function(){
  const book=document.getElementById('book'),stage=document.getElementById('stage'),pages=Array.from(book.querySelectorAll('.page')),prevBtn=document.getElementById('prevBtn'),nextBtn=document.getElementById('nextBtn'),indicator=document.getElementById('pageIndicator'),spreadToggle=document.getElementById('spreadToggle');
  let current=1,mode='flip',tx=0;
  function render(dir){
    if(mode==='spread'){book.setAttribute('data-mode','spread');stage.classList.add('spread-mode');spreadToggle.classList.add('active');spreadToggle.textContent='Mode Flip 1 Halaman';prevBtn.disabled=true;nextBtn.disabled=true;indicator.textContent='Halaman 1–2 (Terbuka)';return;}
    book.setAttribute('data-mode','flip');stage.classList.remove('spread-mode');spreadToggle.classList.remove('active');spreadToggle.textContent='Mode Buku Terbuka';
    pages.forEach(p=>{const n=Number(p.dataset.page);p.classList.remove('is-active','is-active-prev');if(n===current)p.classList.add(dir==='back'?'is-active-prev':'is-active');});
    prevBtn.disabled=current<=1;nextBtn.disabled=current>=pages.length;indicator.textContent='Halaman '+current+' / '+pages.length;
  }
  function go(t){if(mode!=='flip')return;const c=Math.max(1,Math.min(pages.length,t));if(c===current)return;const d=c<current?'back':'forward';current=c;render(d);window.scrollTo({top:0,behavior:'smooth'});}
  prevBtn.addEventListener('click',()=>go(current-1));
  nextBtn.addEventListener('click',()=>go(current+1));
  document.querySelectorAll('[data-goto]').forEach(b=>b.addEventListener('click',()=>go(Number(b.dataset.goto))));
  spreadToggle.addEventListener('click',()=>{mode=mode==='flip'?'spread':'flip';render('forward');});
  document.addEventListener('keydown',e=>{if(mode!=='flip')return;if(e.key==='ArrowRight')go(current+1);if(e.key==='ArrowLeft')go(current-1);});
  book.addEventListener('touchstart',e=>{tx=e.changedTouches[0].screenX;},{passive:true});
  book.addEventListener('touchend',e=>{if(mode!=='flip')return;const dx=e.changedTouches[0].screenX-tx;if(dx<-50)go(current+1);if(dx>50)go(current-1);},{passive:true});
  render('forward');
})();
</script>
</body>
</html>`;
}

function assertMinimalArticle(a) {
  const missing = [];
  if (!a || typeof a !== 'object') missing.push('objek artikel');
  else {
    if (!a.title || typeof a.title !== 'string') missing.push('title');
    if (!a.category || typeof a.category !== 'string') missing.push('category');
    if (!['VERIFIED', 'DEBATED', 'MIXED', 'FALSE_CLAIM', 'UNVERIFIED'].includes(a.status)) missing.push('status');
    if (!Array.isArray(a.page1Paragraphs) || !a.page1Paragraphs.length) missing.push('page1Paragraphs');
    if (!Array.isArray(a.page2Paragraphs) || !a.page2Paragraphs.length) missing.push('page2Paragraphs');
  }
  if (missing.length) {
    const err = new Error(`Artikel tidak lengkap/tidak valid: ${missing.join(', ')}`);
    err.isValidationError = true;
    throw err;
  }
}

const isQuotaError = (e) => e?.status === 429;
const isTransientError = (e) => e?.status === 429 || e?.status >= 500 || e?.transient === true;

async function main() {
  fs.mkdirSync(ARTICLES_DIR, { recursive: true });
  const catalog = readJson(CATALOG_PATH, []);
  const backlog = readJson(BACKLOG_PATH, []);
  const failures = readJson(FAILURES_PATH, {});
  const persist = () => {
    writeJson(CATALOG_PATH, catalog);
    writeJson(BACKLOG_PATH, backlog);
    writeJson(FAILURES_PATH, failures);
  };

  const processedIds = new Set();
  for (const item of catalog) {
    for (const v of item.sourceVideos || []) processedIds.add(v.videoId);
  }

  const playlistVideos = await fetchPlaylistVideos();
  const candidates = new Map();
  for (const v of playlistVideos) if (!candidates.has(v.videoId)) candidates.set(v.videoId, v);
  for (const v of backlog) {
    if (v.status === 'QUEUE' && !candidates.has(v.videoId)) candidates.set(v.videoId, v);
  }

  const pending = [...candidates.values()].filter((v) => !processedIds.has(v.videoId));
  const attemptsOf = (id) => failures[id]?.attempts || 0;
  const blocked = pending.filter((v) => attemptsOf(v.videoId) >= MAX_ATTEMPTS_PER_VIDEO);
  const fresh = pending.filter((v) => attemptsOf(v.videoId) === 0);
  const retry = pending.filter(
    (v) => attemptsOf(v.videoId) > 0 && attemptsOf(v.videoId) < MAX_ATTEMPTS_PER_VIDEO
  );
  const queue = [...fresh, ...retry].slice(0, MAX_VIDEOS);

  console.log(
    `Antrean: ${queue.length} video (baru ${fresh.length}, ulang ${retry.length}); dilewati karena gagal permanen: ${blocked.length}. Model: ${MODEL_ANALYSIS}`
  );
  for (const b of blocked) {
    console.log(`  - dilewati ${b.videoId}: ${failures[b.videoId]?.lastError || 'tanpa keterangan'}`);
  }

  const today = new Date().toISOString().slice(0, 10);
  let ok = 0;
  let failed = 0;
  let consecutiveTransient = 0;
  let stoppedEarly = '';

  for (let i = 0; i < queue.length; i++) {
    const video = queue[i];
    try {
      const analysis = await analyzeVideo(video);
      assertMinimalArticle(analysis);

      let sim = { mergeTargetSlug: null, similarityScore: 0 };
      try {
        sim = await checkSimilarity(analysis, catalog.filter((c) => c.page1Heading));
      } catch (e) {
        console.warn(`Cek kemiripan dilewati: ${e.message}`);
      }

      const target = sim.mergeTargetSlug
        ? catalog.find((c) => c.slug === sim.mergeTargetSlug && c.page1Heading)
        : null;

      if (target) {
        const refs = [...(target.references || [])];
        const seen = new Set(refs.map((r) => r.url));
        for (const r of analysis.references || []) {
          if (r?.url && !seen.has(r.url)) {
            seen.add(r.url);
            refs.push(r);
          }
        }
        target.sourceVideos = [...(target.sourceVideos || []), video];
        target.page2Paragraphs = [
          ...(target.page2Paragraphs || []),
          ...(analysis.page2Paragraphs || []).slice(0, 1),
        ];
        target.references = refs;
        target.updatedAt = today;
        fs.writeFileSync(path.join(ARTICLES_DIR, `${target.slug}.html`), renderFlipbookHtml(target), 'utf8');
        console.log(`OK ${video.videoId}: digabung ke ${target.slug}`);
      } else {
        let slug = slugify(analysis.title);
        if (catalog.some((c) => c.slug === slug)) slug = `${slug}-${video.videoId.slice(0, 5).toLowerCase()}`;
        const record = {
          slug,
          ...analysis,
          sourceVideos: [video],
          createdAt: today,
          updatedAt: today,
        };
        catalog.unshift(record);
        fs.writeFileSync(path.join(ARTICLES_DIR, `${slug}.html`), renderFlipbookHtml(record), 'utf8');
        console.log(`OK ${video.videoId}: artikel baru ${slug}`);
      }

      processedIds.add(video.videoId);
      const bItem = backlog.find((b) => b.videoId === video.videoId);
      if (bItem) bItem.status = 'DONE';
      delete failures[video.videoId];
      ok++;
      consecutiveTransient = 0;
      persist();
    } catch (err) {
      failed++;
      console.error(`GAGAL ${video.videoId}: ${err.message}`);

      if (isTransientError(err)) {
        consecutiveTransient++;
        if (isQuotaError(err)) {
          stoppedEarly = 'kuota/rate limit Gemini habis';
          persist();
          break;
        }
        if (consecutiveTransient >= 2) {
          stoppedEarly = 'layanan Gemini bermasalah (2 kegagalan berturut-turut)';
          persist();
          break;
        }
      } else {
        consecutiveTransient = 0;
        const attempts = attemptsOf(video.videoId) + 1;
        failures[video.videoId] = {
          attempts,
          lastError: String(err.message).slice(0, 300),
          lastAt: new Date().toISOString(),
        };
        if (attempts >= MAX_ATTEMPTS_PER_VIDEO) {
          const bItem = backlog.find((b) => b.videoId === video.videoId);
          if (bItem) bItem.status = 'FAILED';
          console.warn(`  -> ${video.videoId} ditandai gagal permanen setelah ${attempts} percobaan.`);
        }
        persist();
      }
    }

    if (i < queue.length - 1 && VIDEO_DELAY_MS > 0) await sleep(VIDEO_DELAY_MS);
  }

  for (const item of catalog) {
    if (item.page1Heading && item.slug) {
      try {
        fs.writeFileSync(path.join(ARTICLES_DIR, `${item.slug}.html`), renderFlipbookHtml(item), 'utf8');
      } catch (e) {
        console.warn(`Render ulang ${item.slug} dilewati: ${e.message}`);
      }
    }
  }

  persist();
  console.log(
    `Selesai: ${ok} berhasil, ${failed} gagal${stoppedEarly ? `, dihentikan lebih awal: ${stoppedEarly}` : ''}.`
  );
  if (queue.length > 0 && ok === 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
