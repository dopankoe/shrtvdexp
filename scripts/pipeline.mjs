import fs from 'node:fs';
import path from 'node:path';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;
const YOUTUBE_PLAYLIST_ID = process.env.YOUTUBE_PLAYLIST_ID;
const MODEL_ANALYSIS = process.env.GEMINI_MODEL_ANALYSIS || 'gemini-3.8-flash';
const MODEL_LITE = process.env.GEMINI_MODEL_LITE || 'gemini-3.5-flash-lite';
const MAX_VIDEOS = Number(process.env.MAX_VIDEOS_PER_RUN || 5);

const CATALOG_PATH = path.resolve('data/catalog.json');
const BACKLOG_PATH = path.resolve('data/backlog.json');
const ARTICLES_DIR = path.resolve('articles');

if (!GEMINI_API_KEY || !YOUTUBE_API_KEY || !YOUTUBE_PLAYLIST_ID) {
  console.error('Env wajib belum lengkap: GEMINI_API_KEY, YOUTUBE_API_KEY, YOUTUBE_PLAYLIST_ID');
  process.exit(1);
}

const readJson = (file, fallback) =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;

const writeJson = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
};

const slugify = (text) =>
  String(text || 'artikel')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 72);

const esc = (str) =>
  String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

async function fetchPlaylistVideos() {
  const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('playlistId', YOUTUBE_PLAYLIST_ID);
  url.searchParams.set('maxResults', '50');
  url.searchParams.set('key', YOUTUBE_API_KEY);

  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube playlistItems error: ${res.status} ${await res.text()}`);
  const data = await res.json();

  return (data.items || [])
    .map((item) => ({
      videoId: item.snippet?.resourceId?.videoId,
      title: item.snippet?.title || '',
      channel: item.snippet?.videoOwnerChannelTitle || '',
      publishedAt: item.snippet?.publishedAt || '',
      source: 'playlist',
    }))
    .filter((v) => v.videoId && v.title !== 'Deleted video' && v.title !== 'Private video');
}

// Ambil foto/ilustrasi asli kredibel dari internet (Wikimedia Commons API + cadangan Openverse CC, 100% gratis tanpa API Key)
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
        if (imgUrl && /\.(jpg|jpeg|png|webp)(\?|$)/i.test(imgUrl)) {
          const credit = info?.extmetadata?.Artist?.value?.replace(/<[^>]+>/g, '').trim() || 'Wikimedia Commons';
          const sourceUrl = info?.descriptionurl || 'https://commons.wikimedia.org/';
          return { url: imgUrl, credit, sourceUrl, provider: 'Wikimedia Commons' };
        }
      }
    }
  } catch (e) {
    console.warn('Pencarian ilustrasi Wikimedia dilewati:', e.message);
  }

  // Fallback gratis: Openverse API (foto/diagram berlisensi Creative Commons dari museum, NASA, universitas)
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


// Buat ulang ilustrasi SVG orisinal berbasis gambar referensi resmi (tanpa menyalin mentah gambar aslinya)
async function redrawIllustrationFromReference(refImg, topicTitle) {
  if (!refImg?.url) return null;
  try {
    const imgRes = await fetch(refImg.url, { headers: { 'User-Agent': 'KnowledgeCatalogBot/1.0' } });
    if (!imgRes.ok) return null;
    const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return null;
    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (buf.length > 4_000_000) return null;

    const prompt = `Pelajari struktur, konsep, dan komponen pada gambar referensi resmi terlampir terkait topik "${topicTitle}".
Buat ulang (redraw) menjadi SATU infografis SVG vektor bergaya editorial perbandingan dua kolom ("Pola Lama / Masalah Dasar" di kiri dengan header #FEF3C7 melawan "Solusi / Paradigma Baru" di kanan dengan header #DBEAFE, viewBox="0 0 760 238", latar #FAFBFD, aksen #1D4ED8 dan #0F766E). Sertakan blok komponen dengan panah alur beranimasi ("svg-flow-slow" vs "svg-flow-fast") serta 3 poin keterangan singkat yang mudah dipahami awam dalam Bahasa Indonesia natural sambil mempertahankan istilah teknis asli bahasa Inggris.
JANGAN menyalin mentah atau menjiplak logo/merek; fokuslah merekonstruksi diagram/konsep ilmiahnya secara akurat dan mudah dipahami.
Balas HANYA JSON: {"redrawSvg": "<svg viewBox=\\"0 0 760 238\\" width=\\"100%\\" xmlns=\\"http://www.w3.org/2000/svg\\">...</svg>", "redrawCaption": "Keterangan singkat 1 kalimat"}`;

    const { data } = await callGemini({
      model: MODEL_ANALYSIS,
      parts: [
        { inlineData: { mimeType: contentType.split(';')[0], data: buf.toString('base64') } },
        { text: prompt },
      ],
      useSearchGrounding: false,
      expectJson: true,
    });
    if (data?.redrawSvg && data.redrawSvg.includes('<svg')) {
      return {
        svg: data.redrawSvg,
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

async function callGemini({ model, parts, useSearchGrounding = false, expectJson = true, attempt = 1 }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.35,
      ...(expectJson ? { responseMimeType: 'application/json' } : {}),
    },
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    // Auto-retry hingga 3 kali jika server sibuk (503) atau kena batas per menit (429)
    if ((res.status === 503 || res.status === 429) && attempt <= 3) {
      const waitSec = attempt * 15;
      console.warn(`Model ${model} sibuk (${res.status}), coba ulang #${attempt} dalam ${waitSec} detik...`);
      await new Promise((r) => setTimeout(r, waitSec * 1000));
      return callGemini({ model, parts, useSearchGrounding: false, expectJson, attempt: attempt + 1 });
    }
    // Jika gemini-3.8-flash masih 503 setelah 3x retry, otomatis pindah ke gemini-3.6-flash (gratis)
    if (res.status === 503 && model === 'gemini-3.8-flash') {
      console.warn('gemini-3.8-flash masih padat, beralih otomatis ke gemini-3.6-flash...');
      return callGemini({ model: 'gemini-3.6-flash', parts, useSearchGrounding: false, expectJson, attempt: 1 });
    }
    throw new Error(`Gemini API (${model}) error ${res.status}: ${errText}`);
  }

  const data = await res.json();
  const rawText = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') || '';
  if (!expectJson) return { text: rawText, groundingLinks: [] };

  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  const jsonStart = cleaned.indexOf('{');
  const jsonEnd = cleaned.lastIndexOf('}');
  return { data: JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1)), groundingLinks: [] };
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
    useSearchGrounding: false,
    expectJson: true,
  });

  if (data.similarityScore >= 85 && data.mergeTargetSlug) return data;
  return { mergeTargetSlug: null, similarityScore: data.similarityScore || 0 };
}

async function analyzeVideo(video) {
  const youtubeUrl = `https://www.youtube.com/watch?v=${video.videoId}`;
  const prompt = `Anda adalah penulis sains & teknologi populer kelas majalah editorial sekaligus pemeriksa fakta (fact-checker) yang teliti.
Pelajari materi dari tautan video yang dilampirkan secara menyeluruh (audio dan visual).

ATURAN PENULISAN WAJIB:
1. GAYA BAHASA & ISTILAH: Tulis dalam Bahasa Indonesia yang natural, mengalir, manusiawi, mudah dipahami orang awam, namun tetap profesional. DILARANG menerjemahkan istilah khusus/teknis secara kaku atau janggal ke Bahasa Indonesia (contoh: jangan menerjemahkan High Bandwidth Memory menjadi "memori bertumpuk" atau processor menjadi "otak hitung"). Pertahankan istilah asli bahasa Inggrisnya (seperti HBM, RAM, GPU, bandwidth, silicon interposer) lalu jelaskan fungsinya dengan kalimat Bahasa Indonesia yang luwes.
2. LARANGAN KERAS: JANGAN PERNAH menyebut "YouTube", "video", "video pendek", "Shorts", atau "konten ini" di mana pun di dalam artikel. Tulis seolah-olah ini adalah artikel pengetahuan mandiri di sebuah majalah digital.
3. VERIFIKASI FAKTA 3 TINGKAT:
   - "VERIFIED": Fakta valid dan selaras dengan sumber kredibel.
   - "DEBATED": Khusus topik misteri/hipotesis ilmiah belum final; sajikan fakta terkonfirmasi berdampingan dengan perdebatan peneliti.
   - "HALLUCINATION": Klaim keliru atau rekayasa AI; pasang label khusus dan berikan klarifikasi serta koreksi berbasis sumber valid.
4. STRUKTUR 2 HALAMAN:
   - HALAMAN 1 (Fondasi Konsep Dasar): Mulai dengan menjelaskan konsep-konsep dasar yang melatarbelakangi topik agar pembaca awam memiliki pijakan kuat, lengkap dengan 1 kotak analogi sederhana dan kata kunci pencarian ilustrasi gambar berbahasa Inggris (untuk Wikimedia Commons).
   - HALAMAN 2 (Pembahasan Utuh): Baru bahas inti topik secara utuh dan mendalam, sertakan 1 diagram/infografis SVG inline (viewBox="0 0 680 315", gaya bersih dengan aksen #1D4ED8 & #0F766E). JIKA diagram memuat perbandingan (misal sistem lama vs baru), WAJIB gambarkan KEDUA sisi secara berdampingan/atas-bawah dengan kecepatan animasi yang kontras (class "svg-flow-slow" untuk jalur lambat/lama dan "svg-flow-fast" untuk jalur cepat/baru, plus "svg-pulse"), serta bagian gambaran besar / koreksi fakta.
5. TAKSONOMI DINAMIS: Pilih dari 6 kategori prioritas ("Teknologi", "Sejarah", "Arkeologi", "Filsafat", "Paleontologi", "Misteri") jika cocok; jika topiknya di luar 6 kategori itu, buat label kategori baru yang singkat dan akurat.
6. REFERENSI KREDIBEL: Wajib menyertakan minimal 2 tautan artikel dari situs kredibel SELAIN Wikipedia (misal situs universitas, jurnal, museum, lembaga riset, atau media sains/teknologi terpercaya berbahasa Inggris/Indonesia), boleh ditambah Wikipedia sebagai pelengkap.

Balas HANYA dalam JSON valid berikut:
{
  "title": "Judul artikel Bahasa Indonesia yang menarik dan jernih",
  "category": "Nama kategori",
  "status": "VERIFIED | DEBATED | HALLUCINATION",
  "statusLabel": "Terverifikasi | Masih Diperdebatkan | Halusinasi AI / Keliru",
  "summary": "Ringkasan 1-2 kalimat alami untuk kartu katalog",
  "keywords": ["kunci1", "kunci2", "kunci3", "kunci4", "kunci5"],
  "lead": "Paragraf pembuka 1-2 kalimat yang memikat (tanpa menyebut video)",
  "page1Heading": "Subjudul konsep dasar",
  "page1Paragraphs": ["Paragraf dasar 1 (natural, ramah awam)", "Paragraf dasar 2 dengan analogi sehari-hari"],
  "imageSearchQuery": "English search keywords for Wikimedia Commons illustration",
  "imageCaption": "Keterangan singkat ilustrasi gambar untuk Halaman 1",
  "analogyTitle": "Judul kotak ringkas/analogi (misal: Akar Masalahnya)",
  "analogyBody": "Penjelasan 2-3 kalimat yang menjembatani konsep dasar ke Halaman 2",
  "page2Heading": "Subjudul pembahasan utuh topik utama",
  "page2Paragraphs": ["Paragraf pembahasan utuh 1", "Paragraf pembahasan utuh 2", "Paragraf pembahasan utuh 3"],
  "svgCaption": "Judul kesimpulan singkat untuk diagram SVG",
  "svgCode": "<svg viewBox=\"0 0 680 230\" width=\"100%\" xmlns=\"http://www.w3.org/2000/svg\">...</svg>",
  "closingHeading": "Gambaran Besar | Sudut Pandang Peneliti | Klarifikasi & Koreksi Fakta",
  "closingBody": "Paragraf konteks lanjutan atau koreksi faktual yang jernih (80-130 kata)",
  "references": [
    {"title": "Nama Situs — Judul Artikel Kredibel", "url": "https://..."}
  ]
}`;

  const { data, groundingLinks } = await callGemini({
    model: MODEL_ANALYSIS,
    parts: [
      { fileData: { fileUri: youtubeUrl, mimeType: 'video/mp4' } },
      { text: prompt },
    ],
    useSearchGrounding: true,
    expectJson: true,
  });

  const seenUrls = new Set((data.references || []).map((r) => r.url));
  const mergedRefs = [...(data.references || [])];
  for (const g of groundingLinks) {
    if (!seenUrls.has(g.url)) {
      seenUrls.add(g.url);
      mergedRefs.push(g);
    }
  }
  data.references = mergedRefs.filter((r) => r.url && r.url.startsWith('http') && !/youtube\.com|youtu\.be/i.test(r.url));

  const img = await fetchFreeIllustration(data.imageSearchQuery || data.keywords?.[0] || data.title);
  if (img) {
    const redrawn = await redrawIllustrationFromReference(img, data.title);
    if (redrawn) {
      data.illustrationSvg = redrawn.svg;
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
    VERIFIED: { cls: 'badge-ok', text: article.statusLabel || 'Terverifikasi' },
    DEBATED: { cls: 'badge-warn', text: article.statusLabel || 'Masih Diperdebatkan' },
    HALLUCINATION: { cls: 'badge-err', text: article.statusLabel || 'Halusinasi AI / Keliru' },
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
  
  const illustrationHtml = article.illustrationSvg
    ? `<figure class="hero-figure">
        ${article.illustrationSvg}
        <figcaption>${esc(article.imageCaption || article.title)}${article.illustrationSourceUrl ? ` Diadaptasi dari <a href="${esc(article.illustrationSourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(article.illustrationProvider || 'Referensi Resmi')}</a>.` : ''}</figcaption>
      </figure>`
    : article.illustrationUrl
      ? `<figure class="hero-figure">
          <img src="${esc(article.illustrationUrl)}" alt="${esc(article.imageCaption || article.title)}" loading="lazy">
          <figcaption>${esc(article.imageCaption || article.title)}${article.illustrationSourceUrl ? ` Sumber: <a href="${esc(article.illustrationSourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(article.illustrationProvider || 'Sumber Asli')}</a>.` : ''}</figcaption>
        </figure>`
      : '';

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
  .back-link { color:var(--accent); text-decoration:none; font-size:13px; font-weight:600; margin-right:6px; }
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
  .lead { font-size:16.5px; color:var(--ink2); border-left:3px solid var(--accent-2); padding:4px 0 4px 14px; margin:0 0 22px; }
  h2 { font-family:'Space Grotesk',sans-serif; font-size:19px; margin:22px 0 8px; }
  p { margin:0 0 10px; font-size:11pt; line-height:1.15; color:var(--ink2); }
  .hero-figure { margin:20px 0 22px; border-radius:10px; overflow:hidden; border:1px solid var(--hair); background:#FAF9F6; }
  .hero-figure { margin:12px 0 14px; border-radius:8px; overflow:hidden; border:1px solid var(--hair); background:#FAFBFD; } .hero-figure img { display:block; width:100%; height:auto; max-height:240px; object-fit:cover; }
  .hero-figure figcaption { font-size:13px; color:var(--mute); padding:10px 14px; background:#FFF; border-top:1px solid var(--hair); }
  .analogy-box { background:#F8FAFC; border-left:3px solid var(--accent); padding:14px 16px; margin:18px 0; border-radius:0 8px 8px 0; }
  .analogy-box strong { display:block; font-family:'Space Grotesk',sans-serif; font-size:15px; margin-bottom:4px; }
  .analogy-box p { margin:0; font-size:14.5px; }
  .diagram-box { margin:18px 0 20px; padding:16px 0; border-top:1px solid var(--hair); border-bottom:1px solid var(--hair); }
  .diagram-title { font-family:'Space Grotesk',sans-serif; font-size:15px; font-weight:600; margin-bottom:10px; }
  .refs { margin-top:auto; padding-top:16px; border-top:1px solid var(--hair); font-size:13.5px; color:var(--mute); }
  .refs h3 { font-family:'IBM Plex Mono',monospace; font-size:12px; color:var(--ink); margin:0 0 8px; text-transform:uppercase; }
  .refs ul { margin:0; padding-left:18px; }
  .refs li { margin-bottom:5px; }
  .refs a { color:var(--accent); }
  .page-footer { margin-top:22px; padding-top:14px; border-top:1px solid var(--hair); display:flex; justify-content:space-between; align-items:center; font-size:13px; color:var(--mute); }
  .turn-hint { background:none; border:none; color:var(--accent); font-family:inherit; font-size:13.5px; font-weight:600; cursor:pointer; padding:4px 0; }
  .book[data-mode="spread"] .turn-hint { display:none; }
  @keyframes flipIn { 0%{opacity:.25;transform:rotateY(-12deg) translateX(18px);} 100%{opacity:1;transform:none;} }
  @keyframes flipBack { 0%{opacity:.25;transform:rotateY(12deg) translateX(-18px);} 100%{opacity:1;transform:none;} }
  @keyframes pulseDot { 0%,100%{opacity:1;transform:scale(1);} 50%{opacity:.45;transform:scale(.85);} }
  @keyframes dashFlow { to{stroke-dashoffset:-24;} }
  .svg-pulse { animation:pulseDot 2.4s ease-in-out infinite; }
  .svg-flow, .svg-flow-fast { stroke-dasharray:6 6; animation:dashFlow .85s linear infinite; } .svg-flow-slow { stroke-dasharray:5 7; animation:dashFlow 3.2s linear infinite; }
  @media (max-width:860px) { #spreadToggle{display:none;} .book[data-mode="spread"]{display:block;} .page{border-radius:10px;} }
</style>
</head>
<body>
  <nav class="reader-bar">
    <div class="bar-left">
      <a class="back-link" href="../index.html">&larr; Home</a>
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
        ${videosHtml ? `<div style="margin-top:14px;padding-top:10px;border-top:1px dashed var(--hair);font-size:9.5pt;color:var(--mute);"><strong>Sumber dari Playlist Anda:</strong> ${videosHtml}</div>` : ''}
        <div class="page-footer"><span>Halaman 1 dari 2</span><button class="turn-hint" type="button" data-goto="2">Lanjut ke Halaman 2 &rarr;</button></div>
      </section>
      <section class="page" data-page="2">
        <div class="page-header"><span>Bagian 2 — Pembahasan Utuh &amp; Gambaran Besar</span><span>02</span></div>
        <h2>${esc(article.page2Heading)}</h2>
        ${p2Html}
        <figure class="diagram-box"><div class="diagram-title">${esc(article.svgCaption)}</div>${article.svgCode || ''}</figure>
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

async function main() {
  fs.mkdirSync(ARTICLES_DIR, { recursive: true });
  const catalog = readJson(CATALOG_PATH, []);
  const backlog = readJson(BACKLOG_PATH, []);

  const processedIds = new Set();
  for (const item of catalog) {
    for (const v of item.sourceVideos || []) processedIds.add(v.videoId);
  }

  const playlistVideos = await fetchPlaylistVideos();
  const pendingFromPlaylist = playlistVideos.filter((v) => !processedIds.has(v.videoId));
  const pendingFromBacklog = backlog.filter((v) => v.status === 'QUEUE' && !processedIds.has(v.videoId));
  const queue = [...pendingFromPlaylist, ...pendingFromBacklog].slice(0, MAX_VIDEOS);

   console.log(`Memproses ${queue.length} topik (model: ${MODEL_ANALYSIS})...`);

  for (const video of queue) {
    try {
      const analysis = await analyzeVideo(video);
      const sim = await checkSimilarity(analysis, catalog);

      if (sim.mergeTargetSlug) {
        const target = catalog.find((c) => c.slug === sim.mergeTargetSlug);
        if (target) {
          target.sourceVideos = [...(target.sourceVideos || []), video];
          target.page2Paragraphs = [
            ...(target.page2Paragraphs || []),
            ...(analysis.page2Paragraphs || []).slice(0, 1),
          ];
          const existingRefUrls = new Set((target.references || []).map((r) => r.url));
          for (const r of analysis.references || []) {
            if (!existingRefUrls.has(r.url)) target.references.push(r);
          }
          target.updatedAt = new Date().toISOString().slice(0, 10);
          fs.writeFileSync(path.join(ARTICLES_DIR, `${target.slug}.html`), renderFlipbookHtml(target), 'utf8');
        }
      } else {
        let slug = slugify(analysis.title);
        if (catalog.some((c) => c.slug === slug)) slug = `${slug}-${video.videoId.slice(0, 5).toLowerCase()}`;

        const record = {
          slug,
          ...analysis,
          sourceVideos: [video],
          createdAt: new Date().toISOString().slice(0, 10),
          updatedAt: new Date().toISOString().slice(0, 10),
        };
        catalog.unshift(record);
        fs.writeFileSync(path.join(ARTICLES_DIR, `${slug}.html`), renderFlipbookHtml(record), 'utf8');
      }

      const bItem = backlog.find((b) => b.videoId === video.videoId);
      if (bItem) bItem.status = 'DONE';
        await new Promise((r) => setTimeout(r, 15000));
    } catch (err) {
      console.error(`Gagal memproses ${video.videoId}:`, err.message);
    }
  }
// Perbarui tampilan HTML semua artikel yang sudah ada dari catalog.json (tanpa memanggil Gemini API)
  for (const item of catalog) {
    if (item.page1Heading && item.slug) {
      fs.writeFileSync(path.join(ARTICLES_DIR, `${item.slug}.html`), renderFlipbookHtml(item), 'utf8');
    }
  }
  
  writeJson(CATALOG_PATH, catalog);
  writeJson(BACKLOG_PATH, backlog);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
