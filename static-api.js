// Browser-side search for the GitHub Pages build.
// GitHub Pages is static, so the Node proxy endpoints are unavailable here.
// These sources are queried directly from the browser (all send CORS headers):
// Sketchfab, Smithsonian Open Access, NASA 3D Resources, Khronos glTF samples,
// Wikimedia Commons, Poly Pizza, Objaverse, Hugging Face, Thingiverse.
// Printables, MakerWorld and NIH 3D need the local server.

const PER_SOURCE = 12;
const KH = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/';
const VIEW_ONLY = new Set(['sketchfab']);

// licence filter (Sketchfab is filtered upstream by its own API parameter)
function licenseMatch(item, filter) {
if (!filter) return true;
if (item.source === 'sketchfab') return true;
const l = String(item.license || '');
if (filter === 'cc0') return /\bCC0\b|public domain/i.test(l);
if (filter === 'by') return /attribution/i.test(l) && !/non-?commercial/i.test(l) && !/share alike/i.test(l);
if (filter === 'by-sa') return /share alike/i.test(l) && !/non-?commercial/i.test(l);
if (filter === 'nc') return /non-?commercial/i.test(l);
return true;
}

const cache = new Map();
async function cached(key, ttlMs, fn) {
const hit = cache.get(key);
if (hit && Date.now() - hit.t < ttlMs) return hit.v;
const v = await fn();
cache.set(key, { t: Date.now(), v });
return v;
}
async function getJSON(url, headers = {}, timeout = 20000) {
const r = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeout) });
if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
return r.json();
}
const tokens = s => (s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function score(title, extra, q) {
const qt = tokens(q);
if (!qt.length) return 1;
const t = title.toLowerCase(), e = (extra || '').toLowerCase();
let s = 0;
for (const w of qt) {
if (t.includes(w)) s += t.startsWith(w) ? 3 : 2;
else if (e.includes(w)) s += 1;
else return 0;
}
return s;
}
const fmtOf = f => ({ glb: 'glb', gltf: 'glb', obj: 'obj', stl: 'stl' }[f] || null);
const plain = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();

/* ---------- Sketchfab ---------- */
const SK_SORT = { relevance: '', popular: '-likeCount', views: '-viewCount', newest: '-publishedAt' };
const SK_LICENSE = { cc0: 'cc0', by: 'by', 'by-sa': 'by-sa', nc: 'by-nc' };
async function sketchfab(p) {
const u = new URL('https://api.sketchfab.com/v3/search');
u.searchParams.set('type', 'models');
u.searchParams.set('count', PER_SOURCE);
u.searchParams.set('cursor', (p.page - 1) * PER_SOURCE);
if (p.q) u.searchParams.set('q', p.q);
if (p.downloadable) u.searchParams.set('downloadable', 'true');
if (p.animated) u.searchParams.set('animated', 'true');
if (p.staffpicks) u.searchParams.set('staffpicked', 'true');
if (SK_SORT[p.sort]) u.searchParams.set('sort_by', SK_SORT[p.sort]);
if (p.maxFaces) u.searchParams.set('max_face_count', p.maxFaces);
if (SK_LICENSE[p.license]) u.searchParams.set('license', SK_LICENSE[p.license]);
const d = await cached('sk:' + u.href, 5 * 60e3, () => getJSON(u.href));
const items = (d.results || []).map(m => {
const imgs = (m.thumbnails?.images || []).slice().sort((a, b) => a.width - b.width);
const thumb = (imgs.find(i => i.width >= 400) || imgs[imgs.length - 1])?.url;
return {
id: 'sk-' + m.uid, source: 'sketchfab', title: m.name, author: m.user?.displayName || m.user?.username,
thumb, formats: [], files: [], viewer: 'embed', embedUrl: m.embedUrl + '?autostart=1&ui_theme=dark',
pageUrl: m.viewerUrl, license: m.license?.label || 'Standard', faces: m.faceCount, views: m.viewCount, likes: m.likeCount,
tags: (m.tags || []).map(t => t.name).slice(0, 8), downloadable: !!m.isDownloadable, animated: (m.animationCount || 0) > 0,
date: m.publishedAt, printable: false,
};
});
return { items, more: !!d.next };
}

/* ---------- Smithsonian Open Access ---------- */
async function smithsonian(p) {
const q = (p.q ? '(' + p.q + ') AND ' : '') + 'online_media_type:"3D Models"';
const u = new URL('https://api.si.edu/openaccess/api/v1.0/search');
u.searchParams.set('q', q);
u.searchParams.set('rows', PER_SOURCE);
u.searchParams.set('start', (p.page - 1) * PER_SOURCE);
u.searchParams.set('api_key', 'DEMO_KEY');
const d = await cached('si:' + u.href, 30 * 60e3, () => getJSON(u.href));
const items = [];
for (const row of d.response?.rows || []) {
const dn = row.content?.descriptiveNonRepeating || {};
const media = (dn.online_media?.media || []).find(m => m.resources?.length);
if (!media) continue;
const files = [];
for (const r of media.resources) {
const a = r.attributes?.[0] || {};
const f = fmtOf((a.MODEL_FILE_TYPE || '').toLowerCase());
if (!f || r.type !== '3D mesh') continue;
const zip = /\.zip$/i.test(r.url);
const label = f.toUpperCase() + ' · ' + (r.category || 'model') + (a.DRACO_COMPRESSED ? ' · Draco' : '') + (zip ? ' (zip)' : '');
files.push({ format: f, url: r.url, label, zip, draco: !!a.DRACO_COMPRESSED });
}
if (!files.length) continue;
items.push({
id: 'si-' + row.id, source: 'smithsonian', title: row.title, author: dn.data_source || 'Smithsonian',
thumb: media.thumbnail, formats: [...new Set(files.map(f => f.format))], files, viewer: 'three',
pageUrl: dn.record_link || media.content, license: 'CC0', faces: null,
printable: files.some(f => f.format === 'stl'),
tags: [row.content?.indexedStructured?.object_type?.[0]].filter(Boolean),
});
}
const total = d.response?.rowCount || 0;
return { items, more: total > p.page * PER_SOURCE };
}

/* ---------- NASA 3D Resources (prebuilt catalogue) ---------- */
async function loadNasa() {
return cached('nasa', 24 * 3600e3, () => getJSON(new URL('./data/nasa.json', import.meta.url).href, {}, 30000));
}
async function nasa(p) {
const all = await loadNasa();
const rows = all.map(g => ({ g, s: score(g.name, g.cat, p.q) })).filter(x => x.s > 0);
rows.sort((a, b) => b.s - a.s || a.g.name.localeCompare(b.g.name));
const from = (p.page - 1) * PER_SOURCE;
const items = rows.slice(from, from + PER_SOURCE).map(({ g }) => ({
id: 'nasa-' + g.cat + g.name, source: 'nasa', title: g.name, author: 'NASA', thumb: null,
formats: [...new Set(g.files.map(f => f.format))], files: g.files, viewer: 'three',
pageUrl: 'https://nasa3d.arc.nasa.gov/models', license: 'Public domain', faces: null,
printable: g.cat === '3D Printing' || g.files.some(f => f.format === 'stl'),
tags: [g.cat === '3D Printing' ? 'printable' : 'space'],
size: Math.min(...g.files.map(f => f.size)),
}));
return { items, more: rows.length > from + PER_SOURCE };
}

/* ---------- Khronos glTF samples ---------- */
async function khronos(p) {
const all = await cached('khronos', 24 * 3600e3, () => getJSON(KH + 'model-index.json'));
const rows = all.filter(m => m.variants?.['glTF-Binary'])
.map(m => ({ m, s: score(m.label, (m.tags || []).join(' '), p.q) })).filter(x => x.s > 0);
rows.sort((a, b) => b.s - a.s || a.m.label.localeCompare(b.m.label));
const from = (p.page - 1) * PER_SOURCE;
const items = rows.slice(from, from + PER_SOURCE).map(({ m }) => ({
id: 'kh-' + m.name, source: 'khronos', title: m.label, author: 'Khronos Group',
thumb: KH + m.name + '/' + m.screenshot, formats: ['glb'],
files: [{ format: 'glb', url: KH + m.name + '/glTF-Binary/' + m.variants['glTF-Binary'], label: 'GLB · glTF-Binary' }],
viewer: 'three', pageUrl: 'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/' + m.name,
license: 'See repo', tags: m.tags || [], printable: false,
}));
return { items, more: rows.length > from + PER_SOURCE };
}

/* ---------- Wikimedia Commons STL files ---------- */
async function commons(p) {
const q = (p.q || '').trim();
if (!q) return { items: [], more: false };
const off = (p.page - 1) * PER_SOURCE;
const s = await cached('wc:s:' + q + ':' + p.page, 10 * 60e3, () => getJSON(
'https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=' + encodeURIComponent(q + ' stl') +
'&srnamespace=6&srlimit=36&sroffset=' + off + '&format=json&origin=*'));
const titles = (s.query?.search || []).map(r => r.title).filter(t => /\.stl$/i.test(t)).slice(0, PER_SOURCE * 2);
if (!titles.length) return { items: [], more: false };
const info = await cached('wc:i:' + titles.join('|'), 30 * 60e3, () => getJSON(
'https://commons.wikimedia.org/w/api.php?action=query&titles=' + encodeURIComponent(titles.join('|')) +
'&prop=imageinfo&iiprop=url%7Csize%7Cmime%7Cextmetadata&iiurlwidth=600&format=json&origin=*'));
const byTitle = new Map(Object.values(info.query?.pages || {}).map(pg => [pg.title, pg]));
const items = [];
for (const t of titles) {
const pg = byTitle.get(t), ii = pg?.imageinfo?.[0];
if (!ii || !ii.url || (ii.size || 0) > 80 * 1048576) continue;
const meta = ii.extmetadata || {};
const title = t.replace(/^File:/, '').replace(/\.stl$/i, '').replace(/_/g, ' ').trim();
const mb = ((ii.size || 0) / 1048576).toFixed(1);
items.push({
id: 'wc-' + pg.pageid, source: 'commons', title, author: plain(meta.Artist?.value) || 'Wikimedia Commons',
thumb: ii.thumburl || null, formats: ['stl'],
files: [{ format: 'stl', url: ii.url, size: ii.size, label: 'STL · ' + mb + ' MB' }],
viewer: 'three', pageUrl: ii.descriptionurl, license: plain(meta.LicenseShortName?.value) || 'See Commons',
faces: null, size: ii.size, printable: true, tags: ['stl', 'wc'],
});
}
return { items, more: (s.query?.searchinfo?.totalhits || 0) > off + PER_SOURCE };
}

/* ---------- bundled catalogues (Poly Pizza, Objaverse, Hugging Face) ---------- */
const OBJV_BASE = 'https://huggingface.co/datasets/allenai/objaverse/resolve/main/';
async function loadGzJson(name) {
  const url = new URL('./data/' + name + '.json.gz', import.meta.url).href;
  const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const isGzip = buf[0] === 0x1f && buf[1] === 0x8b;
  if (isGzip && typeof DecompressionStream === 'function') {
    const ds = new DecompressionStream('gzip');
    const out = await new Response(new Blob([buf]).stream().pipeThrough(ds)).text();
    return JSON.parse(out);
  }
  if (isGzip) throw new Error('gzip decompression unsupported in this browser');
  return JSON.parse(new TextDecoder().decode(buf)); // already decoded by the server
}
async function poly(p) {
  const all = await loadGzJson('poly');
  const rows = all.map(m => ({ m, s: score(m.t, m.a, p.q) })).filter(x => x.s > 0);
  rows.sort((a, b) => b.s - a.s || a.m.t.localeCompare(b.m.t));
  const from = (p.page - 1) * PER_SOURCE;
  const items = rows.slice(from, from + PER_SOURCE).map(({ m }) => ({
    id: 'pp-' + m.u, source: 'poly', title: m.t, author: m.a, thumb: m.th, formats: ['glb'],
    files: [{ format: 'glb', url: m.u, label: 'GLB · Poly Pizza' }],
    viewer: 'three', pageUrl: m.p, license: 'Poly Pizza licence', faces: null, printable: false,
    tags: ['poly pizza', 'google poly'],
  }));
  return { items, more: rows.length > from + PER_SOURCE };
}
async function objaverse(p) {
  const all = await loadGzJson('objaverse');
  const rows = all.map(m => ({ m, s: score(m.t, '', p.q) })).filter(x => x.s > 0);
  rows.sort((a, b) => b.s - a.s || b.m.k - a.m.k || a.m.t.localeCompare(b.m.t));
  const from = (p.page - 1) * PER_SOURCE;
  const items = rows.slice(from, from + PER_SOURCE).map(({ m }) => ({
    id: 'ov-' + m.u, source: 'objaverse', title: m.t, author: 'Objaverse', thumb: m.h || null,
    formats: ['glb'], files: [{ format: 'glb', url: OBJV_BASE + m.p, label: 'GLB · Objaverse' }],
    viewer: 'three', pageUrl: 'https://sketchfab.com/3d-models/' + m.u, license: m.l || 'See source',
    faces: m.f || null, likes: m.k || null, views: m.v || null, printable: false, tags: ['objaverse', 'ai 3d'],
  }));
  return { items, more: rows.length > from + PER_SOURCE };
}
async function huggingface(p) {
  const all = await loadGzJson('hf');
  const rows = all.map(m => ({ m, s: score(m.t, m.a + ' ' + (m.c || ''), p.q) })).filter(x => x.s > 0);
  rows.sort((a, b) => b.s - a.s || a.m.t.localeCompare(b.m.t));
  const from = (p.page - 1) * PER_SOURCE;
  const items = rows.slice(from, from + PER_SOURCE).map(({ m }) => ({
    id: 'hf-' + m.c + '-' + m.f, source: 'huggingface', title: m.t, author: m.a, thumb: null,
    formats: [/\.obj$/i.test(m.f) ? 'obj' : 'glb'],
    files: [{ format: /\.obj$/i.test(m.f) ? 'obj' : 'glb', url: m.u, size: m.s, label: (/\.obj$/i.test(m.f) ? 'OBJ' : 'GLB') + ' · Hugging Face' }],
    viewer: 'three', pageUrl: m.p, license: m.l || 'See dataset', faces: null,
    printable: false, tags: ['hugging face', m.c].filter(Boolean),
  }));
  return { items, more: rows.length > from + PER_SOURCE };
}

/* ---------- Thingiverse ---------- */
// api.thingiverse.com/v2 accepts an anonymous "view" token and sends CORS headers,
// so the browser-only build can query it directly.
const TV_API = 'https://api.thingiverse.com/v2/';
let tvToken = '', tvTokenAt = 0;
async function tvAuth() {
  if (tvToken && Date.now() - tvTokenAt < 30 * 60e3) return tvToken;
  const j = await getJSON(TV_API + 'auth/view', {}, 20000);
  if (!j.access) throw new Error('Thingiverse auth unavailable');
  tvToken = j.access; tvTokenAt = Date.now();
  return tvToken;
}
async function tvGet(pathq, timeout = 20000) {
  const token = await tvAuth();
  const r = await fetch(TV_API + pathq, {
    headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) throw new Error('Thingiverse ' + r.status + ' ' + r.statusText);
  return r.json();
}
// valid API sort values: relevant, newest, popular, makes, makes_date, featured, text, trending
// The API's "popular"/"makes" sorts ignore the search term, so we always fetch term-relevant
// results and rank by likes locally instead.
const TV_SORT = { relevance: 'relevant', popular: 'relevant', views: 'relevant', newest: 'newest', name: 'relevant' };
function tvFiles(d) {
  const files = [];
  for (const f of (d?.zip_data?.files || [])) {
    const name = f.name || 'model';
    const ext = (name.split('.').pop() || '').toLowerCase();
    const zip = ext === 'zip';
    const format = zip ? 'stl' : ({ stl: 'stl', obj: 'obj', glb: 'glb', gltf: 'glb' }[ext] || null);
    if (!format || !f.url) continue;
    files.push({ format, url: f.url, label: (zip ? 'ZIP · ' : format.toUpperCase() + ' · ') + name, zip });
  }
  return files;
}
async function thingiverse(p) {
  const q = (p.q || '').trim();
  const u = new URL(TV_API + 'search/things');
  u.searchParams.set('page', p.page);
  u.searchParams.set('per_page', PER_SOURCE);
  u.searchParams.set('sort', TV_SORT[p.sort] || 'relevant');
  if (q) u.searchParams.set('term', q);
  const d = await cached('tv:s:' + u.href, 5 * 60e3, () => tvGet('search/things' + u.search));
  const hits = d.hits || [];
  const details = await Promise.all(hits.map(h =>
    cached('tv:d:' + h.id, 24 * 3600e3, () => tvGet('things/' + h.id + '/complete')).catch(() => null)));
  const items = [];
  hits.forEach((h, i) => {
    const det = details[i] || {};
    const files = tvFiles(det);
    const formats = [...new Set(files.map(f => f.format))];
    items.push({
      id: 'tv-' + h.id, source: 'thingiverse', title: h.name, author: h.creator?.name || 'Thingiverse',
      thumb: h.thumbnail || null, formats, files, viewer: files.length ? 'three' : 'external',
      pageUrl: h.public_url || ('https://www.thingiverse.com/thing:' + h.id),
      license: det.license || 'Creative Commons - Attribution', faces: null,
      likes: h.like_count, downloads: h.collect_count, comments: h.comment_count,
      printable: formats.includes('stl'),
      tags: (det.tags || []).map(t => t.name).slice(0, 8), date: h.created_at,
    });
  });
  if (p.sort === 'popular' || p.sort === 'views') items.sort((a, b) => (b.likes || 0) - (a.likes || 0));
  return { items, more: (d.total || 0) > p.page * PER_SOURCE };
}

const SOURCES = { sketchfab, smithsonian, nasa, khronos, commons, poly, objaverse, huggingface, thingiverse };
export const STATIC_SOURCES = Object.keys(SOURCES);
export const UNSUPPORTED_SOURCES = ['printables', 'makerworld', 'nih'];

export async function searchLocal(qs) {
const p = {
q: (qs.get('q') || '').trim().slice(0, 120),
page: Math.max(1, +qs.get('page') || 1),
sort: qs.get('sort') || 'relevance',
license: qs.get('license') || '',
maxFaces: +qs.get('maxFaces') || 0,
downloadable: qs.get('downloadable') === '1',
animated: qs.get('animated') === '1',
staffpicks: qs.get('staffpicks') === '1',
printable: qs.get('printable') === '1',
};
const formats = (qs.get('formats') || '').split(',').filter(f => ['glb', 'obj', 'stl'].includes(f));
let sources = (qs.get('sources') || Object.keys(SOURCES).join(',')).split(',').filter(s => SOURCES[s]);
if (!sources.length) sources = Object.keys(SOURCES);
if (formats.length) sources = sources.filter(s => !VIEW_ONLY.has(s));

const res = await Promise.allSettled(sources.map(s => SOURCES[s](p)));
const errors = {}, lists = [];
let more = false;
res.forEach((r, i) => {
if (r.status === 'fulfilled') { lists.push(r.value.items); more = more || r.value.more; }
else { errors[sources[i]] = String(r.reason?.message || r.reason); lists.push([]); }
});

let items = [];
for (let i = 0; i < PER_SOURCE; i++) for (const l of lists) if (l[i]) items.push(l[i]);
if (formats.length) items = items.filter(it => it.formats.some(f => formats.includes(f)));
if (p.maxFaces) items = items.filter(it => !it.faces || it.faces <= p.maxFaces);
if (p.license) items = items.filter(it => licenseMatch(it, p.license));
if (p.printable) items = items.filter(it => it.printable);
if (p.sort === 'name') items.sort((a, b) => a.title.localeCompare(b.title));
return { items, more, errors, page: p.page, sources, viewOnlyHidden: formats.length > 0, static: true };
}
