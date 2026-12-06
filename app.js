import { Viewer } from './viewer.js?v=2';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const FACE_STEPS = [0, 5e3, 2e4, 5e4, 1e5, 5e5, 1e6];
const SRC_NAME = { sketchfab: 'Sketchfab', printables: 'Printables', makerworld: 'MakerWorld', nih: 'NIH 3D', commons: 'Wikimedia Commons', smithsonian: 'Smithsonian', nasa: 'NASA', khronos: 'Khronos', poly: 'Poly Pizza', objaverse: 'Objaverse', huggingface: 'Hugging Face', thingiverse: 'Thingiverse' };
const STATIC_SOURCES = ['sketchfab', 'smithsonian', 'nasa', 'khronos', 'commons', 'poly', 'objaverse', 'huggingface', 'thingiverse'];
const LOCAL_ONLY = ['printables', 'makerworld', 'nih'];
let staticMode = false, staticApi = null;
const sourceKeys = () => staticMode ? STATIC_SOURCES : Object.keys(SRC_NAME);
const TRENDING = ['benchy', 'vase', 'planter', 'heart', 'skull', 'dragon', 'spaceship', 'low poly', 'robot', 'apollo', 'car', 'castle', 'helmet', 'dinosaur', 'chair', 'sword', 'house', 'astronaut'];
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('nobi.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem('nobi.' + k, JSON.stringify(v)),
};
const defaults = () => ({ q: '', formats: [], sources: sourceKeys(), sort: 'relevance', license: '', faces: 0, downloadable: false, animated: false, staffpicks: false, printable: false });
let S = defaults(), page = 1, items = [], loading = false, token = 0, favView = false;
let favs = store.get('favs', {}); // id -> item
let history = store.get('history', []);

/* ---------- smart query parsing ---------- */
function parseQuery(raw) {
  const fm = new Set(), words = [];
  for (const w of raw.trim().split(/\s+/)) {
    const l = w.toLowerCase().replace(/^\./, '');
    if (['stl', 'obj', 'glb', 'gltf'].includes(l)) fm.add(l === 'gltf' ? 'glb' : l);
    else if (['free', 'download', '3d', 'model', 'models'].includes(l) && raw.trim().split(/\s+/).length > 1) continue;
    else words.push(w);
  }
  return { q: words.join(' '), formats: [...fm] };
}

/* ---------- state <-> UI <-> URL ---------- */
function syncUI() {
  $('#q').value = S.q;
  $$('#fmtChips .chip').forEach(c => c.classList.toggle('on', S.formats.includes(c.dataset.fmt)));
  $$('[data-src]').forEach(c => (c.checked = S.sources.includes(c.dataset.src)));
  $('#sort').value = S.sort; $('#license').value = S.license;
  $('#faces').value = FACE_STEPS.indexOf(S.faces) < 0 ? 0 : FACE_STEPS.indexOf(S.faces);
  $('#faceLabel').textContent = S.faces ? '≤ ' + fmtNum(S.faces) : 'Any';
  for (const k of ['downloadable', 'animated', 'staffpicks', 'printable']) $('#' + k).checked = S[k];
  $('#fmtHint').textContent = S.formats.length
    ? `Showing models with real ${S.formats.map(f => f.toUpperCase()).join(' / ')} files. Viewer-only sources (Sketchfab) are hidden.`
    : 'Any format. Everything can also be converted to GLB / OBJ / STL inside the viewer.';
  renderActive();
}
const fmtNum = n => (n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n % 1e3 ? 1 : 0) + 'K' : String(n));
function pushHash() {
  const p = new URLSearchParams();
  const d = defaults();
  for (const k in S) if (JSON.stringify(S[k]) !== JSON.stringify(d[k])) p.set(k, Array.isArray(S[k]) ? S[k].join(',') : S[k]);
  history_replace('#' + p.toString());
}
const history_replace = h => window.history.replaceState(null, '', h === '#' ? location.pathname : h);
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  S = defaults();
  if (p.has('q')) S.q = p.get('q');
  if (p.has('formats')) S.formats = p.get('formats').split(',').filter(Boolean);
  if (p.has('sources')) S.sources = p.get('sources').split(',').filter(Boolean);
  for (const k of ['sort', 'license']) if (p.has(k)) S[k] = p.get(k);
  if (p.has('faces')) S.faces = +p.get('faces');
  for (const k of ['downloadable', 'animated', 'staffpicks', 'printable']) S[k] = p.get(k) === 'true';
}
function renderActive() {
  const pills = [];
  const d = defaults();
  S.formats.forEach(f => pills.push([f.toUpperCase(), () => (S.formats = S.formats.filter(x => x !== f))]));
  if (S.sources.length !== d.sources.length) pills.push([S.sources.map(s => SRC_NAME[s]).join(', ') || 'No sources', () => (S.sources = d.sources)]);
  if (S.license) pills.push([$('#license').selectedOptions[0].text, () => (S.license = '')]);
  if (S.faces) pills.push(['≤ ' + fmtNum(S.faces) + ' polys', () => (S.faces = 0)]);
  if (S.sort !== 'relevance') pills.push([$('#sort').selectedOptions[0].text, () => (S.sort = 'relevance')]);
  for (const [k, l] of [['printable', 'Printable only'], ['downloadable', 'Downloadable'], ['animated', 'Animated'], ['staffpicks', 'Staff picks']]) if (S[k]) pills.push([l, () => (S[k] = false)]);
  const box = $('#active'); box.innerHTML = '';
  pills.forEach(([t, fn]) => {
    const e = document.createElement('span'); e.className = 'pill'; e.textContent = t;
    const b = document.createElement('button'); b.textContent = '×'; b.onclick = () => { fn(); syncUI(); run(); };
    e.append(b); box.append(e);
  });
}

/* ---------- static (GitHub Pages) fallback ---------- */
function enterStaticMode() {
if (staticMode) return;
staticMode = true;
S.sources = S.sources.filter(s => STATIC_SOURCES.includes(s));
if (!S.sources.length) S.sources = [...STATIC_SOURCES];
for (const s of LOCAL_ONLY) {
const cb = document.querySelector('[data-src="' + s + '"]');
if (cb?.closest('label')) cb.closest('label').hidden = true;
}
const note = $('#staticNote'); if (note) note.hidden = false;
syncUI();
}

/* ---------- search ---------- */
async function run(append = false) {
  if (favView) return renderFavs();
  if (loading && append) return;
  const my = ++token;
  loading = true;
  if (!append) { page = 1; items = []; $('#grid').innerHTML = Array(8).fill('<div class="skel"></div>').join(''); $('#loadMore').hidden = true; $('#notice').hidden = true; }
  else page++;
  pushHash();
  const p = new URLSearchParams({ q: S.q, page, sort: S.sort, license: S.license, maxFaces: S.faces, sources: S.sources.join(','), formats: S.formats.join(',') });
  for (const k of ['downloadable', 'animated', 'staffpicks', 'printable']) if (S[k]) p.set(k, '1');
  $('#loadMore').textContent = 'Loading…';
  try {
    let data;
const forceStatic = new URLSearchParams(location.search).has('static');
if (staticMode || forceStatic || /\.github\.io$/i.test(location.hostname)) {
 if (!staticMode) { staticApi = await import('./static-api.js?v=2'); enterStaticMode(); }
 staticApi ||= await import('./static-api.js?v=2');
 data = await staticApi.searchLocal(p);
} else {
 const r = await fetch('/api/search?' + p);
 const ct = r.headers.get('content-type') || '';
 if (!r.ok || !ct.includes('json')) {
 staticApi = await import('./static-api.js?v=2');
 enterStaticMode();
 data = await staticApi.searchLocal(p);
 } else data = await r.json();
}
if (my !== token) return;
if (data.error) throw new Error(data.error);
const seen = new Set(items.map(i => i.id));
    const fresh = data.items.filter(i => !seen.has(i.id));
    items.push(...fresh);
    render(fresh, append);
    const errs = Object.entries(data.errors || {});
    const notes = [];
    if (data.viewOnlyHidden && (S.sources.includes('sketchfab') || S.sources.includes('makerworld'))) notes.push('Viewer-only sources (Sketchfab, MakerWorld) are hidden while a file-format filter is active, because they do not expose raw STL/OBJ/GLB files.');
    if (errs.length) notes.push('Some sources failed: ' + errs.map(([s, e]) => `${SRC_NAME[s]} (${/\b429\b/.test(e) ? 'rate limit — try again shortly' : e})`).join(', '));
    $('#notice').hidden = !notes.length; $('#notice').textContent = notes.join(' ');
    $('#loadMore').hidden = !data.more;
    $('#loadMore').textContent = 'Load more';
    if (!append) {
      $('#status').innerHTML = items.length ? `${S.q ? `Results for “${S.q}”` : 'Discover 3D models'}<small>${items.length}${data.more ? '+' : ''} models</small>` : 'No results';
      if (S.q) remember(S.q);
    }
    if (!items.length) $('#grid').innerHTML = `<div class="empty"><b>Nothing found</b>Try fewer words, another spelling, or relax the filters.</div>`;
    renderRelated();
  } catch (e) {
    if (my === token) $('#grid').innerHTML = `<div class="empty"><b>Search failed</b>${esc(e.message)}</div>`;
  } finally { if (my === token) loading = false; }
}
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function renderRelated() {
  const count = {};
  items.forEach(i => (i.tags || []).forEach(t => { t = t.toLowerCase(); if (t.length > 2 && !S.q.toLowerCase().includes(t) && !/^(3d|model|free|download)/.test(t)) count[t] = (count[t] || 0) + 1; }));
  const top = Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 10).map(e => e[0]);
  $('#related').innerHTML = top.length ? '<span style="color:var(--mut);font-size:12.5px;align-self:center">Refine:</span>' : '';
  top.forEach(t => { const b = document.createElement('button'); b.textContent = '+ ' + t; b.onclick = () => { S.q = (S.q + ' ' + t).trim(); syncUI(); run(); }; $('#related').append(b); });
}

function card(it, idx) {
  const el = document.createElement('article'); el.className = 'card'; el.style.animationDelay = Math.min(idx, 12) * 30 + 'ms';
  const fm = it.formats.length ? it.formats.map(f => `<span class="b ${f}">${f.toUpperCase()}</span>`).join('') : '<span class="b view">' + (it.viewer === 'external' ? 'BROWSE' : '3D VIEW') + '</span>';
  const thumb = it.thumb ? `<img loading="lazy" src="${esc(it.thumb)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'ph',textContent:'3D'}))">` : `<div class="ph" style="background:linear-gradient(135deg,#8b5cf61f,#22d3ee1f)">${(it.formats[0] || '3D').toUpperCase()}</div>`;
  const meta = [it.faces ? fmtNum(it.faces) + ' polys' : null, it.size ? (it.size / 1048576).toFixed(1) + ' MB' : null, it.likes != null ? '♥ ' + fmtNum(it.likes) : null, it.downloads != null ? '⬇ ' + fmtNum(it.downloads) : null].filter(Boolean).join(' · ');
  el.innerHTML = `<div class="thumb">${thumb}<div class="badges">${fm}</div><button class="heart ${favs[it.id] ? 'on' : ''}" title="Favorite">♥</button><span class="src">${SRC_NAME[it.source]}</span></div>
  <div class="cbody"><div class="ctitle" title="${esc(it.title)}">${esc(it.title)}</div><div class="cmeta"><span>${esc(it.author || '')}</span><span>${meta || esc(it.license)}</span></div></div>`;
  el.onclick = e => { if (e.target.closest('.heart')) { toggleFav(it); e.target.closest('.heart').classList.toggle('on', !!favs[it.id]); if (favView) renderFavs(); } else openModel(it); };
  return el;
}
function render(list, append) {
  const g = $('#grid'); if (!append) g.innerHTML = '';
  list.forEach((it, i) => g.append(card(it, i)));
}
function toggleFav(it) {
  if (favs[it.id]) delete favs[it.id]; else favs[it.id] = it;
  store.set('favs', favs); $('#favCount').textContent = Object.keys(favs).length;
  $('#favToggle').classList.toggle('on', favView);
}
function renderFavs() {
  const list = Object.values(favs);
  $('#status').innerHTML = `Favorites<small>${list.length} saved</small>`;
  $('#notice').hidden = true; $('#related').innerHTML = ''; $('#loadMore').hidden = true;
  $('#grid').innerHTML = list.length ? '' : '<div class="empty"><b>No favorites yet</b>Tap ♥ on any model to save it here.</div>';
  list.forEach((it, i) => $('#grid').append(card(it, i)));
}

/* ---------- suggestions ---------- */
function remember(q) { history = [q, ...history.filter(h => h.toLowerCase() !== q.toLowerCase())].slice(0, 8); store.set('history', history); }
let sel = -1;
function showSuggest() {
  const v = $('#q').value.trim().toLowerCase();
  const rec = history.filter(h => h.toLowerCase().includes(v) && h.toLowerCase() !== v).slice(0, 5);
  const tr = TRENDING.filter(t => t.includes(v) && !rec.includes(t)).slice(0, 6);
  const fmtHint = /\b(stl|obj|glb)\b/i.test(v) ? [] : v ? ['stl', 'obj', 'glb'].map(f => [`${v} ${f}`, `only ${f.toUpperCase()} files`]) : [];
  const rows = [['Recent', rec.map(r => [r, ''])], ['Trending', tr.map(r => [r, ''])], ['Filter by format', fmtHint]].filter(r => r[1].length);
  const box = $('#suggest'); sel = -1;
  if (!rows.length) { box.hidden = true; return; }
  box.innerHTML = rows.map(([h, l]) => `<h5>${h}</h5>` + l.map(([t, n]) => `<div class="s" data-q="${esc(t)}"><span>${esc(t)}</span><em>${n}</em></div>`).join('')).join('');
  box.hidden = false;
}
$('#q').addEventListener('input', showSuggest);
$('#q').addEventListener('focus', showSuggest);
$('#q').addEventListener('keydown', e => {
  const rows = $$('#suggest .s'); if ($('#suggest').hidden || !rows.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
    rows.forEach((r, i) => r.classList.toggle('sel', i === sel)); $('#q').value = rows[sel].dataset.q;
  }
});
$('#suggest').addEventListener('mousedown', e => { const r = e.target.closest('.s'); if (r) { $('#q').value = r.dataset.q; $('#searchForm').requestSubmit(); } });
document.addEventListener('click', e => { if (!e.target.closest('.search')) $('#suggest').hidden = true; });

$('#searchForm').addEventListener('submit', e => {
  e.preventDefault(); $('#suggest').hidden = true; $('#q').blur();
  const { q, formats } = parseQuery($('#q').value);
  S.q = q; if (formats.length) S.formats = formats;
  favView = false; $('#favToggle').classList.remove('on');
  syncUI(); run();
});

/* ---------- filters ---------- */
$$('#fmtChips .chip').forEach(c => c.onclick = () => { const f = c.dataset.fmt; S.formats = S.formats.includes(f) ? S.formats.filter(x => x !== f) : [...S.formats, f]; syncUI(); run(); });
$$('[data-src]').forEach(c => c.onchange = () => { S.sources = $$('[data-src]').filter(x => x.checked).map(x => x.dataset.src); syncUI(); run(); });
$('#sort').onchange = e => { S.sort = e.target.value; syncUI(); run(); };
$('#license').onchange = e => { S.license = e.target.value; syncUI(); run(); };
$('#faces').oninput = e => { S.faces = FACE_STEPS[e.target.value]; $('#faceLabel').textContent = S.faces ? '≤ ' + fmtNum(S.faces) : 'Any'; };
$('#faces').onchange = () => { syncUI(); run(); };
for (const k of ['downloadable', 'animated', 'staffpicks', 'printable']) $('#' + k).onchange = e => { S[k] = e.target.checked; syncUI(); run(); };
$('#resetFilters').onclick = () => { S = { ...defaults(), q: S.q }; syncUI(); run(); };
$('#loadMore').onclick = () => run(true);
$('#favToggle').onclick = () => { favView = !favView; $('#favToggle').classList.toggle('on', favView); favView ? renderFavs() : run(); };
$('#filterBtn').onclick = () => $('#filters').classList.toggle('open');
$('#filters').addEventListener('click', e => { if (e.target === $('#filters')) $('#filters').classList.remove('open'); });
document.addEventListener('keydown', e => {
  if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('#q').focus(); }
  if (e.key === 'Escape') closeModal();
});

/* ---------- viewer modal ---------- */
let viewer, cur = null, curFile = null, curBuf = null, loadSeq = 0;
const stage = $('#stage');
const toast = t => { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (e.hidden = true), 2600); };
const fmtSize = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1024).toFixed(0) + ' KB');
function pickFile(files) {
  return files.find(f => f.format === 'glb' && !f.draco) || files.find(f => f.format === 'glb') || files.find(f => !f.zip) || files[0];
}
// Multi-part items (e.g. Thingiverse assemblies) list an "all parts" pseudo-entry first.
function partsOf(it) {
  const ps = (it.files || []).filter(f => !f.zip && ['stl', 'obj', 'glb'].includes(f.format));
  return ps.length > 1 ? ps : null;
}
function openModel(it) {
  cur = it; $('#modal').hidden = false; document.body.style.overflow = 'hidden';
  $('#mTitle').textContent = it.title;
  $('#mMeta').textContent = [it.author, SRC_NAME[it.source], it.license].filter(Boolean).join(' · ');
  $('#mPage').href = it.pageUrl; $('#mFav').classList.toggle('on', !!favs[it.id]);
  $('#mPage').textContent = it.source === 'makerworld' ? 'MakerWorld ↗' : it.source === 'printables' ? 'Printables ↗' : 'Source ↗';
  const info = [['Source', SRC_NAME[it.source]], ['Author', it.author], ['License', it.license], ['Polygons', it.faces ? it.faces.toLocaleString() : null], ['Views', it.views != null ? it.views.toLocaleString() : null], ['Likes', it.likes != null ? it.likes.toLocaleString() : null], ['Formats', it.formats.map(f => f.toUpperCase()).join(', ') || 'Viewer only']];
  setInfo(info);
  $('#tags').innerHTML = ''; $('#tagsBox').hidden = !(it.tags || []).length;
  (it.tags || []).forEach(t => { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { closeModal(); S.q = t; syncUI(); favView = false; run(); }; $('#tags').append(b); });
  $('#viewErr').hidden = true; $('#poster').hidden = true; $('#extMsg').hidden = true;
  if (it.viewer === 'external') {
    if (viewer) viewer.canvas.style.display = 'none';
    $('#embed').hidden = true; $('#embed').src = 'about:blank';
    $('#tools').hidden = true; $('#convertBox').hidden = true; $('#loader').hidden = true;
    $('#poster').hidden = !it.thumb; if (it.thumb) $('#poster').src = it.thumb;
    $('#extMsg').hidden = false;
    $('#extMsg').innerHTML = '<b>Printable model on MakerWorld</b><span>MakerWorld files need a Bambu Cloud sign-in, so this model opens on makerworld.com. Printables models open right here in the 3D viewer.</span>';
    $('#fileSel').innerHTML = '<option>Hosted on MakerWorld</option>'; $('#fileSel').disabled = true;
    $('#dlOrig').textContent = 'Open on MakerWorld ↗';
    return;
  }
  if (it.viewer === 'embed') {
    $('#embed').hidden = false; $('#embed').src = it.embedUrl;
    if (viewer) viewer.canvas.style.display = 'none';
    $('#tools').hidden = true; $('#convertBox').hidden = true; $('#loader').hidden = true;
    $('#fileSel').innerHTML = '<option>Streamed from Sketchfab</option>'; $('#fileSel').disabled = true;
    $('#dlOrig').textContent = it.downloadable ? '⬇ Download on Sketchfab ↗' : 'Open on Sketchfab ↗';
    return;
  }
  $('#embed').hidden = true; $('#embed').src = 'about:blank'; $('#tools').hidden = false; $('#convertBox').hidden = false;
  $('#fileSel').disabled = false; $('#dlOrig').textContent = '⬇ Download original';
  const mp = partsOf(it);
  it._parts = mp;
  it._fileOpts = mp ? [{ format: 'multi', label: '⛓ All ' + mp.length + ' parts', parts: mp }, ...it.files] : it.files;
  $('#fileSel').innerHTML = it._fileOpts.map((f, i) => `<option value="${i}">${esc(f.label)}</option>`).join('');
  const f = mp ? it._fileOpts[0] : pickFile(it.files);
  $('#fileSel').value = it._fileOpts.indexOf(f);
  loadRemote(f);
}
function setInfo(rows) { $('#info').innerHTML = rows.filter(r => r[1]).map(([k, v]) => `<dt>${k}</dt><dd title="${esc(v)}">${esc(v)}</dd>`).join(''); }
function ensureViewer() {
  if (!viewer) { viewer = new Viewer(stage); }
  viewer.canvas.style.display = ''; viewer.resize();
  return viewer;
}
async function fetchBuf(url, onProg) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Download failed (${r.status})`);
  const total = +r.headers.get('content-length') || 0, rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProg?.(got, total); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out.buffer;
}
async function loadRemote(file) {
  const my = ++loadSeq; curFile = file; curBuf = null;
  $('#viewErr').hidden = true; $('#loader').hidden = false; $('#loadBar').style.width = '0';
  $('#loadTxt').textContent = 'Downloading model…';
  const v = ensureViewer();
  try {
    if (file.format === 'multi') {
      // download every part, then merge them into one assembly
      const ps = file.parts;
      const bufs = [];
      let done = 0;
      for (const p of ps) {
        const b = await fetchBuf(p.url, (g, t) => { if (my === loadSeq) { $('#loadBar').style.width = ((done + (t ? g / t : 0.5)) / ps.length) * 100 + '%'; $('#loadTxt').textContent = `Downloading part ${done + 1} of ${ps.length}…`; } });
        if (my !== loadSeq) return;
        bufs.push({ buffer: b, ext: p.format });
        done++;
      }
      curBuf = null;
      $('#loadTxt').textContent = 'Building assembly…';
      await new Promise(r => setTimeout(r, 30));
      const st = await v.loadParts(bufs);
      if (my !== loadSeq) return;
      showStats(st, { format: ps[0].format });
      $('#loader').hidden = true;
      return;
    }
    const buf = await fetchBuf(file.url, (g, t) => { if (my === loadSeq) { $('#loadBar').style.width = t ? (g / t) * 100 + '%' : '60%'; $('#loadTxt').textContent = `Downloading ${fmtSize(g)}${t ? ' / ' + fmtSize(t) : ''}`; } });
    if (my !== loadSeq) return;
    curBuf = buf; $('#loadTxt').textContent = 'Building scene…';
    await new Promise(r => setTimeout(r, 30));
    const st = await v.load(buf.slice(0), file.zip ? 'zip' : file.format);
    if (my !== loadSeq) return;
    showStats(st, file);
    $('#loader').hidden = true;
  } catch (e) {
    if (my !== loadSeq) return;
    $('#loader').hidden = true; $('#viewErr').hidden = false; $('#viewErr').textContent = 'Could not display this file: ' + e.message;
  }
}
function showStats(st, file) {
  const d = st.size, u = file?.format === 'stl' ? 'mm' : 'units';
  const base = $$('#info dt').length ? [] : [];
  const rows = [...$$('#info dt')].map((dt, i) => [dt.textContent, $$('#info dd')[i].textContent]).filter(r => !['Triangles', 'Vertices', 'Meshes', 'Size'].includes(r[0]));
  rows.push(['Triangles', st.tris.toLocaleString()], ['Vertices', st.verts.toLocaleString()], ['Meshes', String(st.meshes)], ['Size', `${d.x.toFixed(2)} × ${d.y.toFixed(2)} × ${d.z.toFixed(2)} ${u}`]);
  if (file) rows.push(['File size', curBuf ? fmtSize(curBuf.byteLength) : '']);
  setInfo(rows);
}
$('#fileSel').onchange = e => loadRemote(cur._fileOpts ? cur._fileOpts[+e.target.value] : cur.files[+e.target.value]);
function closeModal() {
  if ($('#modal').hidden) return;
  $('#modal').hidden = true; document.body.style.overflow = ''; loadSeq++;
  $('#embed').src = 'about:blank'; viewer?.clear();
}
$('#mClose').onclick = closeModal;
$('#modal').addEventListener('mousedown', e => { if (e.target === $('#modal')) closeModal(); });
$('#mFav').onclick = () => { if (cur && !cur.local) { toggleFav(cur); $('#mFav').classList.toggle('on', !!favs[cur.id]); if (favView) renderFavs(); else $$('.card').length; } };
function save(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
const slug = s => s.replace(/[^\w.-]+/g, '_').slice(0, 60);
$('#dlOrig').onclick = async () => {
  if (cur.viewer === 'embed' || cur.viewer === 'external') return window.open(cur.pageUrl, '_blank');
  if (cur.local) return save(new Blob([curBuf]), cur.title);
  if (curFile?.format === 'multi') {
    // download every part of the assembly
    try {
      for (const p of curFile.parts) {
        const b = await fetchBuf(p.url);
        save(new Blob([b]), slug(cur.title || 'model') + '_' + slug(p.label) + '.' + p.format);
        await new Promise(r => setTimeout(r, 350));
      }
      toast('Download started');
    } catch (e) { toast(e.message); }
    return;
  }
  try {
    if (!curBuf) curBuf = await fetchBuf(curFile.url);
    save(new Blob([curBuf]), slug(cur.title || 'model') + '.' + (curFile.format || 'bin'));
    toast('Download started');
  } catch (e) { toast(e.message); }
};
$$('[data-export]').forEach(b => b.onclick = async () => {
  try {
    const f = b.dataset.export, blob = await viewer.export(f);
    save(blob, slug(cur.title) + '.' + f); toast(`Converted to ${f.toUpperCase()} · ${fmtSize(blob.size)}`);
  } catch (e) { toast('Export failed: ' + e.message); }
});
$$('#tools button').forEach(b => b.onclick = () => {
  const t = b.dataset.t;
  if (t === 'reset') return viewer.resetCamera();
  b.classList.toggle('on');
  const on = b.classList.contains('on');
  if (t === 'rotate') viewer.controls.autoRotate = on;
  if (t === 'wire') viewer.setWire(on);
  if (t === 'grid') viewer.grid.visible = on;
  if (t === 'bg') stage.classList.toggle('light', on);
});

/* ---------- local files (button + drag & drop) ---------- */
async function openLocal(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (!['stl', 'obj', 'glb', 'gltf'].includes(ext)) return toast('Unsupported file. Use STL, OBJ or GLB.');
  cur = { id: 'local', local: true, title: file.name, files: [], formats: [ext], license: 'Local file', source: 'local', viewer: 'three', pageUrl: '#' };
  $('#modal').hidden = false; document.body.style.overflow = 'hidden';
  $('#mTitle').textContent = file.name; $('#mMeta').textContent = 'Local file · stays on your computer'; $('#mPage').removeAttribute('href');
  $('#embed').hidden = true; $('#tools').hidden = false; $('#convertBox').hidden = false; $('#tagsBox').hidden = true;
  $('#fileSel').innerHTML = `<option>${esc(file.name)}</option>`; $('#fileSel').disabled = true; $('#dlOrig').textContent = '⬇ Save a copy';
  setInfo([['Format', ext.toUpperCase()]]); $('#viewErr').hidden = true; $('#loader').hidden = false; $('#loadTxt').textContent = 'Reading file…'; $('#loadBar').style.width = '100%';
  const v = ensureViewer();
  try {
    curBuf = await file.arrayBuffer(); curFile = { format: ext };
    const st = await v.load(curBuf.slice(0), ext); showStats(st, curFile); $('#loader').hidden = true;
  } catch (e) { $('#loader').hidden = true; $('#viewErr').hidden = false; $('#viewErr').textContent = 'Could not display this file: ' + e.message; }
}
$('#localFile').onchange = e => { if (e.target.files[0]) openLocal(e.target.files[0]); e.target.value = ''; };
let dragN = 0;
addEventListener('dragenter', e => { if (e.dataTransfer?.types?.includes('Files')) { dragN++; $('#drop').hidden = false; } });
addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('#drop').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragN = 0; $('#drop').hidden = true; if (e.dataTransfer.files[0]) openLocal(e.dataTransfer.files[0]); });

/* ---------- boot ---------- */
$('#favCount').textContent = Object.keys(favs).length;
readHash(); syncUI(); run();
addEventListener('hashchange', () => { /* manual hash edits */ });