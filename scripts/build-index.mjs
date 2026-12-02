import fs from 'node:fs';
import path from 'node:path';

const CATALOG_PATH = path.resolve('data/catalog.json');
const INDEX_PATH = path.resolve('index.html');

const catalog = fs.existsSync(CATALOG_PATH) ? JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8')) : [];

const html = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>DeepShort Article — Katalog Artikel Dari Short Video Youtube</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet">
<style>
  :root {
    --bg: #FFFFFF;
    --ink: #111827;
    --ink2: #374151;
    --mute: #4B5563;
    --hair: #E5E7EB;
    --accent: #1D4ED8;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 40px clamp(20px, 7vw, 88px) 72px;
    background: var(--bg);
    color: var(--ink);
    font-family: 'IBM Plex Sans', system-ui, sans-serif;
    line-height: 1.6;
  }
  header { max-width: 780px; margin-bottom: 28px; }
  h1 {
    font-family: 'Space Grotesk', sans-serif;
    font-size: clamp(28px, 4vw, 42px);
    line-height: 1.12;
    letter-spacing: -0.02em;
    margin: 0 0 10px;
  }
  .sub { color: var(--mute); margin: 0; font-size: 16px; }
  .controls {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
    padding: 16px 0;
    border-top: 2px solid var(--ink);
    border-bottom: 1px solid var(--hair);
    margin-bottom: 28px;
  }
  #search {
    padding: 9px 14px;
    border: 1px solid #D1D5DB;
    border-radius: 8px;
    font-size: 14px;
    min-width: 240px;
    flex: 1 1 240px;
  }
  .filters { display: flex; flex-wrap: wrap; gap: 8px; }
  .pill {
    border: 1px solid #D1D5DB;
    background: #FFFFFF;
    color: var(--ink2);
    padding: 6px 13px;
    border-radius: 999px;
    font-size: 13px;
    cursor: pointer;
    font-weight: 500;
  }
  .pill.active {
    background: var(--ink);
    color: #FFFFFF;
    border-color: var(--ink);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: 24px;
  }
  .card {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--hair);
    padding-top: 16px;
    text-decoration: none;
    color: inherit;
  }
  .card:hover h2 { color: var(--accent); }
  .card-meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    margin-bottom: 8px;
  }
  .cat { font-family: 'IBM Plex Mono', monospace; color: var(--mute); }
  .st { font-weight: 600; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; }
  .st-VERIFIED { background: #ECFDF5; color: #065F46; }
  .st-DEBATED { background: #FFFBEB; color: #92400E; }
  .st-HALLUCINATION { background: #FEF2F2; color: #991B1B; }
  .card h2 {
    font-family: 'Space Grotesk', sans-serif;
    font-size: 19px;
    line-height: 1.28;
    margin: 0 0 8px;
    transition: color 0.15s;
  }
  .card p { margin: 0 0 10px; font-size: 14.5px; color: var(--ink2); }
  .date { font-family: 'IBM Plex Mono', monospace; font-size: 12px; color: var(--mute); margin-top: auto; }
</style>
</head>
<body>
  <header>
    <h1>DeepShort Article — Katalog Artikel Dari Short Video Youtube</h1>
    <p class="sub">Membahas lebih lanjut topik-topik yang berasal dari video pendek di Youtube
    <br>Topik yang diangkat berkaitan dengan teknologi, sains (eksakta/non-eksakta) dan juga... 
    
    </p>
  </header>

  <div class="controls">
    <input id="search" type="search" placeholder="Cari topik, kata kunci, atau judul...">
    <div id="filters" class="filters"></div>
  </div>

  <main id="list" class="grid"></main>

  <script>
    const ITEMS = ${JSON.stringify(catalog)};
    const filtersEl = document.getElementById('filters');
    const listEl = document.getElementById('list');
    const searchEl = document.getElementById('search');
    let activeCat = 'Semua';

    const categories = ['Semua', ...new Set(ITEMS.map(i => i.category).filter(Boolean))];

    function renderFilters() {
      filtersEl.innerHTML = categories.map(cat =>
        \`<button class="pill \${cat === activeCat ? 'active' : ''}" data-cat="\${cat}">\${cat}</button>\`
      ).join('');
      filtersEl.querySelectorAll('button').forEach(btn => {
        btn.onclick = () => { activeCat = btn.dataset.cat; renderFilters(); renderList(); };
      });
    }

    function renderList() {
      const q = searchEl.value.trim().toLowerCase();
      const filtered = ITEMS.filter(i => {
        const matchCat = activeCat === 'Semua' || i.category === activeCat;
        const hay = [i.title, i.summary, i.category, ...(i.keywords || [])].join(' ').toLowerCase();
        return matchCat && (!q || hay.includes(q));
      });
      if (!filtered.length) {
        listEl.innerHTML = '<p style="color:#4B5563">Belum ada artikel yang cocok dengan filter ini.</p>';
        return;
      }
      listEl.innerHTML = filtered.map(i => \`
        <a class="card" href="articles/\${i.slug}.html">
          <div class="card-meta">
            <span class="cat">\${i.category}</span>
            <span class="st st-\${i.status}">\${i.statusLabel || i.status}</span>
          </div>
          <h2>\${i.title}</h2>
          <p>\${i.summary}</p>
          <span class="date">\${i.updatedAt || i.createdAt || ''}</span>
        </a>
      \`).join('');
    }

    searchEl.addEventListener('input', renderList);
    renderFilters();
    renderList();
  </script>
</body>
</html>`;

fs.writeFileSync(INDEX_PATH, html, 'utf8');
console.log(`index.html berhasil diperbarui (${catalog.length} artikel).`);
