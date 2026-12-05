import fs from 'node:fs';
import path from 'node:path';

const CATALOG_PATH = path.resolve('data/catalog.json');
const INDEX_PATH = path.resolve('index.html');

const rawCatalog = fs.existsSync(CATALOG_PATH) ? JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8')) : [];

// Ringankan payload index.html: kirim hanya metadata kartu (bukan seluruh paragraf & audit klaim).
const lightCatalog = rawCatalog.map((item) => ({
  slug: item.slug,
  title: item.title,
  category: item.category || 'Sains',
  status: item.status || 'UNVERIFIED',
  statusLabel: item.statusLabel || '',
  summary: item.summary || '',
  keywords: (item.keywords || []).slice(0, 6),
  updatedAt: item.updatedAt || item.createdAt || '',
}));

const html = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>DeepShort Explainer — Membahas Topik yang Diangkat di Video Youtube</title>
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
    --accent-soft: #EFF6FF;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 36px clamp(20px, 7vw, 88px) 72px;
    background: var(--bg);
    color: var(--ink);
    font-family: 'IBM Plex Sans', system-ui, sans-serif;
    line-height: 1.55;
  }
  .top-header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-end;
    gap: 16px;
    margin-bottom: 24px;
  }
  .brand { max-width: 680px; }
  h1 {
    font-family: 'Space Grotesk', sans-serif;
    font-size: clamp(28px, 4vw, 42px);
    line-height: 1.1;
    letter-spacing: -0.025em;
    margin: 0 0 8px;
  }
  .sub { color: var(--mute); margin: 0; font-size: 15.5px; }
  .add-btn {
    appearance: none;
    border: 1px solid var(--accent);
    background: var(--accent);
    color: #FFFFFF;
    font-family: 'IBM Plex Sans', sans-serif;
    font-size: 13.5px;
    font-weight: 600;
    padding: 9px 15px;
    border-radius: 9px;
    cursor: pointer;
    white-space: nowrap;
  }
  .add-btn:hover { background: #1E40AF; }

  /* Panel Paste URL (Opsi A: Token hanya di localStorage perangkat Anda) */
  .submit-panel {
    display: none;
    background: #F8FAFC;
    border: 1px solid #CBD5E1;
    border-radius: 10px;
    padding: 16px 18px;
    margin-bottom: 22px;
  }
  .submit-panel.open { display: block; }
  .submit-row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  .submit-input {
    flex: 1 1 280px;
    padding: 9px 12px;
    border: 1px solid #CBD5E1;
    border-radius: 8px;
    font-family: inherit;
    font-size: 14px;
    background: #FFFFFF;
  }
  .submit-go {
    appearance: none;
    border: none;
    background: var(--ink);
    color: #FFFFFF;
    font-family: inherit;
    font-size: 13.5px;
    font-weight: 600;
    padding: 9px 16px;
    border-radius: 8px;
    cursor: pointer;
  }
  .submit-go:disabled { opacity: 0.5; cursor: not-allowed; }
  .token-row {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px dashed #CBD5E1;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    font-size: 12.5px;
    color: var(--mute);
  }
  .token-input {
    flex: 1 1 220px;
    padding: 6px 10px;
    border: 1px solid #CBD5E1;
    border-radius: 7px;
    font-family: 'IBM Plex Mono', monospace;
    font-size: 12px;
    background: #FFFFFF;
  }
  .mini-btn {
    border: 1px solid #CBD5E1;
    background: #FFFFFF;
    color: var(--ink2);
    font-size: 12px;
    padding: 6px 10px;
    border-radius: 7px;
    cursor: pointer;
  }
  .status-msg {
    margin-top: 10px;
    font-size: 13px;
    line-height: 1.45;
  }
  .status-ok { color: #065F46; }
  .status-err { color: #991B1B; }

  .controls {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
    padding: 15px 0;
    border-top: 2px solid var(--ink);
    border-bottom: 1px solid var(--hair);
    margin-bottom: 26px;
  }
  #search {
    padding: 9px 14px;
    border: 1px solid #D1D5DB;
    border-radius: 8px;
    font-size: 14px;
    min-width: 240px;
    flex: 1 1 240px;
  }
  .filters { display: flex; flex-wrap: wrap; gap: 7px; }
  .pill {
    border: 1px solid #D1D5DB;
    background: #FFFFFF;
    color: var(--ink2);
    padding: 6px 12px;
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
  .st-MIXED { background: #EFF6FF; color: #1E40AF; }
  .st-FALSE_CLAIM, .st-HALLUCINATION { background: #FEF2F2; color: #991B1B; }
  .st-UNVERIFIED { background: #F3F4F6; color: #374151; }
  .card h2 {
    font-family: 'Space Grotesk', sans-serif;
    font-size: 18.5px;
    line-height: 1.28;
    margin: 0 0 8px;
    transition: color 0.15s;
  }
  .card p { margin: 0 0 10px; font-size: 14.5px; color: var(--ink2); }
  .date { font-family: 'IBM Plex Mono', monospace; font-size: 12px; color: var(--mute); margin-top: auto; }
</style>
</head>
<body>
  <header class="top-header">
    <div class="brand">
      <h1>DeepShort Explainer</h1>
      <p class="sub">Menyediakan Pembahasan Lanjutan Atas Topik Yang Diangkat Di Video Youtube (Reg/Short)</p>
    </div>
    <button id="toggleSubmit" class="add-btn" type="button">+ Analisa URL</button>
  </header>

  <section id="submitPanel" class="submit-panel" aria-label="Analisa URL YouTube Langsung">
    <div class="submit-row">
      <input id="videoUrlInput" class="submit-input" type="url" placeholder="Tempel tautan YouTube (shorts / watch / youtu.be)...">
      <button id="sendUrlBtn" class="submit-go" type="button">Analisa Sekarang</button>
    </div>
    <div class="token-row">
      <span id="tokenState">Token GitHub belum disimpan di browser ini.</span>
      <input id="tokenInput" class="token-input" type="password" placeholder="Fine-Grained PAT (izin Actions: Write)">
      <button id="saveTokenBtn" class="mini-btn" type="button">Simpan Token</button>
      <button id="clearTokenBtn" class="mini-btn" type="button">Hapus</button>
    </div>
    <div id="submitStatus" class="status-msg"></div>
  </section>

  <div class="controls">
    <input id="search" type="search" placeholder="Cari topik, kata kunci, atau judul...">
    <div id="filters" class="filters"></div>
  </div>

  <main id="list" class="grid"></main>

  <script>
    const ITEMS = ${JSON.stringify(lightCatalog)};
    const DEFAULT_OWNER = 'dopankoe';
    const DEFAULT_REPO = 'shrtvdexp';
    const TOKEN_KEY = 'deepshort_gh_pat';

    const filtersEl = document.getElementById('filters');
    const listEl = document.getElementById('list');
    const searchEl = document.getElementById('search');
    const toggleSubmit = document.getElementById('toggleSubmit');
    const submitPanel = document.getElementById('submitPanel');
    const videoUrlInput = document.getElementById('videoUrlInput');
    const sendUrlBtn = document.getElementById('sendUrlBtn');
    const tokenInput = document.getElementById('tokenInput');
    const saveTokenBtn = document.getElementById('saveTokenBtn');
    const clearTokenBtn = document.getElementById('clearTokenBtn');
    const tokenState = document.getElementById('tokenState');
    const submitStatus = document.getElementById('submitStatus');

    const STATUS_LABELS = {
      VERIFIED: 'Terverifikasi',
      DEBATED: 'Masih Diperdebatkan',
      MIXED: 'Informasi Campuran',
      FALSE_CLAIM: 'Klaim Keliru',
      HALLUCINATION: 'Klaim Keliru',
      UNVERIFIED: 'Belum Terverifikasi',
    };

    let activeCat = 'Semua';
    const categories = ['Semua', ...new Set(ITEMS.map(i => i.category).filter(Boolean))];

    function detectRepo() {
      const host = window.location.hostname;
      if (host.endsWith('.github.io')) {
        const owner = host.replace('.github.io', '');
        const seg = window.location.pathname.split('/').filter(Boolean)[0];
        const repo = seg && !seg.endsWith('.html') ? seg : owner + '.github.io';
        return { owner, repo };
      }
      return { owner: DEFAULT_OWNER, repo: DEFAULT_REPO };
    }

    function refreshTokenUI() {
      let saved = '';
      try { saved = localStorage.getItem(TOKEN_KEY) || ''; } catch {}
      if (saved) {
        tokenState.textContent = 'Token aktif tersimpan lokal di browser ini.';
        tokenInput.value = '';
        tokenInput.placeholder = 'Token tersimpan (isi lagi jika ingin mengganti)';
      } else {
        tokenState.textContent = 'Token GitHub belum disimpan (cukup isi 1× di perangkat ini).';
        tokenInput.placeholder = 'Tempel Fine-Grained PAT (izin Actions: Write)';
      }
    }

    toggleSubmit.addEventListener('click', () => {
      submitPanel.classList.toggle('open');
      if (submitPanel.classList.contains('open')) videoUrlInput.focus();
    });

    saveTokenBtn.addEventListener('click', () => {
      const val = tokenInput.value.trim();
      if (!val) return;
      try { localStorage.setItem(TOKEN_KEY, val); } catch {}
      refreshTokenUI();
      submitStatus.className = 'status-msg status-ok';
      submitStatus.textContent = 'Token berhasil disimpan di browser perangkat ini.';
    });

    clearTokenBtn.addEventListener('click', () => {
      try { localStorage.removeItem(TOKEN_KEY); } catch {}
      refreshTokenUI();
      submitStatus.className = 'status-msg';
      submitStatus.textContent = 'Token dihapus dari browser ini.';
    });

    sendUrlBtn.addEventListener('click', async () => {
      const url = videoUrlInput.value.trim();
      let token = '';
      try { token = localStorage.getItem(TOKEN_KEY) || ''; } catch {}

      if (!url || !/youtube\.com|youtu\.be/i.test(url)) {
        submitStatus.className = 'status-msg status-err';
        submitStatus.textContent = 'Masukkan tautan YouTube yang valid (youtube.com/shorts/..., watch?v=..., atau youtu.be/...).';
        return;
      }
      if (!token) {
        submitStatus.className = 'status-msg status-err';
        submitStatus.textContent = 'Simpan GitHub Fine-Grained Token (izin Actions: Write) terlebih dahulu pada kolom di bawah.';
        return;
      }

      const { owner, repo } = detectRepo();
      sendUrlBtn.disabled = true;
      submitStatus.className = 'status-msg';
      submitStatus.textContent = 'Mengirim permintaan ke GitHub Actions...';

      try {
        const res = await fetch(\`https://api.github.com/repos/\${owner}/\${repo}/actions/workflows/analyze-videos.yml/dispatches\`, {
          method: 'POST',
          headers: {
            'Accept': 'application/vnd.github+json',
            'Authorization': 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ref: 'main',
            inputs: { video_url: url, max_videos: '1' },
          }),
        });

        if (res.status === 204) {
          videoUrlInput.value = '';
          submitStatus.className = 'status-msg status-ok';
          submitStatus.innerHTML = \`Berhasil dipicu! Artikel sedang dibuat di latar belakang (~1–2 menit). <a href="https://github.com/\${owner}/\${repo}/actions" target="_blank" rel="noopener noreferrer" style="color:#1D4ED8;">Pantau progres di GitHub Actions &rarr;</a>\`;
        } else {
          const errText = await res.text();
          submitStatus.className = 'status-msg status-err';
          submitStatus.textContent = \`Gagal memicu workflow (\${res.status}). Pastikan token punya izin Actions: Write untuk \${owner}/\${repo}. \${errText.slice(0, 140)}\`;
        }
      } catch (e) {
        submitStatus.className = 'status-msg status-err';
        submitStatus.textContent = 'Gagal terhubung ke GitHub API: ' + e.message;
      } finally {
        sendUrlBtn.disabled = false;
      }
    });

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
            <span class="st st-\${i.status}">\${i.statusLabel || STATUS_LABELS[i.status] || i.status}</span>
          </div>
          <h2>\${i.title}</h2>
          <p>\${i.summary}</p>
          <span class="date">\${i.updatedAt || ''}</span>
        </a>
      \`).join('');
    }

    searchEl.addEventListener('input', renderList);
    refreshTokenUI();
    renderFilters();
    renderList();
  </script>
</body>
</html>`;

fs.writeFileSync(INDEX_PATH, html, 'utf8');
console.log(`index.html DeepShort berhasil diperbarui (${lightCatalog.length} artikel).`);
