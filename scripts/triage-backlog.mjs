import fs from 'node:fs';
import path from 'node:path';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;
const MODEL_LITE = process.env.GEMINI_MODEL_LITE || 'gemini-3.5-flash-lite';
const CSV_PATH = path.resolve(process.env.CSV_PATH || 'data/takeout-liked.csv');
const BACKLOG_PATH = path.resolve('data/backlog.json');

if (!GEMINI_API_KEY || !YOUTUBE_API_KEY) {
  console.error('Env wajib belum lengkap: GEMINI_API_KEY dan YOUTUBE_API_KEY');
  process.exit(1);
}

if (!fs.existsSync(CSV_PATH)) {
  console.error(`File CSV tidak ditemukan di ${CSV_PATH}. Unggah ekspor Google Takeout terlebih dahulu.`);
  process.exit(1);
}

function extractVideoIdsFromCsv(csvText) {
  const lines = csvText.split(/\r?\n/).slice(1);
  const ids = new Set();
  for (const line of lines) {
    const firstCol = line.split(',')[0]?.trim().replace(/^"|"$/g, '');
    if (firstCol && /^[a-zA-Z0-9_-]{11}$/.test(firstCol)) ids.add(firstCol);
  }
  return [...ids];
}

async function fetchMetadataBatch(ids) {
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('id', ids.join(','));
  url.searchParams.set('key', YOUTUBE_API_KEY);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube videos.list error: ${res.status}`);
  const data = await res.json();
  return (data.items || []).map((it) => ({
    videoId: it.id,
    title: it.snippet?.title || '',
    channel: it.snippet?.channelTitle || '',
    description: (it.snippet?.description || '').slice(0, 240),
  }));
}

async function classifyBatch(videos) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_LITE}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const prompt = `Saring daftar video YouTube berikut berdasarkan SIFAT KONTEN (Knowledge vs Entertainment):
- Tandai "QUEUE" untuk semua video yang bersifat edukatif, ilmiah, eksplanatif, dokumenter, teknologi, sejarah, arkeologi, filsafat, paleontologi, misteri, atau penjelasan konseptual (MESKIPUN di luar 6 topik tersebut, seperti astronomi, biologi, psikologi, atau ekonomi).
- Tandai "SKIP" untuk konten murni hiburan: musik, komedi, meme, klip gaming, vlog harian, gosip, atau promosi produk.

Daftar video:
${JSON.stringify(videos)}

Balas HANYA JSON array:
[{"videoId": "...", "decision": "QUEUE | SKIP", "suggestedCategory": "Kategori singkat"}]`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) throw new Error(`Gemini triage error: ${res.status} ${await res.text()}`);
  const data = await res.json();
  const txt = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  return JSON.parse(txt);
}

async function main() {
  const csvText = fs.readFileSync(CSV_PATH, 'utf8');
  const allIds = extractVideoIdsFromCsv(csvText);
  if (!allIds.length) {
    console.log('Tidak ada Video ID valid di CSV.');
    return;
  }

  const existing = fs.existsSync(BACKLOG_PATH) ? JSON.parse(fs.readFileSync(BACKLOG_PATH, 'utf8')) : [];
  const existingMap = new Map(existing.map((b) => [b.videoId, b]));
  const newIds = allIds.filter((id) => !existingMap.has(id));

  console.log(`Menarik metadata untuk ${newIds.length} video lama...`);
  const metaList = [];
  for (let i = 0; i < newIds.length; i += 50) {
    const chunk = await fetchMetadataBatch(newIds.slice(i, i + 50));
    metaList.push(...chunk);
  }

  for (let i = 0; i < metaList.length; i += 25) {
    const batch = metaList.slice(i, i + 25);
    const decisions = await classifyBatch(batch);
    const decMap = new Map(decisions.map((d) => [d.videoId, d]));
    for (const v of batch) {
      const d = decMap.get(v.videoId);
      existing.push({
        videoId: v.videoId,
        title: v.title,
        channel: v.channel,
        source: 'backlog',
        status: d?.decision === 'QUEUE' ? 'QUEUE' : 'SKIP',
        suggestedCategory: d?.suggestedCategory || '',
      });
    }
  }

  fs.mkdirSync(path.dirname(BACKLOG_PATH), { recursive: true });
  fs.writeFileSync(BACKLOG_PATH, JSON.stringify(existing, null, 2) + '\n', 'utf8');
  const queuedCount = existing.filter((x) => x.status === 'QUEUE').length;
  console.log(`Selesai! Total ${queuedCount} video edukatif masuk antrean di data/backlog.json.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
