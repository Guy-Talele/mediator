// Médiator : lecteur de musique (bibliothèque, playlists, égaliseur, paroles, radios, outils de guitare)
import { readTags, parseLrc, hasStamps } from './tags.js';
import { Engine, EQ_FREQS, dbToGain, eqResponse } from './engine.js';

// Numéro affiché dans Réglages, À propos : à changer à chaque mise à jour
const APP_VERSION = 'version 1.6 du 10 décembre 2026';

// ============================================================ Outils
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const SVGNS = 'http://www.w3.org/2000/svg';

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : String(k));
  return el;
}
function icon(name, cls) {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
  s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(SVGNS, 'use');
  u.setAttribute('href', '#i-' + name);
  s.append(u);
  return s;
}
const setIcon = (btn, name) => { const u = btn && btn.querySelector('use'); if (u) u.setAttribute('href', '#i-' + name); };
const iconBtn = (name, label, onclick, extra = {}) => h('button', Object.assign({ class: 'icon-btn', type: 'button', 'aria-label': label, onclick }, extra), icon(name));

function fmtTime(s) {
  if (!Number.isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (hh ? hh + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
}
function fmtTenth(s) {
  if (!Number.isFinite(s)) return '–';
  const m = Math.floor(s / 60), x = s - m * 60;
  return m + ':' + x.toFixed(1).padStart(4, '0').replace('.', ',');
}
function fmtLong(sec) {
  const m = Math.round((sec || 0) / 60);
  if (m < 60) return m + ' min';
  const hh = Math.floor(m / 60), mm = m % 60;
  return hh + ' h' + (mm ? ' ' + String(mm).padStart(2, '0') : '');
}
const nf = new Intl.NumberFormat('fr-FR');
const count = (n, one, many) => nf.format(n) + ' ' + (n > 1 ? many : one);
const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function fnvNum(str) { let x = 0x811c9dc5; for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 0x01000193); } return x >>> 0; }
const fnv = str => fnvNum(str).toString(36);
function fnvBytes(u) { let x = 0x811c9dc5; const n = Math.min(u.length, 8192); for (let i = 0; i < n; i++) { x ^= u[i]; x = Math.imul(x, 0x01000193); } return (x >>> 0).toString(36) + u.length.toString(36); }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const isAndroid = /Android/i.test(navigator.userAgent);
function shuffleArr(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

let toastTimer = null;
function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

const store = {
  get(k, d) { try { const v = localStorage.getItem('med.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('med.' + k, JSON.stringify(v)); } catch (e) { /* mémoire du navigateur indisponible */ } }
};

// ============================================================ Réglages
const EQ_PRESETS = {
  'Plat': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Guitare en avant': [-2, -2, -1, 0, 2, 4, 4, 2, 0, -1],
  'Basses +': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Aigus +': [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  'Voix': [-3, -2, -1, 0, 2, 4, 4, 3, 1, 0],
  'Rock': [4, 3, 2, 0, -1, -1, 1, 3, 4, 4],
  'Pop': [-1, 0, 2, 3, 4, 3, 1, 0, -1, -1],
  'Jazz': [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
  'Classique': [2, 1, 0, 0, 0, 0, -1, -1, 0, 1],
  'Électro': [5, 4, 1, 0, -2, 1, 0, 1, 4, 5],
  'Acoustique': [3, 2, 1, 1, 2, 2, 3, 3, 2, 1]
};
const DEF = {
  theme: 'auto', transition: 'gapless', crossfade: 6, normalize: true, comp: false, resume: true,
  autoLyrics: false, volume: 1, sort: 'title', libSub: 'tracks',
  eq: { on: false, preset: 'Plat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], pre: 0 }, eqUser: {}
};
const S = Object.assign(structuredClone(DEF), store.get('settings', {}));
let settingsTimer = null;
function saveSettings() { clearTimeout(settingsTimer); settingsTimer = setTimeout(() => store.set('settings', S), 250); }
const xfadeSec = () => (S.transition === 'crossfade' ? clamp(S.crossfade || 6, 1, 12) : 0);

function applyTheme() {
  const root = document.documentElement;
  if (S.theme === 'light' || S.theme === 'dark') root.dataset.theme = S.theme; else delete root.dataset.theme;
  const dark = S.theme === 'dark' || (S.theme === 'auto' && !matchMedia('(prefers-color-scheme: light)').matches);
  $('meta[name="theme-color"]').setAttribute('content', dark ? '#16110D' : '#F1E8DC');
  readColors();
  drawWave();
}
let COL = {};
function readColors() {
  const cs = getComputedStyle(document.documentElement);
  for (const k of ['accent', 'faint', 'ink', 'muted', 'line', 'surface-2']) COL[k] = cs.getPropertyValue('--' + k).trim();
}

// ============================================================ Base de données
const db = {
  h: null,
  open() {
    return this.h || (this.h = new Promise((res, rej) => {
      // Version 2 : ajout des playlists de radios (« radiolists »). Les données existantes sont conservées.
      const r = indexedDB.open('mediator', 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const n of ['tracks', 'playlists', 'radios', 'radiolists']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' });
        for (const n of ['files', 'covers', 'lyrics', 'peaks']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n);
      };
      r.onsuccess = () => {
        const d = r.result;
        // Une version plus récente ouverte ailleurs demande la main : on libère la base.
        d.onversionchange = () => { d.close(); this.h = null; };
        res(d);
      };
      r.onerror = () => rej(r.error);
      // Une ancienne version encore ouverte (autre onglet) retarde la mise à jour : on attend qu’elle se ferme.
      r.onblocked = () => toast('Médiator est ouvert dans un autre onglet : fermez-le pour terminer la mise à jour.', 8000);
    }));
  },
  async tx(stores, mode, fn) {
    const d = await this.open();
    return new Promise((res, rej) => {
      const t = d.transaction(stores, mode);
      let out;
      const r = fn(t);
      if (r && typeof r === 'object' && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('transaction annulée'));
    });
  },
  all(s) { return this.tx(s, 'readonly', t => t.objectStore(s).getAll()); },
  get(s, k) { return this.tx(s, 'readonly', t => t.objectStore(s).get(k)); },
  put(s, v, k) { return this.tx(s, 'readwrite', t => { if (k === undefined) t.objectStore(s).put(v); else t.objectStore(s).put(v, k); }); },
  del(s, k) { return this.tx(s, 'readwrite', t => { t.objectStore(s).delete(k); }); }
};

// ============================================================ Bibliothèque
const L = {
  tracks: new Map(), playlists: new Map(), radios: new Map(), radioLists: new Map(),
  albums: [], artists: [], albumByKey: new Map(), artistByKey: new Map(), coverIds: new Set(), version: 0
};
const albumKeyOf = t => (t.album ? norm(t.albumArtist || t.artist || '') + '\u0001' + norm(t.album) : null);
const artistKeyOf = t => norm(t.artist || 'Artiste inconnu');
const byAlbumOrder = (a, b) => (a.disc || 1) - (b.disc || 1) || (a.track || 999) - (b.track || 999) || collator.compare(a.title, b.title);
const coverOf = t => (t ? t.coverId || t.albumCover || null : null);

function rebuildIndex() {
  const albums = new Map(), artists = new Map();
  L.coverIds = new Set();
  for (const t of L.tracks.values()) {
    if (t.coverId) L.coverIds.add(t.coverId);
    t._s = norm([t.title, t.artist, t.album, t.albumArtist, t.genre].filter(Boolean).join(' '));
    const ak = albumKeyOf(t);
    if (ak) {
      let a = albums.get(ak);
      if (!a) albums.set(ak, a = { key: ak, name: t.album, artist: t.albumArtist || t.artist || 'Artiste inconnu', year: null, coverId: null, ids: [], duration: 0 });
      a.ids.push(t.id);
      a.duration += t.duration || 0;
      if (!a.coverId && t.coverId) a.coverId = t.coverId;
      if (t.year && (!a.year || t.year < a.year)) a.year = t.year;
    }
    const rk = artistKeyOf(t);
    let r = artists.get(rk);
    if (!r) artists.set(rk, r = { key: rk, name: t.artist || 'Artiste inconnu', ids: [], coverId: null, albums: new Set() });
    r.ids.push(t.id);
    if (!r.coverId && t.coverId) r.coverId = t.coverId;
    if (ak) r.albums.add(ak);
  }
  for (const a of albums.values()) {
    a.ids.sort((x, y) => byAlbumOrder(L.tracks.get(x), L.tracks.get(y)));
    for (const id of a.ids) L.tracks.get(id).albumCover = a.coverId;
  }
  for (const t of L.tracks.values()) if (!albumKeyOf(t)) t.albumCover = null;
  L.albumByKey = albums;
  L.artistByKey = artists;
  L.albums = [...albums.values()].sort((a, b) => collator.compare(a.name, b.name));
  L.artists = [...artists.values()].sort((a, b) => collator.compare(a.name, b.name));
  L.version++;
}

const pendingSaves = new Set();
let saveTimer = null;
function saveTrack(t) { pendingSaves.add(t.id); clearTimeout(saveTimer); saveTimer = setTimeout(flushTracks, 400); }
async function flushTracks() {
  const list = [...pendingSaves].map(id => L.tracks.get(id)).filter(Boolean);
  pendingSaves.clear();
  if (!list.length) return;
  const clean = t => { const c = Object.assign({}, t); delete c._s; delete c.albumCover; return c; };
  await db.tx('tracks', 'readwrite', x => { const os = x.objectStore('tracks'); for (const t of list) os.put(clean(t)); }).catch(() => {});
}
const cleanTrack = t => { const c = Object.assign({}, t); delete c._s; delete c.albumCover; return c; };

function sortedTrackIds() {
  const arr = [...L.tracks.values()];
  if (S.sort === 'artist') arr.sort((a, b) => collator.compare(a.artist || '￿', b.artist || '￿') || collator.compare(a.album || '', b.album || '') || byAlbumOrder(a, b));
  else if (S.sort === 'added') arr.sort((a, b) => b.addedAt - a.addedAt);
  else if (S.sort === 'duration' || S.sort === 'duration-desc') {
    const dir = S.sort === 'duration' ? 1 : -1;
    // Les titres de durée inconnue restent en fin de liste, dans les deux sens.
    arr.sort((a, b) => (!a.duration - !b.duration) || dir * ((a.duration || 0) - (b.duration || 0)) || collator.compare(a.title, b.title));
  } else arr.sort((a, b) => collator.compare(a.title, b.title));
  return arr.map(t => t.id);
}
const favIds = () => [...L.tracks.values()].filter(t => t.fav).sort((a, b) => (b.favAt || 0) - (a.favAt || 0)).map(t => t.id);
const recentIds = () => [...L.tracks.values()].sort((a, b) => b.addedAt - a.addedAt).slice(0, 100).map(t => t.id);
const topIds = () => [...L.tracks.values()].filter(t => t.plays > 0).sort((a, b) => b.plays - a.plays || (b.lastPlayed || 0) - (a.lastPlayed || 0)).slice(0, 100).map(t => t.id);
const SPECIAL = {
  fav: { name: 'Favoris', icon: 'heart', ids: favIds, empty: 'Touchez le cœur d’un titre pour le retrouver ici.' },
  recent: { name: 'Ajoutés récemment', icon: 'import', ids: recentIds, empty: 'Les derniers titres importés apparaîtront ici.' },
  top: { name: 'Les plus écoutés', icon: 'star', ids: topIds, empty: 'Les titres que vous écoutez le plus apparaîtront ici.' }
};
const totalDuration = ids => ids.reduce((s, id) => s + ((L.tracks.get(id) || {}).duration || 0), 0);

// ============================================================ Pochettes
const coverCache = new Map();
function coverURL(id, big) {
  if (!id) return Promise.resolve(null);
  const k = id + (big ? ':b' : ':s');
  if (!coverCache.has(k)) {
    coverCache.set(k, db.get('covers', id).then(rec => {
      const b = rec && (big ? rec.big || rec.small : rec.small || rec.big);
      return b ? URL.createObjectURL(b) : null;
    }).catch(() => null));
  }
  return coverCache.get(k);
}
function phStyle(seed) {
  const hh = 16 + (fnvNum(String(seed || '?')) % 30);
  return `radial-gradient(circle at 50% 46%, hsl(${hh + 6} 90% 64%) 0 15%, hsl(${hh} 78% 46%) 44%, hsl(${hh - 10} 66% 22%) 82%, hsl(${hh - 14} 60% 14%) 100%)`;
}
const initialOf = s => { const m = String(s || '').match(/[\p{L}\p{N}]/u); return m ? m[0].toUpperCase() : '♪'; };
function coverEl(id, size, seed, round) {
  const box = h('div', { class: 'cover ' + size + (round ? ' round' : ''), 'aria-hidden': 'true' });
  box.style.setProperty('--ph', phStyle(seed));
  box.textContent = initialOf(seed);
  if (id) {
    coverURL(id, size !== 'sm').then(u => {
      if (!u) return;
      const img = new Image();
      img.alt = '';
      img.decoding = 'async';
      img.loading = 'lazy';
      img.onload = () => box.classList.add('has-img');
      img.src = u;
      box.append(img);
    });
  }
  return box;
}
const artCache = new Map();
function artworkFor(id) {
  if (!id) return Promise.resolve(null);
  if (!artCache.has(id)) {
    artCache.set(id, db.get('covers', id).then(rec => {
      const b = rec && (rec.big || rec.small);
      if (!b) return null;
      return new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(null); fr.readAsDataURL(b); });
    }).catch(() => null));
  }
  return artCache.get(id);
}
async function resizeImage(blob, max) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * s)), hgt = Math.max(1, Math.round(bmp.height * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  c.getContext('2d').drawImage(bmp, 0, 0, w, hgt);
  if (bmp.close) bmp.close();
  return new Promise(r => c.toBlob(b => r(b), 'image/jpeg', 0.86));
}
// Couleur du halo de la lecture en cours, tirée de la pochette
async function burstFor(id) {
  const np = $('#np');
  const reset = () => { np.style.removeProperty('--burst-1'); np.style.removeProperty('--burst-2'); };
  if (!id) return reset();
  const u = await coverURL(id, false);
  if (!u) return reset();
  const img = new Image();
  img.src = u;
  try { await img.decode(); } catch (e) { return reset(); }
  const c = document.createElement('canvas');
  c.width = c.height = 10;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, 10, 10);
  const d = g.getImageData(0, 0, 10, 10).data;
  let r = 0, gg = 0, b = 0, wsum = 0;
  for (let i = 0; i < d.length; i += 4) {
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    const w = 0.15 + (mx - mn) / 255;
    r += d[i] * w; gg += d[i + 1] * w; b += d[i + 2] * w; wsum += w;
  }
  r /= wsum * 255; gg /= wsum * 255; b /= wsum * 255;
  const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), l = (mx + mn) / 2;
  let hue = 30, sat = 0;
  if (mx !== mn) {
    const dd = mx - mn;
    sat = l > 0.5 ? dd / (2 - mx - mn) : dd / (mx + mn);
    hue = mx === r ? (gg - b) / dd + (gg < b ? 6 : 0) : mx === gg ? (b - r) / dd + 2 : (r - gg) / dd + 4;
    hue *= 60;
  }
  const s1 = Math.round(clamp(sat * 100, 35, 85));
  const light = document.documentElement.dataset.theme === 'light' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: light)').matches);
  np.style.setProperty('--burst-1', `hsl(${Math.round(hue)} ${s1}% ${light ? 66 : 52}%)`);
  np.style.setProperty('--burst-2', `hsl(${Math.round(hue - 14)} ${Math.max(30, s1 - 10)}% ${light ? 54 : 30}%)`);
}

// ============================================================ Navigation (couches et bouton retour d’Android)
const layers = [];
let ignorePops = 0, popWaiters = [];
function pushLayer(kind, close) { layers.push({ kind, close }); history.pushState({ med: layers.length }, ''); }
function popLayer() {
  return new Promise(res => {
    if (!layers.length) { res(); return; }
    popWaiters.push(res);
    history.back();
  });
}
window.addEventListener('popstate', () => {
  if (ignorePops > 0) ignorePops--;
  else { const l = layers.pop(); if (l) l.close(); }
  const w = popWaiters; popWaiters = [];
  w.forEach(f => f());
});
async function closeOverlays() { while (layers.length && layers[layers.length - 1].kind !== 'view') await popLayer(); }

const V = {
  tab: 'library',
  stacks: { library: [{ v: 'library' }], playlists: [{ v: 'playlists' }], radios: [{ v: 'radios' }], tv: [{ v: 'tv' }], settings: [{ v: 'settings' }] },
  searching: false, search: '', reorder: null,
  radioSel: store.get('radioSel', 'fav'), radioReorder: null
};
function go(entry) {
  const st = V.stacks[V.tab];
  st[st.length - 1].scroll = $('#view').scrollTop;
  st.push(entry);
  pushLayer('view', () => { st.pop(); render('restore'); });
  render('top');
}
async function switchTab(tab) {
  let n = 0;
  for (let i = layers.length - 1; i >= 0 && layers[i].kind === 'view'; i--) n++;
  if (n) {
    layers.splice(layers.length - n, n);
    await new Promise(res => { popWaiters.push(res); ignorePops++; history.go(-n); });
    for (const k of Object.keys(V.stacks)) V.stacks[k].length = 1;
  }
  if (tab === V.tab && !n) { $('#view').scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' }); return; }
  V.tab = tab;
  V.reorder = null;
  V.radioReorder = null;
  render('top');
}

// ============================================================ Rendu des vues
function render(scroll = 'keep') {
  const st = V.stacks[V.tab], top = st[st.length - 1];
  $$('.tab').forEach(b => { if (b.dataset.tab === V.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const view = $('#view'), keep = view.scrollTop;
  const bar = $('#topbar');
  bar.textContent = '';
  bar.classList.toggle('has-back', st.length > 1);
  if (st.length > 1) bar.append(iconBtn('back', 'Retour', () => popLayer()));
  const title = h('h1');
  bar.append(title);
  const inner = h('div', { class: 'inner' });
  VIEWS[top.v](inner, top, title, bar);
  view.textContent = '';
  view.append(inner);
  if (scroll === 'top') view.scrollTop = 0;
  else if (scroll === 'restore') view.scrollTop = top.scroll || 0;
  else view.scrollTop = keep;
}

function trackList(ids, opts = {}) {
  const ul = h('ul', { class: 'tracks' });
  const sentinel = h('li', { class: 'sentinel', 'aria-hidden': 'true' });
  ul.append(sentinel);
  let i = 0;
  let io = null;
  const step = () => {
    const end = Math.min(ids.length, i + 150);
    const frag = document.createDocumentFragment();
    for (; i < end; i++) { const r = trackRow(ids, i, opts); if (r) frag.append(r); }
    sentinel.before(frag);
    if (i >= ids.length) { if (io) io.disconnect(); sentinel.remove(); }
  };
  step();
  if (i < ids.length) {
    io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) step(); }, { root: opts.root || $('#view'), rootMargin: '900px' });
    io.observe(sentinel);
  }
  return ul;
}
function trackRow(ids, idx, opts) {
  const id = ids[idx], t = L.tracks.get(id);
  if (!t || (opts.only && !opts.only.has(id))) return null;
  const sub = opts.numbered ? (opts.showArtist ? t.artist : '') : (t.artist || 'Artiste inconnu');
  return h('li', { class: 'trow' + (curId() === id && P.source === 'local' ? ' playing' : ''), dataset: { id } },
    h('button', { class: 'trow-main', type: 'button', onclick: () => playIds(ids, idx, opts.context) },
      opts.numbered ? h('span', { class: 'tnum', text: t.track || '·' }) : coverEl(coverOf(t), 'sm', t.album || t.title),
      h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: t.title }), sub ? h('span', { class: 'tsub', text: sub }) : null),
      h('span', { class: 'tdur' }, h('span', { class: 'bars', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), fmtTime(t.duration))),
    iconBtn('more', 'Options pour ' + t.title, () => trackMenu(id, Object.assign({ index: idx }, opts))));
}
function markPlaying() {
  const id = P.source === 'local' ? curId() : null;
  $$('.trow').forEach(r => r.classList.toggle('playing', r.dataset.id === id));
  const rid = P.source === 'radio' && P.radio ? P.radio.id : null;
  $$('.rrow').forEach(r => r.classList.toggle('playing', r.dataset.id === rid));
}
function heroActions(ids, context) {
  return h('div', { class: 'hero-actions' },
    h('button', { class: 'btn primary', type: 'button', onclick: () => playIds(ids, 0, context, 'order'), disabled: !ids.length }, icon('play'), 'Lire'),
    h('button', { class: 'btn', type: 'button', onclick: () => playIds(ids, -1, context), disabled: !ids.length }, icon('shuffle'), 'Aléatoire'));
}
// Bibliothèque : tout lire dans l’ordre, en aléatoire, et choix de la répétition
function modeRow(ids, context) {
  const rp = P.repeat;
  return h('div', { class: 'mode-row' },
    h('button', { class: 'btn primary', type: 'button', disabled: !ids.length, onclick: () => playIds(ids, 0, context, 'order') }, icon('play'), 'Tout lire'),
    h('button', { class: 'btn', type: 'button', disabled: !ids.length, onclick: () => playIds(ids, -1, context) }, icon('shuffle'), 'Aléatoire'),
    h('button', { class: 'btn rep' + (rp !== 'off' ? ' on' : ''), type: 'button', title: rp === 'all' ? 'Répéter tout' : rp === 'one' ? 'Répéter le titre' : 'Sans répétition', 'aria-label': 'Répétition : ' + (rp === 'all' ? 'tout' : rp === 'one' ? 'le titre' : 'aucune') + '. Touchez pour changer.', onclick: () => { cycleRepeat(); render(); } },
      icon(rp === 'one' ? 'repeat1' : 'repeat')));
}
function albumCard(a) {
  return h('button', { class: 'card', type: 'button', onclick: () => go({ v: 'album', key: a.key }) },
    coverEl(a.coverId, 'md', a.name), h('b', { text: a.name }), h('span', { text: a.artist }));
}
function artistRow(r) {
  return h('li', {}, h('button', { class: 'arow', type: 'button', onclick: () => go({ v: 'artist', key: r.key }) },
    coverEl(r.coverId, 'sm', r.name, true),
    h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: r.name }),
      h('span', { class: 'tsub', text: [r.albums.size ? count(r.albums.size, 'album', 'albums') : '', count(r.ids.length, 'titre', 'titres')].filter(Boolean).join(', ') }))));
}

function emptyLibrary() {
  const pick = document.createElementNS(SVGNS, 'svg');
  pick.setAttribute('viewBox', '0 0 100 100');
  pick.setAttribute('class', 'big-pick');
  pick.setAttribute('aria-hidden', 'true');
  pick.innerHTML = '<defs><radialGradient id="bp" cx="50%" cy="42%" r="62%"><stop offset="0" stop-color="#F7C46A"/><stop offset=".45" stop-color="#E08A2C"/><stop offset="1" stop-color="#7A2E12"/></radialGradient></defs>' +
    '<path d="M50 94C38 82 14 54 14 36 14 18 31 7 50 7s36 11 36 29c0 18-24 46-36 58z" fill="url(#bp)"/>' +
    '<path d="M42 31v26l21-13z" fill="#1C130A" opacity=".85"/>';
  return h('div', { class: 'empty' }, pick,
    h('h2', { text: 'Votre bibliothèque est vide' }),
    h('p', { text: 'Importez vos fichiers audio (MP3, FLAC, M4A, OGG…) depuis le téléphone. Ils sont copiés dans l’appli et restent disponibles sans connexion. Les fichiers de paroles .lrc peuvent être importés en même temps.' }),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary', type: 'button', onclick: pickFiles }, icon('import'), 'Importer de la musique'),
      h('button', { class: 'btn', type: 'button', onclick: () => switchTab('radios') }, icon('radio'), 'Écouter une radio')));
}

const VIEWS = {
  library(inner, top, title, bar) {
    title.textContent = 'Bibliothèque';
    if (L.tracks.size) bar.append(iconBtn('search', 'Rechercher', () => { V.searching = !V.searching; if (!V.searching) V.search = ''; render('top'); if (V.searching) $('#q').focus(); }, { 'aria-pressed': String(V.searching) }));
    bar.append(iconBtn('plus', 'Importer de la musique', pickFiles));
    if (!L.tracks.size) { inner.append(emptyLibrary()); return; }
    if (V.searching) {
      const results = h('div');
      const q = h('input', { class: 'field', id: 'q', type: 'search', placeholder: 'Titre, artiste, album, genre', value: V.search, autocomplete: 'off', 'aria-label': 'Rechercher dans la bibliothèque' });
      let timer = null;
      q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { V.search = q.value; renderSearch(results); }, 140); });
      inner.append(h('div', { class: 'searchbar' }, q), results);
      renderSearch(results);
      return;
    }
    const subs = [['tracks', 'Titres'], ['albums', 'Albums'], ['artists', 'Artistes']];
    const head = h('div', { class: 'lib-head' }, h('div', { class: 'chips', role: 'group', 'aria-label': 'Affichage' },
      subs.map(([k, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(S.libSub === k), onclick: () => { S.libSub = k; saveSettings(); render('top'); } }, label))));
    inner.append(head);
    inner.append(modeRow(sortedTrackIds(), 'Bibliothèque'));
    if (S.libSub === 'albums') {
      inner.append(h('p', { class: 'stat', text: count(L.albums.length, 'album', 'albums') }));
      inner.append(h('div', { class: 'grid' }, L.albums.map(albumCard)));
    } else if (S.libSub === 'artists') {
      inner.append(h('p', { class: 'stat', text: count(L.artists.length, 'artiste', 'artistes') }));
      inner.append(h('ul', { class: 'alist' }, L.artists.map(artistRow)));
    } else {
      const sel = h('select', { class: 'sortsel', 'aria-label': 'Trier les titres' },
        [['title', 'Titre'], ['artist', 'Artiste'], ['added', 'Ajout récent'], ['duration', 'Plus courts d’abord'], ['duration-desc', 'Plus longs d’abord']].map(([v, l]) => h('option', { value: v, selected: S.sort === v }, l)));
      sel.addEventListener('change', () => { S.sort = sel.value; saveSettings(); render('top'); });
      const ids = sortedTrackIds();
      inner.append(h('div', { class: 'stat-row' }, h('p', { class: 'stat', text: count(ids.length, 'titre', 'titres') + ', ' + fmtLong(totalDuration(ids)) }), sel));
      inner.append(trackList(ids, { context: 'Bibliothèque' }));
    }
  },

  album(inner, top, title) {
    const a = L.albumByKey.get(top.key);
    if (!a) { title.textContent = 'Album'; inner.append(h('p', { class: 'note', text: 'Cet album n’est plus dans la bibliothèque.' })); return; }
    title.textContent = a.name;
    inner.append(h('div', { class: 'hero' }, coverEl(a.coverId, 'lg', a.name),
      h('div', { class: 'hero-text' }, h('h2', { text: a.name }),
        h('p', {}, h('button', { class: 'linkish', type: 'button', onclick: () => { const r = L.artistByKey.get(norm(a.artist)); if (r) go({ v: 'artist', key: r.key }); else toast('Pas de page pour cet artiste'); } }, a.artist)),
        h('p', { text: [a.year, count(a.ids.length, 'titre', 'titres'), fmtLong(a.duration)].filter(Boolean).join(', ') }))));
    inner.append(heroActions(a.ids, 'Album ' + a.name));
    const discs = new Set(a.ids.map(id => L.tracks.get(id).disc || 1));
    const various = new Set(a.ids.map(id => L.tracks.get(id).artist)).size > 1;
    if (discs.size > 1) {
      for (const dn of [...discs].sort((x, y) => x - y)) {
        inner.append(h('h3', { class: 'disc-h', text: 'Disque ' + dn }));
        const sub = a.ids.filter(id => (L.tracks.get(id).disc || 1) === dn);
        inner.append(trackList(a.ids, { numbered: true, showArtist: various, context: 'Album ' + a.name, only: new Set(sub) }));
      }
    } else inner.append(trackList(a.ids, { numbered: true, showArtist: various, context: 'Album ' + a.name }));
  },

  artist(inner, top, title) {
    const r = L.artistByKey.get(top.key);
    if (!r) { title.textContent = 'Artiste'; inner.append(h('p', { class: 'note', text: 'Cet artiste n’est plus dans la bibliothèque.' })); return; }
    title.textContent = r.name;
    const ids = r.ids.slice().sort((x, y) => { const a = L.tracks.get(x), b = L.tracks.get(y); return collator.compare(a.album || '￿', b.album || '￿') || byAlbumOrder(a, b); });
    inner.append(h('div', { class: 'hero' }, coverEl(r.coverId, 'lg', r.name, true),
      h('div', { class: 'hero-text' }, h('h2', { text: r.name }),
        h('p', { text: [r.albums.size ? count(r.albums.size, 'album', 'albums') : '', count(ids.length, 'titre', 'titres'), fmtLong(totalDuration(ids))].filter(Boolean).join(', ') }))));
    inner.append(heroActions(ids, r.name));
    const albums = [...r.albums].map(k => L.albumByKey.get(k)).filter(Boolean).sort((a, b) => (a.year || 9999) - (b.year || 9999));
    if (albums.length) {
      inner.append(h('h2', { class: 'sec-h', text: 'Albums' }));
      inner.append(h('div', { class: 'hscroll' }, albums.map(albumCard)));
    }
    inner.append(h('h2', { class: 'sec-h', text: 'Titres' }));
    inner.append(trackList(ids, { context: r.name }));
  },

  playlists(inner, top, title, bar) {
    title.textContent = 'Playlists';
    bar.append(iconBtn('plus', 'Nouvelle playlist', () => newPlaylistSheet([])));
    const tile = name => h('div', { class: 'cover sm', 'aria-hidden': 'true', style: 'background:var(--surface-2);color:var(--accent)' }, icon(name));
    const rows = [];
    for (const [id, sp] of Object.entries(SPECIAL)) {
      const n = sp.ids().length;
      rows.push(h('li', {}, h('button', { class: 'arow', type: 'button', onclick: () => go({ v: 'playlist', id }) }, tile(sp.icon),
        h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: sp.name }), h('span', { class: 'tsub', text: count(n, 'titre', 'titres') })))));
    }
    inner.append(h('ul', { class: 'alist' }, rows));
    const mine = [...L.playlists.values()].sort((a, b) => collator.compare(a.name, b.name));
    inner.append(h('h2', { class: 'sec-h', text: 'Mes playlists' }));
    if (!mine.length) {
      inner.append(h('p', { class: 'note', text: 'Aucune playlist pour l’instant. Créez-en une avec le bouton +, ou depuis le menu d’un titre.' }));
      inner.append(h('button', { class: 'btn', type: 'button', onclick: () => newPlaylistSheet([]) }, icon('plus'), 'Nouvelle playlist'));
      return;
    }
    inner.append(h('ul', { class: 'alist' }, mine.map(p => {
      const first = L.tracks.get(p.ids.find(id => L.tracks.has(id)));
      const n = p.ids.filter(id => L.tracks.has(id)).length;
      return h('li', {}, h('button', { class: 'arow', type: 'button', onclick: () => go({ v: 'playlist', id: p.id }) },
        coverEl(coverOf(first), 'sm', p.name),
        h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: p.name }), h('span', { class: 'tsub', text: count(n, 'titre', 'titres') }))));
    })));
  },

  playlist(inner, top, title, bar) {
    const sp = SPECIAL[top.id];
    const p = sp ? null : L.playlists.get(top.id);
    if (!sp && !p) { title.textContent = 'Playlist'; inner.append(h('p', { class: 'note', text: 'Cette playlist a été supprimée.' })); return; }
    const name = sp ? sp.name : p.name;
    title.textContent = name;
    const ids = sp ? sp.ids() : p.ids.filter(id => L.tracks.has(id));
    if (p) bar.append(iconBtn('more', 'Options de la playlist', () => playlistMenu(p)));
    inner.append(h('div', { class: 'hero' },
      sp ? h('div', { class: 'cover lg', 'aria-hidden': 'true', style: 'background:var(--surface-2);color:var(--accent)' }, icon(sp.icon)) : coverEl(coverOf(L.tracks.get(ids[0])), 'lg', name),
      h('div', { class: 'hero-text' }, h('h2', { text: name }), h('p', { text: count(ids.length, 'titre', 'titres') + (ids.length ? ', ' + fmtLong(totalDuration(ids)) : '') }))));
    if (!ids.length) { inner.append(h('p', { class: 'note', text: sp ? sp.empty : 'Ajoutez des titres depuis leur menu (bouton ⋯), avec « Ajouter à une playlist ».' })); return; }
    if (V.reorder === top.id && p) {
      inner.append(h('div', { class: 'hero-actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { V.reorder = null; render(); } }, icon('check'), 'Terminé')));
      inner.append(h('ul', { class: 'tracks' }, p.ids.map((id, i) => {
        const t = L.tracks.get(id);
        if (!t) return null;
        return h('li', { class: 'qrow' },
          h('div', { class: 'trow-main', style: 'cursor:default' }, coverEl(coverOf(t), 'sm', t.album || t.title), h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: t.title }), h('span', { class: 'tsub', text: t.artist || '' }))),
          iconBtn('up-arrow', 'Monter ' + t.title, () => movePl(p, i, -1), { disabled: i === 0 }),
          iconBtn('down-arrow', 'Descendre ' + t.title, () => movePl(p, i, 1), { disabled: i === p.ids.length - 1 }),
          iconBtn('close', 'Retirer ' + t.title, () => removeFromPlaylist(p.id, i)));
      })));
      return;
    }
    inner.append(heroActions(ids, name));
    inner.append(trackList(ids, { context: name, playlistId: p ? p.id : null }));
  },

  radios(inner, top, title, bar) { renderRadios(inner, title, bar); },
  tv(inner, top, title, bar) { renderTv(inner, title, bar); },
  settings(inner, top, title) { renderSettings(inner, title); }
};

function renderSearch(box) {
  box.textContent = '';
  const words = norm(V.search).split(' ').filter(Boolean);
  if (!words.length) { box.append(h('p', { class: 'note', text: 'Tapez un titre, un artiste, un album ou un genre.' })); return; }
  const match = s => words.every(w => s.includes(w));
  const tracks = [...L.tracks.values()].filter(t => match(t._s)).sort((a, b) => collator.compare(a.title, b.title)).slice(0, 200);
  const albums = L.albums.filter(a => match(norm(a.name + ' ' + a.artist))).slice(0, 24);
  const artists = L.artists.filter(r => match(norm(r.name))).slice(0, 24);
  if (!tracks.length && !albums.length && !artists.length) { box.append(h('p', { class: 'note', text: 'Aucun résultat pour « ' + V.search.trim() + ' ».' })); return; }
  if (artists.length) { box.append(h('h2', { class: 'sec-h', text: 'Artistes' }), h('ul', { class: 'alist' }, artists.map(artistRow))); }
  if (albums.length) { box.append(h('h2', { class: 'sec-h', text: 'Albums' }), h('div', { class: 'hscroll' }, albums.map(albumCard))); }
  if (tracks.length) { const ids = tracks.map(t => t.id); box.append(h('h2', { class: 'sec-h', text: 'Titres' }), trackList(ids, { context: 'Recherche' })); }
}

// ============================================================ Feuilles (fenêtres du bas)
const sheet = { open: false, kind: null, onClose: null };
function openSheet(title, build, opts = {}) {
  const el = $('#sheet');
  if (sheet.open) { if (sheet.onClose) sheet.onClose(); }
  else { el.showModal(); sheet.open = true; pushLayer('sheet', closeSheetNow); }
  sheet.kind = opts.kind || null;
  sheet.onClose = opts.onClose || null;
  $('#sheetTitle').textContent = title;
  const body = $('#sheetBody');
  body.textContent = '';
  build(body);
  body.scrollTop = 0;
}
function closeSheetNow() {
  if (!sheet.open) return;
  sheet.open = false;
  if (sheet.onClose) sheet.onClose();
  sheet.onClose = null;
  sheet.kind = null;
  $('#sheet').close();
}
const closeSheet = () => (sheet.open ? popLayer() : Promise.resolve());

function menu(items) {
  return h('ul', { class: 'menu' }, items.filter(Boolean).map(it => {
    const b = h('button', { type: 'button', class: it.danger ? 'danger' : null }, icon(it.icon), h('span', { text: it.label }));
    let armed = false, timer = null;
    b.addEventListener('click', () => {
      if (it.confirm && !armed) {
        armed = true;
        b.querySelector('span').textContent = it.confirm;
        timer = setTimeout(() => { armed = false; b.querySelector('span').textContent = it.label; }, 3500);
        return;
      }
      clearTimeout(timer);
      it.run();
    });
    return h('li', {}, b);
  }));
}
function confirmButton(label, confirmLabel, run, cls = 'btn danger') {
  const b = h('button', { class: cls, type: 'button', text: label });
  let armed = false, timer = null;
  b.addEventListener('click', () => {
    if (!armed) { armed = true; b.textContent = confirmLabel; b.classList.add('confirm'); timer = setTimeout(() => { armed = false; b.textContent = label; b.classList.remove('confirm'); }, 3500); return; }
    clearTimeout(timer);
    run();
  });
  return b;
}
function switchRow(label, hint, checked, onchange) {
  const inp = h('input', { type: 'checkbox', role: 'switch', checked: !!checked });
  inp.addEventListener('change', () => onchange(inp.checked));
  return h('label', { class: 'switch' }, h('span', { class: 'sw-text' }, h('b', { text: label }), hint ? h('small', { text: hint }) : null), inp, h('span', { class: 'sw', 'aria-hidden': 'true' }));
}
function chipGroup(options, current, onpick, label, wrapLines) {
  const wrap = h('div', { class: 'chips' + (wrapLines ? ' wrap' : ''), role: 'group', 'aria-label': label || null });
  for (const [value, text] of options) {
    const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(value === current), text });
    b.addEventListener('click', () => { $$('.chip', wrap).forEach(c => c.setAttribute('aria-pressed', String(c === b))); onpick(value); });
    wrap.append(b);
  }
  return wrap;
}

function trackMenu(id, opts = {}) {
  const t = L.tracks.get(id);
  if (!t) return;
  openSheet(t.title, body => {
    body.append(h('p', { class: 'sheet-sub', text: [t.artist || 'Artiste inconnu', t.album].filter(Boolean).join(', ') }));
    body.append(menu([
      { icon: 'playnext', label: 'Lire ensuite', run: () => { queueNext([id]); toast('Sera lu juste après'); closeSheet(); } },
      { icon: 'addqueue', label: 'Ajouter à la file d’attente', run: () => { queueAdd([id]); toast('Ajouté à la file d’attente'); closeSheet(); } },
      { icon: 'playlist', label: 'Ajouter à une playlist', run: () => playlistPicker([id]) },
      { icon: t.fav ? 'heart-fill' : 'heart', label: t.fav ? 'Retirer des favoris' : 'Ajouter aux favoris', run: () => { toggleFav(id); closeSheet(); } },
      t.album && { icon: 'album', label: 'Voir l’album', run: async () => { await closeOverlays(); openAlbumOf(t); } },
      { icon: 'artist', label: 'Voir l’artiste', run: async () => { await closeOverlays(); openArtistOf(t); } },
      { icon: 'edit', label: 'Modifier les infos', run: () => editTags(id) },
      { icon: 'lyrics', label: 'Importer des paroles (.lrc)', run: () => { closeSheet(); pickLrcFor(id); } },
      opts.playlistId && { icon: 'close', label: 'Retirer de cette playlist', run: () => { const p = L.playlists.get(opts.playlistId); const i = p ? p.ids.indexOf(id) : -1; if (i >= 0) removeFromPlaylist(p.id, i); closeSheet(); } },
      { icon: 'trash', label: 'Supprimer de la bibliothèque', confirm: 'Confirmer la suppression', danger: true, run: async () => { await closeSheet(); deleteTrack(id); } }
    ]));
  });
}
async function openAlbumOf(t) {
  const k = albumKeyOf(t);
  if (!k || !L.albumByKey.has(k)) return;
  await switchTab('library');
  go({ v: 'album', key: k });
}
async function openArtistOf(t) {
  const k = artistKeyOf(t);
  if (!L.artistByKey.has(k)) return;
  await switchTab('library');
  go({ v: 'artist', key: k });
}

function playlistPicker(ids) {
  openSheet('Ajouter à une playlist', body => {
    const name = h('input', { class: 'field', type: 'text', placeholder: 'Nouvelle playlist', 'aria-label': 'Nom de la nouvelle playlist', maxlength: '80' });
    const create = async () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      await createPlaylist(n, ids);
      toast('Playlist « ' + n + ' » créée');
      closeSheet();
    };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') create(); });
    body.append(h('div', { class: 'inline-form', style: 'margin:0 0 10px' }, name, h('button', { class: 'btn primary', type: 'button', onclick: create, text: 'Créer' })));
    const mine = [...L.playlists.values()].sort((a, b) => collator.compare(a.name, b.name));
    if (mine.length) {
      body.append(menu(mine.map(p => ({ icon: 'playlist', label: p.name, run: async () => {
        const added = await addToPlaylist(p.id, ids);
        toast(added ? 'Ajouté à « ' + p.name + ' »' : 'Déjà dans « ' + p.name + ' »');
        closeSheet();
      } }))));
    }
  });
}
function newPlaylistSheet(ids) {
  openSheet('Nouvelle playlist', body => {
    const name = h('input', { class: 'field', type: 'text', placeholder: 'Nom de la playlist', 'aria-label': 'Nom de la playlist', maxlength: '80' });
    const create = async () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      const p = await createPlaylist(n, ids);
      await closeSheet();
      if (V.tab === 'playlists') go({ v: 'playlist', id: p.id }); else toast('Playlist « ' + n + ' » créée');
    };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') create(); });
    body.append(name, h('div', { class: 'btn-row', style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: create, text: 'Créer la playlist' })));
    setTimeout(() => name.focus(), 60);
  });
}
function playlistMenu(p) {
  openSheet(p.name, body => {
    body.append(menu([
      { icon: 'addqueue', label: 'Ajouter à la file d’attente', run: () => { queueAdd(p.ids.filter(id => L.tracks.has(id))); toast('Playlist ajoutée à la file d’attente'); closeSheet(); } },
      { icon: 'edit', label: 'Renommer', run: () => renamePlaylistSheet(p) },
      { icon: 'sort', label: 'Changer l’ordre des titres', run: async () => { V.reorder = p.id; await closeSheet(); render(); } },
      { icon: 'trash', label: 'Supprimer la playlist', confirm: 'Confirmer la suppression', danger: true, run: async () => {
        await db.del('playlists', p.id);
        L.playlists.delete(p.id);
        await closeSheet();
        if (layers.length && layers[layers.length - 1].kind === 'view') await popLayer(); else render();
        toast('Playlist supprimée');
      } }
    ]));
  });
}
function renamePlaylistSheet(p) {
  openSheet('Renommer la playlist', body => {
    const name = h('input', { class: 'field', type: 'text', value: p.name, 'aria-label': 'Nom de la playlist', maxlength: '80' });
    const save = async () => { const n = name.value.trim(); if (!n) return; p.name = n; p.updatedAt = Date.now(); await db.put('playlists', p); await closeSheet(); render(); };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    body.append(name, h('div', { class: 'btn-row', style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: save, text: 'Renommer' })));
  });
}
async function createPlaylist(name, ids) {
  const p = { id: uid('p'), name, ids: [...new Set(ids)], createdAt: Date.now(), updatedAt: Date.now() };
  L.playlists.set(p.id, p);
  await db.put('playlists', p);
  if (V.tab === 'playlists' && !sheet.open) render();
  return p;
}
async function addToPlaylist(pid, ids) {
  const p = L.playlists.get(pid);
  if (!p) return 0;
  const add = ids.filter(id => !p.ids.includes(id));
  if (!add.length) return 0;
  p.ids.push(...add);
  p.updatedAt = Date.now();
  await db.put('playlists', p);
  return add.length;
}
async function removeFromPlaylist(pid, index) {
  const p = L.playlists.get(pid);
  if (!p) return;
  p.ids.splice(index, 1);
  p.updatedAt = Date.now();
  await db.put('playlists', p);
  render();
}
async function movePl(p, i, dir) {
  const j = i + dir;
  if (j < 0 || j >= p.ids.length) return;
  [p.ids[i], p.ids[j]] = [p.ids[j], p.ids[i]];
  await db.put('playlists', p);
  render();
}
function toggleFav(id) {
  const t = L.tracks.get(id);
  if (!t) return;
  t.fav = !t.fav;
  t.favAt = Date.now();
  saveTrack(t);
  toast(t.fav ? 'Ajouté aux favoris' : 'Retiré des favoris');
  updateNP();
  const top = V.stacks[V.tab][V.stacks[V.tab].length - 1];
  if (top.v === 'playlist' || top.v === 'playlists') render();
}

function editTags(id) {
  const t = L.tracks.get(id);
  openSheet('Modifier les infos', body => {
    const f = {};
    const field = (key, label, type = 'text') => {
      const inp = h('input', { class: 'field', type, id: 'ed-' + key, value: t[key] == null ? '' : String(t[key]), inputmode: type === 'number' ? 'numeric' : null, autocomplete: 'off' });
      f[key] = inp;
      return [h('label', { class: 'lbl', for: 'ed-' + key, text: label }), inp];
    };
    body.append(h('div', {}, field('title', 'Titre'), field('artist', 'Artiste'), field('album', 'Album'), field('albumArtist', 'Artiste de l’album'),
      field('track', 'Numéro de piste', 'number'), field('year', 'Année', 'number'), field('genre', 'Genre')));
    body.append(h('p', { class: 'note', text: 'Seules les infos de l’appli changent : le fichier audio n’est pas modifié.' }));
    body.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', type: 'button', text: 'Enregistrer', onclick: async () => {
      const txt = k => f[k].value.trim() || null;
      const num = k => { const n = parseInt(f[k].value, 10); return Number.isFinite(n) && n > 0 ? n : null; };
      t.title = txt('title') || t.title;
      t.artist = txt('artist'); t.album = txt('album'); t.albumArtist = txt('albumArtist');
      t.track = num('track'); t.year = num('year'); t.genre = txt('genre');
      await db.put('tracks', cleanTrack(t));
      rebuildIndex();
      await closeSheet();
      render();
      updateAll();
      toast('Infos enregistrées');
    } })));
  });
}

async function deleteTrack(id) {
  const t = L.tracks.get(id);
  if (!t) return;
  const wasCurrent = P.source === 'local' && curId() === id;
  if (wasCurrent) { pause(); engine.unload(engine.cur); }
  if (engine.other.trackId === id) engine.unload(1 - engine.cur);
  const qi = P.queue.indexOf(id);
  P.queue = P.queue.filter(x => x !== id);
  P.base = P.base.filter(x => x !== id);
  if (qi >= 0 && qi < P.index) P.index--;
  if (P.index >= P.queue.length) P.index = P.queue.length - 1;
  await db.tx(['tracks', 'files', 'lyrics', 'peaks'], 'readwrite', x => { for (const s of ['tracks', 'files', 'lyrics', 'peaks']) x.objectStore(s).delete(id); }).catch(() => {});
  L.tracks.delete(id);
  for (const p of L.playlists.values()) {
    if (p.ids.includes(id)) { p.ids = p.ids.filter(x => x !== id); db.put('playlists', p).catch(() => {}); }
  }
  if (t.coverId && ![...L.tracks.values()].some(x => x.coverId === t.coverId)) { db.del('covers', t.coverId).catch(() => {}); coverCache.delete(t.coverId + ':b'); coverCache.delete(t.coverId + ':s'); }
  rebuildIndex();
  render();
  if (wasCurrent && P.index >= 0) { const ok = await loadInto(engine.cur, curId(), 0); if (ok) applyTrack(curTrack()); }
  if (P.index < 0 && P.source === 'local') closeNPIfEmpty();
  updateAll();
  saveState();
  toast('« ' + t.title + ' » supprimé');
}

// ============================================================ Import
const AUDIO_EXT = /\.(mp3|m4a|m4b|mp4|aac|flac|ogg|oga|opus|wav|wave|weba|webm|aif|aiff|wma|caf)$/i;
const isAudio = f => (f.type || '').startsWith('audio/') || AUDIO_EXT.test(f.name);
const IMP = { running: false };
function pickFiles() {
  if (!isAndroid && 'webkitdirectory' in $('#dirIn')) {
    openSheet('Importer de la musique', body => {
      body.append(menu([
        { icon: 'note', label: 'Choisir des fichiers', run: () => { closeSheet(); $('#fileIn').click(); } },
        { icon: 'library', label: 'Choisir un dossier entier', run: () => { closeSheet(); $('#dirIn').click(); } }
      ]));
    });
  } else $('#fileIn').click();
}
function probeDuration(blob) {
  return new Promise(res => {
    const a = document.createElement('audio');
    a.preload = 'metadata';
    const url = URL.createObjectURL(blob);
    let done = false;
    const fin = v => { if (done) return; done = true; clearTimeout(to); URL.revokeObjectURL(url); a.removeAttribute('src'); a.load(); res(v); };
    a.onloadedmetadata = () => fin(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => fin(null);
    const to = setTimeout(() => fin(a.readyState >= 1 ? (Number.isFinite(a.duration) ? a.duration : 0) : null), 12000);
    a.src = url;
  });
}
async function saveCover(info) {
  const pic = info.picture;
  if (!pic) return null;
  const key = info.album ? 'c' + fnv(norm(info.albumArtist || info.artist || '') + '|' + norm(info.album)) : 'c' + fnvBytes(pic.data);
  if (L.coverIds.has(key)) return key;
  const src = new Blob([pic.data], { type: pic.mime });
  let big = src, small = src;
  try { big = (await resizeImage(src, 600)) || src; small = (await resizeImage(src, 160)) || src; } catch (e) { /* image non décodable : on garde l’originale */ }
  await db.put('covers', { big, small }, key);
  L.coverIds.add(key);
  return key;
}
async function importFiles(list) {
  const files = [...list];
  if (!files.length) return;
  const audio = files.filter(isAudio), lrcs = files.filter(f => /\.lrc$/i.test(f.name));
  if (!audio.length && !lrcs.length) { toast('Aucun fichier audio dans la sélection'); return; }
  if (IMP.running) { toast('Un import est déjà en cours'); return; }
  IMP.running = true;
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const ui = {};
  openSheet('Import de la musique', body => {
    body.append(ui.label = h('p', { class: 'sheet-sub', text: 'Préparation…' }),
      h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Progression de l’import' }, ui.bar = h('i')),
      ui.file = h('div', { class: 'import-file' }),
      h('p', { class: 'note', text: 'Vous pouvez fermer cette fenêtre : l’import continue.' }));
  }, { kind: 'import' });
  const existing = new Set([...L.tracks.values()].map(t => t.fileName + '|' + t.size));
  const rep = { added: 0, dup: 0, failed: [], lrc: 0, lrcLost: 0, quota: false };
  const batch = [];
  for (let i = 0; i < audio.length; i++) {
    const f = audio[i];
    if (sheet.kind === 'import') {
      ui.label.textContent = 'Fichier ' + nf.format(i + 1) + ' sur ' + nf.format(audio.length);
      ui.bar.style.width = Math.round((i / audio.length) * 100) + '%';
      ui.file.textContent = f.name;
    }
    if (existing.has(f.name + '|' + f.size)) { rep.dup++; continue; }
    try {
      const info = await readTags(f);
      const dur = await probeDuration(f);
      if (dur == null) { rep.failed.push(f.name); continue; }
      const id = uid('t');
      const coverId = await saveCover(info).catch(() => null);
      const t = {
        id, title: info.title, artist: info.artist, album: info.album, albumArtist: info.albumArtist,
        track: info.track, disc: info.disc, year: info.year, genre: info.genre,
        duration: dur || info.duration || 0, size: f.size, mime: f.type || '', fileName: f.name,
        addedAt: Date.now() + i, coverId,
        rg: info.rgTrack != null ? { track: info.rgTrack, album: info.rgAlbum, peak: info.rgPeak } : null,
        plays: 0, fav: false, hasLyrics: !!info.lyrics
      };
      await db.tx(['tracks', 'files', 'lyrics'], 'readwrite', x => {
        x.objectStore('files').put(f, id);
        x.objectStore('tracks').put(t);
        if (info.lyrics) x.objectStore('lyrics').put({ text: info.lyrics, source: 'intégrées au fichier' }, id);
      });
      L.tracks.set(id, t);
      existing.add(f.name + '|' + f.size);
      batch.push(t);
      rep.added++;
    } catch (e) {
      if (e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''))) { rep.quota = true; break; }
      rep.failed.push(f.name);
    }
  }
  for (const f of lrcs) {
    try {
      const text = await f.text();
      const base = norm(f.name.replace(/\.lrc$/i, ''));
      const all = [...L.tracks.values()];
      let t = batch.find(x => norm(x.fileName.replace(/\.[^.]+$/, '')) === base) || all.find(x => norm(x.fileName.replace(/\.[^.]+$/, '')) === base);
      if (!t) {
        const meta = parseLrc(text).meta, ti = norm(meta.ti), ar = norm(meta.ar);
        if (ti) t = all.find(x => norm(x.title) === ti && (!ar || norm(x.artist) === ar));
        if (!t) {
          const parts = base.split(' - ');
          if (parts.length >= 2) t = all.find(x => norm(x.artist) === parts[0] && norm(x.title) === parts.slice(1).join(' - '));
          else t = all.find(x => norm(x.title) === base);
        }
      }
      if (t) {
        await db.put('lyrics', { text, source: 'fichier .lrc' }, t.id);
        t.hasLyrics = true;
        saveTrack(t);
        rep.lrc++;
      } else rep.lrcLost++;
    } catch (e) { rep.lrcLost++; }
  }
  IMP.running = false;
  rebuildIndex();
  render();
  updateAll();
  const lines = [];
  if (rep.added) lines.push(count(rep.added, 'titre ajouté', 'titres ajoutés'));
  if (rep.dup) lines.push(count(rep.dup, 'titre déjà présent, ignoré', 'titres déjà présents, ignorés'));
  if (rep.lrc) lines.push(count(rep.lrc, 'fichier de paroles associé', 'fichiers de paroles associés'));
  if (rep.lrcLost) lines.push(count(rep.lrcLost, 'fichier de paroles sans titre correspondant', 'fichiers de paroles sans titre correspondant'));
  if (rep.failed.length) lines.push(count(rep.failed.length, 'fichier que le téléphone ne sait pas lire', 'fichiers que le téléphone ne sait pas lire') + ' : ' + rep.failed.slice(0, 5).join(', ') + (rep.failed.length > 5 ? '…' : ''));
  if (rep.quota) lines.push('La mémoire de l’appli est pleine : l’import s’est arrêté. Libérez de la place sur le téléphone puis recommencez.');
  if (!lines.length) lines.push('Rien de nouveau à importer.');
  if (sheet.kind === 'import') {
    $('#sheetTitle').textContent = 'Import terminé';
    const body = $('#sheetBody');
    body.textContent = '';
    body.append(h('ul', { class: 'report' }, lines.map(l => h('li', { text: l }))),
      h('div', { class: 'btn-row', style: 'margin-top:16px' }, h('button', { class: 'btn primary', type: 'button', text: 'Fermer', onclick: closeSheet })));
  } else toast(lines[0], 4500);
}
function pickLrcFor(id) {
  const inp = $('#lrcIn');
  inp.value = '';
  inp.onchange = async () => {
    const f = inp.files[0];
    if (!f) return;
    const text = await f.text();
    if (!text.trim()) { toast('Ce fichier est vide'); return; }
    await db.put('lyrics', { text, source: 'fichier .lrc' }, id);
    const t = L.tracks.get(id);
    if (t) { t.hasLyrics = true; saveTrack(t); }
    if (curId() === id) await loadLyrics(id);
    toast(hasStamps(text) ? 'Paroles synchronisées importées' : 'Paroles importées (non synchronisées)');
  };
  inp.click();
}

// ============================================================ Lecteur
const engine = new Engine();
const P = {
  source: 'local', queue: [], base: [], index: -1, context: '', shuffle: false, repeat: 'off',
  playing: false, radio: null, radioMode: 'cors', radioRetries: 0, radioState: '',
  radioPr: Object.assign({ semis: 0, cents: 0, channels: 'stereo' }, store.get('radioPractice', {})),
  radioCtx: { type: 'fav' }, radioSnap: [],
  transitioning: false, prevTime: 0, counted: null, failures: 0,
  loopRt: { count: 0, waiting: false, timer: null }
};
const curId = () => (P.index >= 0 ? P.queue[P.index] : null);
const curTrack = () => L.tracks.get(curId());
const PR_DEF = { tempo: 1, semis: 0, cents: 0, channels: 'stereo', a: null, b: null, loop: false, pause: 0, prog: false, step: 5, sections: [] };
function practiceOf(t) {
  const p = t.practice || (t.practice = {});
  for (const k of Object.keys(PR_DEF)) if (p[k] === undefined) p[k] = structuredClone(PR_DEF[k]);
  return p;
}
const prOf = t => (t && t.practice ? Object.assign({}, PR_DEF, t.practice) : PR_DEF);
const loopOn = pr => pr.loop && pr.a != null && pr.b != null && pr.b > pr.a + 0.05;
const practiceActive = pr => Math.abs(pr.tempo - 1) > 1e-3 || pr.semis || pr.cents || pr.channels !== 'stereo' || loopOn(pr);

function gainDbFor(t) {
  if (!S.normalize || !t) return 0;
  let g = 0;
  if (t.rg && Number.isFinite(t.rg.track)) g = t.rg.track + 4;
  else if (Number.isFinite(t.loud)) g = -14 - t.loud;
  return clamp(g, -15, 8);
}

async function loadInto(i, id, at = 0) {
  const d = engine.decks[i];
  const token = ++d.token;
  const blob = await db.get('files', id).catch(() => null);
  if (token !== d.token || !blob) return false;
  if (d.url) URL.revokeObjectURL(d.url);
  d.url = URL.createObjectURL(blob);
  d.trackId = id;
  const el = d.el;
  const ok = await new Promise(res => {
    let to = null;
    const done = v => { el.removeEventListener('loadedmetadata', onMeta); el.removeEventListener('error', onErr); clearTimeout(to); res(v); };
    const onMeta = () => done(true), onErr = () => done(false);
    to = setTimeout(() => done(el.readyState >= 1), 12000);
    el.addEventListener('loadedmetadata', onMeta);
    el.addEventListener('error', onErr);
    engine.load(i, d.url);
  });
  if (token !== d.token) return false;
  if (!ok) { d.trackId = null; return false; }
  if (at > 0) { try { el.currentTime = Math.min(at, Math.max(0, (el.duration || at) - 1)); } catch (e) { /* position ignorée */ } }
  return true;
}

// Un titre devient le titre en cours
function applyTrack(t) {
  if (!t) return;
  const pr = prOf(t);
  engine.setTempo(pr.tempo);
  engine.setPitch(pr.semis, pr.cents);
  engine.setChannelMode(pr.channels);
  P.loopRt.count = 0;
  P.loopRt.waiting = false;
  clearTimeout(P.loopRt.timer);
  P.counted = null;
  P.prevTime = 0;
  P.failures = 0;
  resetMeter();
  LY.id = null;
  updateAll();
  if (np.open) { loadWave(t.id); if (np.showLyrics) loadLyrics(t.id); }
  else if (S.autoLyrics) prefetchLyrics(t.id);
  if (sheet.kind === 'guitar') buildGuitar($('#sheetBody'));
  preloadNext();
  saveState();
}

async function play() {
  tvPauseForAudio();
  if (P.source === 'radio') { if (P.radio) playRadio(P.radio); return; }
  const ready = engine.resume();
  if (!P.queue.length) {
    const ids = sortedTrackIds();
    if (!ids.length) { toast('Importez d’abord de la musique, ou écoutez une radio'); return; }
    setQueue(ids, 0, 'Bibliothèque');
  }
  await ready;
  const id = curId(), d = engine.active;
  if (d.trackId !== id) {
    const ok = await loadInto(engine.cur, id, 0);
    if (!ok) { trackFailed(id); return; }
    applyTrack(curTrack());
  }
  engine.setDeckGain(engine.cur, dbToGain(gainDbFor(curTrack())), 0.02);
  if (P.loopRt.waiting) return;
  try { await d.el.play(); }
  catch (e) {
    if (e && e.name === 'NotAllowedError') toast('Touchez Lecture pour démarrer');
    else if (e && e.name !== 'AbortError') trackFailed(id);
    return;
  }
  setPlaying(true);
}
function pause() {
  clearTimeout(P.loopRt.timer);
  P.loopRt.waiting = false;
  if (P.source === 'radio') { engine.radioEl.pause(); engine.radioPlain.pause(); setPlaying(false); return; }
  if (P.transitioning) finishTransition();
  engine.active.el.pause();
  flushMeter();
  setPlaying(false);
}
const toggle = () => (P.playing ? pause() : play());

let tickTimer = null, idleTimer = null, lastUi = 0;
function setPlaying(v) {
  P.playing = v;
  document.body.classList.toggle('is-playing', v);
  clearInterval(tickTimer);
  clearTimeout(idleTimer);
  if (v) tickTimer = setInterval(tick, 40);
  else idleTimer = setTimeout(() => { if (!P.playing) engine.suspend(); }, 60000);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = v ? 'playing' : 'paused';
  updateControls();
  updatePositionState();
  updateProgress(true);
  saveState();
}

function setQueue(ids, idx, context) {
  if (P.source === 'radio') stopRadio();
  P.source = 'local';
  P.base = ids.slice();
  P.context = context || '';
  if (idx < 0) { P.shuffle = true; idx = Math.floor(Math.random() * ids.length); }
  if (P.shuffle) {
    const first = ids[idx];
    P.queue = [first, ...shuffleArr(ids.filter((_, i) => i !== idx))];
    P.index = 0;
  } else { P.queue = ids.slice(); P.index = idx; }
}
async function playIds(ids, idx, context, mode) {
  if (!ids.length) return;
  if (mode === 'order') P.shuffle = false;     // « Lire » : toujours dans l’ordre
  engine.resume();
  setQueue(ids, idx, context);
  await jump(P.index, true);
}
async function jump(idx, autoplay = P.playing) {
  if (idx < 0 || idx >= P.queue.length) return;
  if (P.transitioning) finishTransition();
  flushMeter();
  clearTimeout(P.loopRt.timer);
  P.loopRt.waiting = false;
  const id = P.queue[idx];
  engine.active.el.pause();
  P.index = idx;
  const o = engine.other;
  if (o.trackId === id && o.el.readyState >= 1) {
    engine.setDeckGain(engine.cur, 0, 0.005);
    engine.cur = 1 - engine.cur;
    try { engine.active.el.currentTime = 0; } catch (e) { /* début */ }
  } else {
    const ok = await loadInto(engine.cur, id, 0);
    if (P.queue[P.index] !== id) return;
    if (!ok) { trackFailed(id); return; }
  }
  applyTrack(curTrack());
  if (autoplay) await play();
  else { engine.setDeckGain(engine.cur, dbToGain(gainDbFor(curTrack())), 0.02); setPlaying(false); }
}
async function next() {
  if (P.source === 'radio') return radioStep(1);
  if (!P.queue.length) return;
  const ni = P.index + 1 < P.queue.length ? P.index + 1 : 0;
  await jump(ni, P.playing && (ni !== 0 || P.repeat === 'all'));
}
function prev() {
  if (P.source === 'radio') return radioStep(-1);
  if (!P.queue.length) return;
  if (engine.active.el.currentTime > 3 || (P.index === 0 && P.repeat !== 'all')) { seek(0); return; }
  jump(P.index > 0 ? P.index - 1 : P.queue.length - 1);
}
function seek(t) {
  if (P.source !== 'local' || !curTrack()) return;
  if (P.transitioning) finishTransition();
  const el = engine.active.el;
  const dur = Number.isFinite(el.duration) ? el.duration : (curTrack().duration || 0);
  try { el.currentTime = clamp(t, 0, Math.max(0, dur - 0.05)); } catch (e) { return; }
  P.prevTime = el.currentTime;
  updateProgress(true);
  updatePositionState();
  syncLyrics(true);
}
function trackFailed(id) {
  const t = L.tracks.get(id);
  toast('Lecture impossible : ' + (t ? t.title : 'titre introuvable'));
  P.failures++;
  setPlaying(false);
  if (P.failures < 3 && P.index + 1 < P.queue.length) setTimeout(() => jump(P.index + 1, true), 900);
}
function nextIndexAuto() {
  if (P.repeat === 'one') return P.index;
  if (P.index + 1 < P.queue.length) return P.index + 1;
  return P.repeat === 'all' && P.queue.length ? 0 : -1;
}
function preloadNext() {
  if (P.source !== 'local' || P.transitioning || P.repeat === 'one') return;
  if (S.transition === 'normal') return;
  const ni = nextIndexAuto();
  if (ni < 0) return;
  const nid = P.queue[ni];
  if (engine.other.trackId === nid) return;
  loadInto(1 - engine.cur, nid, 0);
}

let transTimer = null;
async function autoAdvance(xf) {
  if (P.transitioning) return;
  const ni = nextIndexAuto();
  if (ni < 0) { endOfQueue(); return; }
  const from = engine.cur, to = 1 - from, nid = P.queue[ni];
  P.transitioning = true;
  const td = engine.decks[to];
  if (td.trackId !== nid || td.el.readyState < 1) {
    const ok = await loadInto(to, nid, 0);
    if (!ok) { P.transitioning = false; P.index = ni; trackFailed(nid); return; }
  }
  if (!P.playing) { P.transitioning = false; return; }
  const t = L.tracks.get(nid), target = dbToGain(gainDbFor(t));
  try { td.el.currentTime = 0; } catch (e) { /* début */ }
  engine.setDeckGain(to, xf > 0 ? 0 : target, 0.005);
  try { await td.el.play(); } catch (e) { P.transitioning = false; return; }
  if (xf > 0) engine.crossfade(from, to, target, xf); else engine.setDeckGain(from, 0, 0.03);
  flushMeter();
  engine.cur = to;
  P.index = ni;
  applyTrack(t);
  clearTimeout(transTimer);
  transTimer = setTimeout(finishTransition, (xf > 0 ? xf : 0.1) * 1000 + 80);
}
function finishTransition() {
  clearTimeout(transTimer);
  if (!P.transitioning) return;
  const old = engine.other;
  old.el.pause();
  engine.setDeckGain(old.i, 0, 0.005);
  engine.unload(old.i);
  P.transitioning = false;
  preloadNext();
}
function endOfQueue() {
  flushMeter();
  setPlaying(false);
  if (P.queue.length) jump(0, false);
}

function tick() {
  if (!P.playing) return;
  if (P.source === 'local') {
    const el = engine.active.el, t = el.currentTime;
    const tr = curTrack();
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (tr ? tr.duration : 0);
    const pr = prOf(tr);
    const looping = loopOn(pr);
    if (looping && !P.loopRt.waiting && P.prevTime < pr.b && t >= pr.b) loopRestart(false);
    else if (!P.transitioning && dur > 0 && P.repeat !== 'one' && !sleep.eot && !(looping && pr.b >= dur - 0.3) && !el.paused) {
      const remain = (dur - t) / (el.playbackRate || 1);
      const xf = xfadeSec() ? Math.min(xfadeSec(), dur / 3) : 0;
      const lead = xf > 0 ? xf : (S.transition === 'gapless' ? 0.06 : -1);
      if (lead >= 0 && remain > 0 && remain <= lead && nextIndexAuto() >= 0) autoAdvance(xf);
    }
    P.prevTime = el.currentTime;
    measure();
    if (tr && P.counted !== tr.id && (t > 30 || (dur && t > dur * 0.5))) {
      P.counted = tr.id;
      tr.plays = (tr.plays || 0) + 1;
      tr.lastPlayed = Date.now();
      saveTrack(tr);
    }
  }
  const now = performance.now();
  if (now - lastUi > (np.open ? 90 : 500)) { lastUi = now; updateProgress(); }
  if (now - lastSave > 10000) { lastSave = now; saveState(); }
}
let lastSave = 0;
function loopRestart(fromEnded) {
  const tr = curTrack();
  if (!tr) return;
  const pr = practiceOf(tr), el = engine.active.el;
  P.loopRt.count++;
  if (pr.prog && pr.tempo < 1 - 1e-6) {
    pr.tempo = Math.min(1, Math.round((pr.tempo + pr.step / 100) * 100) / 100);
    engine.setTempo(pr.tempo);
    saveTrack(tr);
    toast('Tempo ' + Math.round(pr.tempo * 100) + ' %', 1500);
    if (sheet.kind === 'guitar') buildGuitar($('#sheetBody'));
    updateBadges();
  }
  try { el.currentTime = pr.a; } catch (e) { /* position */ }
  P.prevTime = pr.a;
  if (pr.pause > 0) {
    P.loopRt.waiting = true;
    el.pause();
    clearTimeout(P.loopRt.timer);
    P.loopRt.timer = setTimeout(() => { P.loopRt.waiting = false; if (P.playing) el.play().catch(() => {}); }, pr.pause * 1000);
  } else if (fromEnded || el.paused) el.play().catch(() => {});
}

// Volume homogène : mesure du niveau moyen pendant l’écoute (quand le fichier n’a pas d’info ReplayGain)
let meterAcc = { id: null, sum: 0, n: 0, last: 0 };
const resetMeter = () => { meterAcc = { id: curId(), sum: 0, n: 0, last: 0 }; };
function measure() {
  const tr = curTrack();
  if (!S.normalize || !engine.ctx || !tr || tr.rg || P.transitioning) return;
  const now = performance.now();
  if (now - meterAcc.last < 100) return;
  meterAcc.last = now;
  if (meterAcc.id !== tr.id) resetMeter();
  const ms = engine.meterLevel(engine.cur);
  if (ms > 1e-6) { meterAcc.sum += ms; meterAcc.n++; }
}
function flushMeter() {
  if (meterAcc.id && meterAcc.n >= 250) {
    const t = L.tracks.get(meterAcc.id);
    if (t && !t.rg) {
      const dbv = 10 * Math.log10(meterAcc.sum / meterAcc.n);
      t.loud = Number.isFinite(t.loud) ? t.loud * 0.5 + dbv * 0.5 : dbv;
      saveTrack(t);
    }
  }
  meterAcc = { id: null, sum: 0, n: 0, last: 0 };
}

function queueNext(ids) {
  if (P.source !== 'local' || !P.queue.length) { setQueue(ids, 0, 'File d’attente'); jump(0, false); return; }
  P.queue.splice(P.index + 1, 0, ...ids);
  const bi = P.base.indexOf(curId());
  P.base.splice(bi + 1, 0, ...ids);
  preloadNext();
  saveState();
}
function queueAdd(ids) {
  if (P.source !== 'local' || !P.queue.length) { setQueue(ids, 0, 'File d’attente'); jump(0, false); return; }
  P.queue.push(...ids);
  P.base.push(...ids);
  preloadNext();
  saveState();
}
function toggleShuffle() {
  P.shuffle = !P.shuffle;
  const cur = curId();
  if (P.shuffle) {
    const rest = shuffleArr(P.queue.filter((_, i) => i !== P.index));
    P.queue = cur ? [cur, ...rest] : rest;
    P.index = cur ? 0 : -1;
  } else {
    P.queue = P.base.slice();
    P.index = cur ? Math.max(0, P.queue.indexOf(cur)) : -1;
  }
  toast(P.shuffle ? 'Lecture aléatoire activée' : 'Lecture dans l’ordre', 1600);
  preloadNext();
  saveState();
  updateControls();
  if (sheet.kind === 'queue') renderQueue($('#sheetBody'));
}
function cycleRepeat() {
  P.repeat = P.repeat === 'off' ? 'all' : P.repeat === 'all' ? 'one' : 'off';
  toast(P.repeat === 'all' ? 'Répéter la file' : P.repeat === 'one' ? 'Répéter le titre' : 'Pas de répétition', 1600);
  preloadNext();
  saveState();
  updateControls();
}

// Évènements des platines
for (const d of engine.decks) {
  d.el.addEventListener('ended', () => {
    if (d.i !== engine.cur || P.source !== 'local' || P.transitioning) return;
    const pr = prOf(curTrack());
    if (loopOn(pr)) { loopRestart(true); return; }
    if (sleep.eot) { sleepDone(); return; }
    if (P.repeat === 'one') { d.el.currentTime = 0; d.el.play().catch(() => {}); P.counted = null; return; }
    if (nextIndexAuto() >= 0) autoAdvance(0); else endOfQueue();
  });
  d.el.addEventListener('pause', () => {
    if (d.i === engine.cur && P.source === 'local' && P.playing && !P.loopRt.waiting && !P.transitioning && !d.el.ended) setPlaying(false);
  });
  d.el.addEventListener('play', () => { if (d.i === engine.cur && P.source === 'local' && !P.playing) setPlaying(true); });
  for (const ev of ['loadedmetadata', 'seeked', 'ratechange']) d.el.addEventListener(ev, () => { if (d.i === engine.cur) updatePositionState(); });
}

// ---------- Persistance de la lecture
function saveState() {
  store.set('player', {
    source: P.source, queue: P.queue, base: P.base, cur: curId(), context: P.context,
    shuffle: P.shuffle, repeat: P.repeat, radio: P.radio,
    radioCtx: P.radioCtx.type === 'list' ? P.radioCtx : { type: 'fav' },
    pos: P.source === 'local' ? (engine.active.el.currentTime || 0) : 0
  });
}
async function restoreState() {
  const st = store.get('player', null);
  if (!st) return;
  P.shuffle = !!st.shuffle;
  P.repeat = ['off', 'all', 'one'].includes(st.repeat) ? st.repeat : 'off';
  P.radio = st.radio || null;
  if (st.radioCtx && st.radioCtx.type === 'list' && L.radioLists.has(st.radioCtx.id)) P.radioCtx = { type: 'list', id: st.radioCtx.id };
  const ok = id => L.tracks.has(id);
  P.queue = (st.queue || []).filter(ok);
  P.base = (st.base || st.queue || []).filter(ok);
  P.context = st.context || '';
  P.index = P.queue.length ? Math.max(0, P.queue.indexOf(st.cur)) : -1;
  if (st.source === 'radio' && P.radio) { P.source = 'radio'; updateAll(); return; }
  if (P.index < 0) return;
  const loaded = await loadInto(engine.cur, curId(), S.resume ? st.pos || 0 : 0);
  if (loaded) applyTrack(curTrack());
}

// ---------- Session multimédia (écran de verrouillage, notification, casque)
const msSet = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) { /* action non prise en charge */ } };
function setSeekHandlers(on) {
  msSet('seekto', on ? d => seek(d.seekTime) : null);
  msSet('seekbackward', on ? d => seek(engine.active.el.currentTime - (d.seekOffset || 10)) : null);
  msSet('seekforward', on ? d => seek(engine.active.el.currentTime + (d.seekOffset || 10)) : null);
}
function setupMediaSession() {
  if (!('mediaSession' in navigator)) return;
  msSet('play', () => play());
  msSet('pause', () => pause());
  msSet('stop', () => pause());
  msSet('previoustrack', () => prev());
  msSet('nexttrack', () => next());
  setSeekHandlers(true);
}
async function updateMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession, appIcon = new URL('icon-512.png', location.href).href;
  if (P.source === 'radio' && P.radio) {
    const s = rnpSong();
    ms.metadata = new MediaMetadata({ title: s ? s.title : P.radio.name, artist: s ? (s.artist ? s.artist + ' · ' : '') + P.radio.name : 'Radio en direct', album: P.radio.name, artwork: [{ src: P.radio.favicon || appIcon, sizes: '512x512' }] });
    setSeekHandlers(false);
    try { ms.setPositionState(); } catch (e) { /* sans effet */ }
    return;
  }
  const t = curTrack();
  if (!t) { ms.metadata = null; return; }
  setSeekHandlers(true);
  const base = { title: t.title, artist: t.artist || 'Artiste inconnu', album: t.album || '' };
  ms.metadata = new MediaMetadata(Object.assign({ artwork: [{ src: appIcon, sizes: '512x512', type: 'image/png' }] }, base));
  const art = await artworkFor(coverOf(t));
  if (art && curTrack() === t) ms.metadata = new MediaMetadata(Object.assign({ artwork: [{ src: art, sizes: '600x600', type: 'image/jpeg' }] }, base));
  updatePositionState();
}
function updatePositionState() {
  if (!('mediaSession' in navigator) || P.source !== 'local' || !navigator.mediaSession.setPositionState) return;
  const el = engine.active.el, d = el.duration;
  if (!Number.isFinite(d) || d <= 0) return;
  try { navigator.mediaSession.setPositionState({ duration: d, playbackRate: el.playbackRate || 1, position: clamp(el.currentTime, 0, d) }); } catch (e) { /* valeurs refusées */ }
}

// ============================================================ Minuteur de veille
const sleep = { until: 0, eot: false, timer: null, fading: false };
function setSleep(v) {
  clearInterval(sleep.timer);
  sleep.until = 0;
  sleep.eot = false;
  if (sleep.fading) { engine.setVolume(S.volume); sleep.fading = false; }
  if (v === 'eot') sleep.eot = true;
  else if (v > 0) { sleep.until = Date.now() + v * 60000; sleep.timer = setInterval(checkSleep, 1000); }
  updateBadges();
  updateTools();
}
function checkSleep() {
  const left = sleep.until - Date.now();
  if (left <= 20000 && !sleep.fading && P.playing) { sleep.fading = true; engine.fadeMaster(0, Math.max(1, left / 1000)); }
  if (left <= 0) sleepDone(); else updateBadges();
}
function sleepDone() {
  clearInterval(sleep.timer);
  pause();
  sleep.until = 0;
  sleep.eot = false;
  setTimeout(() => { engine.setVolume(S.volume); sleep.fading = false; }, 500);
  toast('Minuteur de veille : lecture arrêtée', 4000);
  updateBadges();
  updateTools();
}
function sleepSheet() {
  openSheet('Minuteur de veille', body => {
    const opts = [[0, 'Désactivé'], [15, '15 minutes'], [30, '30 minutes'], [45, '45 minutes'], [60, '1 heure'], [90, '1 h 30'], ['eot', 'À la fin du titre']];
    const cur = sleep.eot ? 'eot' : sleep.until ? null : 0;
    if (sleep.until) body.append(h('p', { class: 'sheet-sub', text: 'Arrêt dans ' + Math.ceil((sleep.until - Date.now()) / 60000) + ' min, avec un fondu sur les 20 dernières secondes.' }));
    body.append(menu(opts.map(([v, label]) => ({ icon: v === cur ? 'check' : 'moon', label, run: () => { setSleep(v); closeSheet(); if (v) toast(v === 'eot' ? 'Arrêt à la fin du titre' : 'Arrêt dans ' + label); } }))));
  });
}

// ============================================================ Interface du lecteur
const np = { el: $('#np'), open: false, showLyrics: false };
function openNP() {
  if (np.open) return;
  if (!curTrack() && !(P.source === 'radio' && P.radio)) return;
  np.open = true;
  document.body.classList.add('np-open');
  np.el.classList.add('open');
  np.el.setAttribute('aria-hidden', 'false');
  np.el.inert = false;
  $('.app').inert = true;
  pushLayer('np', closeNPNow);
  updateNP();
  const t = curTrack();
  if (P.source === 'local' && t) { if (wave.id !== t.id) loadWave(t.id); if (np.showLyrics) loadLyrics(t.id); }
  requestAnimationFrame(() => { drawWave(); $('#npClose').focus({ preventScroll: true }); });
}
function closeNPNow() {
  np.open = false;
  document.body.classList.remove('np-open');
  np.el.classList.remove('open');
  np.el.setAttribute('aria-hidden', 'true');
  np.el.inert = true;
  $('.app').inert = false;
}
function closeNPIfEmpty() { if (np.open && !curTrack() && P.source === 'local') popLayer(); }

function updateAll() {
  updateMini();
  updateNP();
  updateControls();
  markPlaying();
  updateMediaSession();
  updateBadges();
  updateTools();
  updateProgress(true);
}
function updateMini() {
  const mini = $('#mini');
  const radio = P.source === 'radio' && P.radio;
  const t = !radio && curTrack();
  mini.hidden = !radio && !t;
  if (mini.hidden) return;
  const box = $('#miniCover');
  box.textContent = '';
  if (radio) { box.append(radioLogo(P.radio)); $('#miniTitle').textContent = P.radio.name; $('#miniSub').textContent = P.radioState || rnpLine() || 'Radio en direct'; }
  else { box.append(coverEl(coverOf(t), 'sm', t.album || t.title)); $('#miniTitle').textContent = t.title; $('#miniSub').textContent = t.artist || 'Artiste inconnu'; }
}
let npShownId = null;
function updateNP() {
  const radio = P.source === 'radio' && P.radio;
  const t = !radio && curTrack();
  const key = radio ? 'r:' + P.radio.id : t ? t.id : '';
  $('#npTitle').textContent = radio ? P.radio.name : t ? t.title : 'Aucun titre';
  $('#npArtist').textContent = radio ? (P.radioState || (rnpLine() && '♪ ' + rnpLine()) || [P.radio.tags && P.radio.tags.join(', '), P.radio.codec && (P.radio.codec + (P.radio.bitrate ? ' ' + P.radio.bitrate + ' kbit/s' : ''))].filter(Boolean).join(', ') || 'Radio en direct') : t ? (t.artist || 'Artiste inconnu') + (t.album ? ', ' + t.album : '') : '';
  $('#npCtx').textContent = radio ? radioCtxLabel() : P.context || 'Lecture en cours';
  const fav = $('#npFav');
  if (radio) {
    const isFav = L.radios.has(P.radio.id);
    fav.setAttribute('aria-pressed', String(isFav));
    fav.setAttribute('aria-label', isFav ? 'Retirer des radios favorites' : 'Ajouter aux radios favorites');
    setIcon(fav, isFav ? 'star-fill' : 'star');
  } else {
    const isFav = !!(t && t.fav);
    fav.setAttribute('aria-pressed', String(isFav));
    fav.setAttribute('aria-label', isFav ? 'Retirer des favoris' : 'Ajouter aux favoris');
    setIcon(fav, isFav ? 'heart-fill' : 'heart');
  }
  $('#npSeek').hidden = !!radio;
  $('#npLive').hidden = !radio;
  $('#tGuitar').disabled = false;
  $('#tGuitar').hidden = radio && !radioProcessable();
  if (key !== npShownId) {
    npShownId = key;
    const box = $('#npCover');
    box.textContent = '';
    if (radio) {
      const c = h('div', { class: 'cover xl', 'aria-hidden': 'true' });
      c.style.setProperty('--ph', phStyle(P.radio.name));
      c.append(radioLogo(P.radio, true));
      box.append(c);
      burstFor(null);
    } else if (t) {
      box.append(coverEl(coverOf(t), 'xl', t.album || t.title));
      burstFor(coverOf(t));
    }
    if (np.showLyrics) renderLyrics();
  }
}
function updateControls() {
  const playIcon = P.playing ? 'pause' : 'play', label = P.playing ? 'Pause' : 'Lecture';
  for (const b of [$('#npPlay'), $('#miniPlay')]) { setIcon(b, playIcon); b.setAttribute('aria-label', label); }
  const sh = $('#npShuffle');
  sh.classList.toggle('on', P.shuffle);
  sh.setAttribute('aria-pressed', String(P.shuffle));
  const rp = $('#npRepeat');
  rp.classList.toggle('on', P.repeat !== 'off');
  setIcon(rp, P.repeat === 'one' ? 'repeat1' : 'repeat');
  rp.setAttribute('aria-label', P.repeat === 'all' ? 'Répéter la file (activé)' : P.repeat === 'one' ? 'Répéter le titre (activé)' : 'Répétition désactivée');
  const radio = P.source === 'radio';
  sh.disabled = radio; rp.disabled = radio;
  const canStep = radio && !!radioStepInfo();
  $('#npPrev').disabled = radio && !canStep;
  $('#npNext').disabled = radio && !canStep;
  $('#miniNext').disabled = radio && !canStep;
}
function updateTools() {
  const pr = prOf(curTrack());
  $('#tGuitar').classList.toggle('on', P.source === 'local' ? practiceActive(pr) : radioPracticeActive());
  $('#tGuitar').hidden = P.source === 'radio' && !radioProcessable();
  $('#tEq').classList.toggle('on', !!S.eq.on);
  $('#tSleep').classList.toggle('on', !!(sleep.until || sleep.eot));
  const ly = $('#tLyrics');
  ly.classList.toggle('on', np.showLyrics);
  ly.setAttribute('aria-pressed', String(np.showLyrics));
}
function updateBadges() {
  const box = $('#npBadges');
  box.textContent = '';
  const add = (text, onclick) => box.append(h('button', { class: 'badge', type: 'button', onclick }, text));
  if (P.source === 'local' && curTrack()) {
    const pr = prOf(curTrack());
    if (Math.abs(pr.tempo - 1) > 1e-3) add('Tempo ' + Math.round(pr.tempo * 100) + ' %', guitarSheet);
    if (pr.semis || pr.cents) add(pitchLabel(pr.semis, pr.cents), guitarSheet);
    if (pr.channels !== 'stereo') add(CHANNELS.find(c => c[0] === pr.channels)[1], guitarSheet);
    if (loopOn(pr)) add('Boucle ' + fmtTenth(pr.a) + ' à ' + fmtTenth(pr.b), guitarSheet);
  }
  if (P.source === 'radio' && radioProcessable()) {
    const rp = P.radioPr;
    if (rp.semis || rp.cents) add(pitchLabel(rp.semis, rp.cents), guitarSheet);
    if (rp.channels !== 'stereo') add(CHANNELS.find(c => c[0] === rp.channels)[1], guitarSheet);
  }
  if (sleep.eot) add('Veille : fin du titre', sleepSheet);
  else if (sleep.until) add('Veille ' + Math.max(1, Math.ceil((sleep.until - Date.now()) / 60000)) + ' min', sleepSheet);
  updateTools();
}
function updateProgress(force) {
  if (P.source !== 'local') { $('#miniProg').style.width = '0'; return; }
  const el = engine.active.el, t = curTrack();
  const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (t ? t.duration : 0);
  const cur = wave.scrub != null ? wave.scrub : el.currentTime || 0;
  $('#miniProg').style.width = dur ? (Math.min(1, cur / dur) * 100).toFixed(2) + '%' : '0';
  if (!np.open && !force) return;
  $('#npCur').textContent = fmtTime(cur);
  $('#npDur').textContent = fmtTime(dur);
  const w = $('#npWave');
  w.setAttribute('aria-valuenow', dur ? String(Math.round(cur / dur * 100)) : '0');
  w.setAttribute('aria-valuetext', fmtTime(cur) + ' sur ' + fmtTime(dur));
  if (np.open) { drawWave(); syncLyrics(); }
}

// ---------- Forme d’onde
const wave = { id: null, peaks: null, scrub: null };
const peakJobs = new Map();
function getPeaks(id) {
  if (peakJobs.has(id)) return peakJobs.get(id);
  const job = (async () => {
    const stored = await db.get('peaks', id).catch(() => null);
    if (stored) return stored;
    const t = L.tracks.get(id);
    if (!t || (t.duration && t.duration > 1800)) return null;
    const blob = await db.get('files', id);
    if (!blob) return null;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const buf = await blob.arrayBuffer();
    const audio = await new OAC(1, 1, 8000).decodeAudioData(buf);
    const N = 480, a = audio.getChannelData(0), b = audio.numberOfChannels > 1 ? audio.getChannelData(1) : null;
    const per = a.length / N, raw = new Float32Array(N);
    let max = 0;
    for (let i = 0; i < N; i++) {
      const s = Math.floor(i * per), e = Math.max(s + 1, Math.min(a.length, Math.floor((i + 1) * per)));
      let sum = 0;
      for (let j = s; j < e; j++) { const v = b ? (a[j] + b[j]) * 0.5 : a[j]; sum += v * v; }
      raw[i] = Math.sqrt(sum / (e - s));
      if (raw[i] > max) max = raw[i];
    }
    const out = new Uint8Array(N);
    for (let i = 0; i < N; i++) out[i] = Math.round(255 * Math.pow(raw[i] / (max || 1), 0.75));
    db.put('peaks', out, id).catch(() => {});
    return out;
  })().catch(() => null);
  peakJobs.set(id, job);
  return job;
}
async function loadWave(id) {
  wave.id = id;
  wave.peaks = null;
  drawWave();
  const p = await getPeaks(id);
  if (wave.id === id) { wave.peaks = p; drawWave(); }
}
function drawWave() {
  const c = $('#npWave');
  if (!np.open || !c || $('#npSeek').hidden) return;
  const dpr = window.devicePixelRatio || 1, w = c.clientWidth, hh = c.clientHeight;
  if (!w || !hh) return;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hh);
  const t = curTrack(), el = engine.active.el;
  const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (t ? t.duration : 0);
  const pos = wave.scrub != null ? wave.scrub : el.currentTime || 0;
  const frac = dur ? clamp(pos / dur, 0, 1) : 0;
  const pr = prOf(t);
  if (dur && pr.a != null) {
    const xa = (pr.a / dur) * w, xb = pr.b != null ? (pr.b / dur) * w : xa;
    g.fillStyle = COL.accent;
    g.globalAlpha = loopOn(pr) ? 0.2 : 0.1;
    g.fillRect(xa, 0, Math.max(2, xb - xa), hh);
    g.globalAlpha = 1;
    g.fillRect(xa - 1, 0, 2, hh);
    if (pr.b != null) g.fillRect(xb - 1, 0, 2, hh);
  }
  const bars = Math.max(30, Math.floor(w / 4)), step = w / bars, bw = Math.max(1.5, step * 0.56);
  for (let i = 0; i < bars; i++) {
    const v = wave.peaks ? wave.peaks[Math.min(wave.peaks.length - 1, Math.floor((i + 0.5) * wave.peaks.length / bars))] / 255 : 0.14;
    const bh = Math.max(2.5, v * (hh - 8));
    const x = i * step + (step - bw) / 2;
    g.fillStyle = (i + 0.5) / bars <= frac ? COL.accent : COL.faint;
    g.beginPath();
    if (g.roundRect) g.roundRect(x, (hh - bh) / 2, bw, bh, bw / 2); else g.rect(x, (hh - bh) / 2, bw, bh);
    g.fill();
  }
  if (wave.scrub != null) {
    g.fillStyle = COL.ink;
    g.fillRect(frac * w - 1, 0, 2, hh);
  }
}
function setupWave() {
  const c = $('#npWave');
  const posOf = e => {
    const r = c.getBoundingClientRect(), t = curTrack(), el = engine.active.el;
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (t ? t.duration : 0);
    return clamp((e.clientX - r.left) / r.width, 0, 1) * dur;
  };
  c.addEventListener('pointerdown', e => { if (P.source !== 'local' || !curTrack()) return; c.setPointerCapture(e.pointerId); wave.scrub = posOf(e); updateProgress(true); });
  c.addEventListener('pointermove', e => { if (wave.scrub == null) return; wave.scrub = posOf(e); updateProgress(true); });
  c.addEventListener('pointerup', () => { if (wave.scrub == null) return; const t = wave.scrub; wave.scrub = null; seek(t); });
  c.addEventListener('pointercancel', () => { wave.scrub = null; updateProgress(true); });
  c.addEventListener('keydown', e => {
    const el = engine.active.el;
    const map = { ArrowLeft: -5, ArrowRight: 5, PageDown: -30, PageUp: 30 };
    if (map[e.key]) { e.preventDefault(); seek(el.currentTime + map[e.key]); }
    else if (e.key === 'Home') { e.preventDefault(); seek(0); }
    else if (e.key === 'End') { e.preventDefault(); seek((el.duration || 0) - 2); }
  });
  new ResizeObserver(() => drawWave()).observe(c);
}

// ============================================================ Paroles
const LY = { id: null, lines: null, plain: null, source: '', status: '', els: [], active: -1, userAt: 0 };
async function loadLyrics(id) {
  LY.id = id; LY.lines = null; LY.plain = null; LY.status = 'loading';
  const rec = await db.get('lyrics', id).catch(() => null);
  if (LY.id !== id) return;
  if (rec && rec.text) setLyricsText(rec.text, rec.source);
  else if (rec && rec.instrumental) LY.status = 'instrumental';
  else {
    LY.status = 'none';
    const fresh = rec && rec.none && Date.now() - rec.at < 30 * 864e5;
    if (S.autoLyrics && !fresh && navigator.onLine !== false) { fetchLyrics(id, true); return; }
  }
  renderLyrics();
}
function setLyricsText(text, source) {
  if (hasStamps(text)) { const p = parseLrc(text); LY.lines = p.lines; LY.plain = null; }
  else { LY.lines = null; LY.plain = String(text).trim(); }
  LY.source = source || '';
  LY.status = 'ok';
}
async function prefetchLyrics(id) {
  const rec = await db.get('lyrics', id).catch(() => null);
  if (rec && (rec.text || rec.instrumental || (rec.none && Date.now() - rec.at < 30 * 864e5))) return;
  if (navigator.onLine === false) return;
  fetchLyrics(id, true);
}
async function lrclib(t) {
  const api = 'https://lrclib.net/api/';
  const q = { track_name: t.title, artist_name: t.artist };
  const p1 = new URLSearchParams(q);
  if (t.album) p1.set('album_name', t.album);
  if (t.duration) p1.set('duration', String(Math.round(t.duration)));
  let r = await fetch(api + 'get?' + p1, { signal: AbortSignal.timeout(10000) });
  if (r.ok) return r.json();
  if (r.status !== 404) throw new Error('HTTP ' + r.status);
  r = await fetch(api + 'search?' + new URLSearchParams(q), { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const list = await r.json();
  if (!Array.isArray(list) || !list.length) return null;
  const score = x => (x.syncedLyrics ? 0 : 10) + (t.duration && x.duration ? Math.abs(x.duration - t.duration) : 5);
  list.sort((a, b) => score(a) - score(b));
  const best = list[0];
  if (t.duration && best.duration && Math.abs(best.duration - t.duration) > 8) return null;
  return best;
}
async function fetchLyrics(id, silent) {
  const t = L.tracks.get(id);
  if (!t) return;
  if (!t.artist) {
    if (!silent) toast('Il faut le nom de l’artiste : ajoutez-le avec « Modifier les infos »', 4500);
    if (LY.id === id) { LY.status = 'none'; renderLyrics(); }
    return;
  }
  if (LY.id === id) { LY.status = 'searching'; renderLyrics(); }
  try {
    const res = await lrclib(t);
    if (res && (res.syncedLyrics || res.plainLyrics)) {
      const text = res.syncedLyrics || res.plainLyrics;
      await db.put('lyrics', { text, source: 'LRCLIB', at: Date.now() }, id);
      t.hasLyrics = true;
      saveTrack(t);
      if (LY.id === id) setLyricsText(text, 'LRCLIB');
    } else if (res && res.instrumental) {
      await db.put('lyrics', { instrumental: true, source: 'LRCLIB', at: Date.now() }, id);
      if (LY.id === id) LY.status = 'instrumental';
    } else {
      await db.put('lyrics', { none: true, at: Date.now() }, id);
      if (LY.id === id) LY.status = 'none';
      if (!silent) toast('Aucune parole trouvée pour ce titre');
    }
  } catch (e) {
    if (LY.id === id) LY.status = 'none';
    if (!silent) toast('Recherche impossible : vérifiez la connexion internet');
  }
  if (LY.id === id) renderLyrics();
}
function lyricsMenu(t) {
  openSheet('Paroles', body => {
    body.append(h('p', { class: 'sheet-sub', text: t.title + (LY.source ? ', source : ' + LY.source : '') }));
    body.append(menu([
      { icon: 'search', label: 'Chercher en ligne (LRCLIB)', run: () => { closeSheet(); fetchLyrics(t.id, false); } },
      { icon: 'import', label: 'Importer un fichier .lrc', run: () => { closeSheet(); pickLrcFor(t.id); } },
      LY.status === 'ok' && { icon: 'trash', label: 'Supprimer ces paroles', danger: true, confirm: 'Confirmer la suppression', run: async () => {
        await db.put('lyrics', { none: true, at: Date.now() }, t.id);
        t.hasLyrics = false;
        saveTrack(t);
        closeSheet();
        LY.id = null;
        loadLyrics(t.id);
      } }
    ]));
  });
}
let lyBar = null;
function renderLyrics() {
  const box = $('#npLyrics');
  if (!lyBar) { lyBar = h('div', { class: 'ly-bar' }); $('#npStage').append(lyBar); }
  lyBar.textContent = '';
  lyBar.hidden = true;
  if (!np.showLyrics) return;
  box.textContent = '';
  box.className = 'np-lyrics';
  LY.els = [];
  LY.active = -1;
  const t = curTrack();
  const empty = (msg, actions) => box.append(h('div', { class: 'ly-empty' }, h('p', { text: msg }), actions ? h('div', { class: 'btn-row' }, actions) : null));
  if (P.source === 'radio') { renderRadioLyrics(box, empty); return; }
  if (!t) return;
  const moreBtn = h('button', { class: 'btn', type: 'button', onclick: () => lyricsMenu(t) }, 'Options');
  if (LY.status === 'loading') return;
  if (LY.status === 'searching') { empty('Recherche des paroles…'); return; }
  if (LY.status === 'instrumental') { empty('Titre instrumental : pas de paroles.', [moreBtn]); return; }
  if (LY.status === 'ok' && LY.lines && LY.lines.length) {
    const off = () => t.lyricsOffset || 0;
    for (const ln of LY.lines) {
      const b = h('button', { class: 'ly-line' + (ln.text ? '' : ' gap'), type: 'button', onclick: () => { LY.userAt = 0; seek(ln.t + off()); } }, ln.text || '♪');
      LY.els.push(b);
      box.append(b);
    }
    const label = h('span', { text: '' });
    const showOff = () => { const o = off(); label.textContent = o ? 'Décalage ' + (o > 0 ? '+' : '−') + Math.abs(o).toFixed(1).replace('.', ',') + ' s' : 'Synchronisées'; };
    const shift = d => { t.lyricsOffset = Math.round(((t.lyricsOffset || 0) + d) * 10) / 10; saveTrack(t); showOff(); syncLyrics(true); };
    showOff();
    lyBar.append(h('button', { class: 'btn', type: 'button', 'aria-label': 'Afficher les paroles plus tôt', onclick: () => shift(-0.2) }, '−0,2 s'), label,
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Afficher les paroles plus tard', onclick: () => shift(0.2) }, '+0,2 s'), moreBtn);
    lyBar.hidden = false;
    syncLyrics(true);
    return;
  }
  if (LY.status === 'ok' && LY.plain) {
    box.classList.add('plain');
    box.append(h('p', { class: 'ly-plain', text: LY.plain }));
    lyBar.append(h('span', { text: 'Paroles non synchronisées' }), moreBtn);
    lyBar.hidden = false;
    return;
  }
  empty(S.autoLyrics ? 'Aucune parole trouvée pour ce titre.' : 'Pas encore de paroles pour ce titre.', [
    h('button', { class: 'btn primary', type: 'button', onclick: () => fetchLyrics(t.id, false) }, icon('search'), 'Chercher en ligne'),
    h('button', { class: 'btn', type: 'button', onclick: () => pickLrcFor(t.id) }, icon('import'), 'Fichier .lrc')
  ]);
}
function syncLyrics(force) {
  if (!np.open || !np.showLyrics || !LY.lines || !LY.els.length) return;
  const t = curTrack();
  const pos = engine.active.el.currentTime - ((t && t.lyricsOffset) || 0) + 0.15;
  let lo = 0, hi = LY.lines.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (LY.lines[mid].t <= pos) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  if (idx === LY.active && !force) return;
  LY.active = idx;
  LY.els.forEach((el, i) => { el.classList.toggle('on', i === idx); el.classList.toggle('past', i < idx); });
  const box = $('#npLyrics'), el = LY.els[Math.max(0, idx)];
  if (el && Date.now() - LY.userAt > 3500) box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2, behavior: reduced() || force ? 'auto' : 'smooth' });
}
function toggleLyrics(on = !np.showLyrics) {
  np.showLyrics = on;
  $('#npCover').hidden = on;
  $('#npLyrics').hidden = !on;
  updateTools();
  const t = curTrack();
  if (on && t && P.source === 'local') { if (LY.id !== t.id) loadLyrics(t.id); else renderLyrics(); }
  else renderLyrics();
}

// ============================================================ Outils de guitare
const CHANNELS = [['stereo', 'Stéréo'], ['mono', 'Mono'], ['left', 'Canal gauche'], ['right', 'Canal droit'], ['karaoke', 'Voix atténuée']];
function pitchLabel(semis, cents) {
  if (!semis && !cents) return 'Hauteur d’origine';
  const s = semis ? (semis > 0 ? '+' : '−') + Math.abs(semis) + ' demi-ton' + (Math.abs(semis) > 1 ? 's' : '') : '';
  const c = cents ? (cents > 0 ? '+' : '−') + Math.abs(cents) + ' cents' : '';
  return [s, c].filter(Boolean).join(' ');
}
function guitarSheet() { openSheet('Outils de guitare', body => buildGuitar(body), { kind: 'guitar' }); }
function buildGuitar(body) {
  const scroll = body.scrollTop;
  body.textContent = '';
  const t = curTrack();
  if (P.source === 'radio') { buildRadioGuitar(body); body.scrollTop = scroll; return; }
  if (!t) {
    body.append(h('p', { class: 'disabled-note', text: 'Lancez un titre de votre bibliothèque pour utiliser les outils de guitare.' }));
    return;
  }
  const pr = practiceOf(t);
  const save = () => { saveTrack(t); updateBadges(); updatePositionState(); drawWave(); };
  body.append(h('p', { class: 'sheet-sub', text: t.title + ' : ces réglages sont gardés pour ce titre.' }));

  // Tempo
  const tOut = h('output', { text: Math.round(pr.tempo * 100) + ' %' });
  const tRange = h('input', { type: 'range', min: '50', max: '150', step: '1', value: String(Math.round(pr.tempo * 100)), 'aria-label': 'Tempo en pourcentage' });
  const setTempo = v => { v = clamp(Math.round(v), 50, 150); pr.tempo = v / 100; tRange.value = String(v); tOut.textContent = v + ' %'; engine.setTempo(pr.tempo); save(); };
  tRange.addEventListener('input', () => setTempo(+tRange.value));
  body.append(h('section', { class: 'block' }, h('h3', {}, 'Tempo', tOut),
    h('div', { class: 'stepper' }, h('button', { class: 'btn small', type: 'button', onclick: () => setTempo(Math.round(pr.tempo * 100) - 5) }, '−5 %'), tRange,
      h('button', { class: 'btn small', type: 'button', onclick: () => setTempo(Math.round(pr.tempo * 100) + 5) }, '+5 %')),
    h('p', { class: 'hint', text: 'Ralentit ou accélère sans changer la note.' })));

  // Transposition
  const pOut = h('output', { text: pitchLabel(pr.semis, pr.cents) });
  const cOut = h('span', { class: 'val', text: (pr.cents > 0 ? '+' : '') + pr.cents + ' cents' });
  const cRange = h('input', { type: 'range', min: '-50', max: '50', step: '1', value: String(pr.cents), 'aria-label': 'Accordage fin en cents' });
  const setPitch = (s, c) => { pr.semis = clamp(s, -12, 12); pr.cents = clamp(c, -50, 50); pOut.textContent = pitchLabel(pr.semis, pr.cents); cOut.textContent = (pr.cents > 0 ? '+' : '') + pr.cents + ' cents'; cRange.value = String(pr.cents); engine.setPitch(pr.semis, pr.cents); save(); };
  cRange.addEventListener('input', () => setPitch(pr.semis, +cRange.value));
  const pitchBlock = h('section', { class: 'block' }, h('h3', {}, 'Transposition', pOut),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn small', type: 'button', onclick: () => setPitch(pr.semis - 1, pr.cents) }, '−1 demi-ton'),
      h('button', { class: 'btn small', type: 'button', onclick: () => setPitch(pr.semis + 1, pr.cents) }, '+1 demi-ton'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => setPitch(0, 0) }, 'Origine')),
    h('div', { class: 'pre-row' }, h('span', { text: 'Accordage fin' }), cRange, cOut),
    h('p', { class: 'hint', text: 'Change la note sans changer le tempo. L’accordage fin sert pour les enregistrements légèrement désaccordés.' }));
  if (engine.ctx && !engine.hasWorklet) pitchBlock.append(h('p', { class: 'hint', text: 'La transposition n’est pas disponible sur cet appareil.' }));
  body.append(pitchBlock);

  // Canaux
  body.append(h('section', { class: 'block' }, h('h3', {}, 'Canaux'),
    chipGroup(CHANNELS, pr.channels, v => { pr.channels = v; engine.setChannelMode(v); save(); }, 'Canaux', true),
    h('p', { class: 'hint', text: 'Isoler un côté aide quand la guitare est enregistrée à gauche ou à droite. « Voix atténuée » retire en partie ce qui est au centre (souvent la voix), en gardant les basses.' })));

  // Boucle A-B
  const el = engine.active.el;
  const abRow = which => {
    const val = pr[which];
    const set = v => {
      const dur = el.duration || t.duration || 0;
      v = v == null ? null : clamp(Math.round(v * 10) / 10, 0, dur);
      if (which === 'a') { pr.a = v; if (pr.b != null && v != null && pr.b <= v) pr.b = null; }
      else {
        if (v != null && pr.a != null && v <= pr.a + 0.2) { toast('Le point B doit être après le point A'); return; }
        pr.b = v;
      }
      if (pr.a != null && pr.b != null && which === 'b') { pr.loop = true; seek(pr.a); }
      save();
      buildGuitar(body);
    };
    return h('div', { class: 'ab' },
      h('button', { class: 'btn' + (val != null ? ' primary' : ''), type: 'button', 'aria-label': 'Placer le point ' + which.toUpperCase() + ' ici', onclick: () => set(el.currentTime) }, which.toUpperCase()),
      h('span', { class: 't' + (val == null ? ' none' : ''), text: val == null ? 'Touchez ' + which.toUpperCase() + ' pendant la lecture' : fmtTenth(val) }),
      iconBtn('back', 'Reculer le point ' + which.toUpperCase() + ' de 0,1 seconde', () => set((val || 0) - 0.1), { disabled: val == null }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Avancer le point ' + which.toUpperCase() + ' de 0,1 seconde', disabled: val == null, onclick: () => set((val || 0) + 0.1) }, icon('back', 'flip')));
  };
  const loopBlock = h('section', { class: 'block' }, h('h3', {}, 'Boucle A-B'), abRow('a'), abRow('b'));
  if (pr.a != null && pr.b != null) {
    loopBlock.append(switchRow('Répéter la boucle', null, pr.loop, v => { pr.loop = v; save(); if (v) seek(pr.a); }));
    loopBlock.append(h('div', { class: 'lbl', text: 'Pause avant chaque reprise' }),
      chipGroup([[0, 'Aucune'], [1, '1 s'], [2, '2 s'], [4, '4 s']], pr.pause, v => { pr.pause = v; save(); }, 'Pause avant chaque reprise'));
    const progRow = switchRow('Accélérer à chaque passage', 'Le tempo monte à chaque tour de boucle, jusqu’à 100 %.', pr.prog, v => { pr.prog = v; save(); });
    loopBlock.append(progRow, chipGroup([[2, '+2 %'], [5, '+5 %'], [10, '+10 %']], pr.step, v => { pr.step = v; save(); }, 'Hausse du tempo par passage'));
    loopBlock.append(h('div', { class: 'btn-row', style: 'margin-top:12px' },
      h('button', { class: 'btn small', type: 'button', onclick: () => { seek(pr.a); if (!P.playing) play(); } }, icon('play'), 'Aller au point A'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { pr.a = null; pr.b = null; pr.loop = false; save(); buildGuitar(body); } }, 'Effacer la boucle')));
  }
  body.append(loopBlock);

  // Sections enregistrées
  const secBlock = h('section', { class: 'block' }, h('h3', {}, 'Sections'));
  if (pr.sections.length) {
    secBlock.append(h('ul', { class: 'sections' }, pr.sections.map((s, i) => h('li', { class: pr.a === s.a && pr.b === s.b ? 'on' : '' },
      h('button', { class: 'sec-go', type: 'button', onclick: () => { pr.a = s.a; pr.b = s.b; pr.loop = true; save(); seek(s.a); if (!P.playing) play(); buildGuitar(body); } },
        icon('repeat'), h('b', { text: s.name }), h('span', { text: fmtTenth(s.a) + ' à ' + fmtTenth(s.b) })),
      iconBtn('trash', 'Supprimer la section ' + s.name, () => { pr.sections.splice(i, 1); save(); buildGuitar(body); })))));
  } else secBlock.append(h('p', { class: 'hint', text: 'Placez A et B, puis enregistrez la boucle sous un nom (« Intro », « Solo »…) pour la retrouver en un geste.' }));
  if (pr.a != null && pr.b != null) {
    const nm = h('input', { class: 'field', type: 'text', placeholder: 'Nom de la section', 'aria-label': 'Nom de la section', maxlength: '40' });
    const add = () => { const n = nm.value.trim() || 'Section ' + (pr.sections.length + 1); pr.sections.push({ name: n, a: pr.a, b: pr.b }); save(); buildGuitar(body); toast('Section « ' + n + ' » enregistrée'); };
    nm.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    secBlock.append(h('div', { class: 'inline-form' }, nm, h('button', { class: 'btn primary', type: 'button', onclick: add, text: 'Enregistrer' })));
  }
  body.append(secBlock);

  body.append(h('section', { class: 'block' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => {
    Object.assign(pr, { tempo: 1, semis: 0, cents: 0, channels: 'stereo', loop: false, prog: false });
    engine.setTempo(1); engine.setPitch(0, 0); engine.setChannelMode('stereo');
    save(); buildGuitar(body); toast('Titre remis à l’original');
  } }, 'Tout remettre à l’original')));
  body.scrollTop = scroll;
}

// Radio : la transposition et les canaux marchent si le son de la radio passe par le moteur audio.
// Le tempo et la boucle A-B sont impossibles en direct.
function radioProcessable() { return P.source === 'radio' && P.radioMode === 'cors' && !!engine.ctx; }
function radioPracticeActive() { const rp = P.radioPr; return P.source === 'radio' && radioProcessable() && !!(rp.semis || rp.cents || rp.channels !== 'stereo'); }
function applyRadioPractice() {
  const rp = P.radioPr;
  engine.setPitch(rp.semis, rp.cents);
  engine.setChannelMode(rp.channels);
}
function buildRadioGuitar(body) {
  if (!radioProcessable()) {
    body.append(h('p', { class: 'disabled-note', text: 'Cette radio ne laisse pas l’appli traiter son son : les outils de guitare ne peuvent pas s’appliquer.' }));
    return;
  }
  const rp = P.radioPr;
  const save = () => { store.set('radioPractice', rp); applyRadioPractice(); updateBadges(); };
  body.append(h('p', { class: 'sheet-sub', text: 'Réglages appliqués à toutes les radios, jusqu’à ce que vous les remettiez à l’origine.' }));
  const pOut = h('output', { text: pitchLabel(rp.semis, rp.cents) });
  const cOut = h('span', { class: 'val', text: (rp.cents > 0 ? '+' : '') + rp.cents + ' cents' });
  const cRange = h('input', { type: 'range', min: '-50', max: '50', step: '1', value: String(rp.cents), 'aria-label': 'Accordage fin en cents' });
  const setPitch = (sm, c) => { rp.semis = clamp(sm, -12, 12); rp.cents = clamp(c, -50, 50); pOut.textContent = pitchLabel(rp.semis, rp.cents); cOut.textContent = (rp.cents > 0 ? '+' : '') + rp.cents + ' cents'; cRange.value = String(rp.cents); save(); };
  cRange.addEventListener('input', () => setPitch(rp.semis, +cRange.value));
  const pitchBlock = h('section', { class: 'block' }, h('h3', {}, 'Transposition', pOut),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn small', type: 'button', onclick: () => setPitch(rp.semis - 1, rp.cents) }, '−1 demi-ton'),
      h('button', { class: 'btn small', type: 'button', onclick: () => setPitch(rp.semis + 1, rp.cents) }, '+1 demi-ton'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => setPitch(0, 0) }, 'Origine')),
    h('div', { class: 'pre-row' }, h('span', { text: 'Accordage fin' }), cRange, cOut),
    h('p', { class: 'hint', text: 'Pour jouer dans la tonalité de votre guitare sur ce qui passe à la radio.' }));
  if (!engine.hasWorklet) pitchBlock.append(h('p', { class: 'hint', text: 'La transposition n’est pas disponible sur cet appareil.' }));
  body.append(pitchBlock);
  body.append(h('section', { class: 'block' }, h('h3', {}, 'Canaux'),
    chipGroup(CHANNELS, rp.channels, v => { rp.channels = v; save(); }, 'Canaux', true),
    h('p', { class: 'hint', text: '« Voix atténuée » retire en partie ce qui est au centre (souvent la voix) pour jouer par-dessus.' })));
  body.append(h('section', { class: 'block' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => {
    Object.assign(rp, { semis: 0, cents: 0, channels: 'stereo' }); save(); buildGuitar(body); toast('Radio remise à l’original');
  } }, 'Tout remettre à l’original'),
    h('p', { class: 'hint', text: 'Le tempo, la boucle A-B et les sections ne sont pas possibles en direct : ils restent réservés aux titres de votre bibliothèque.' })));
}

// ============================================================ Égaliseur
function eqSheet() {
  openSheet('Égaliseur', body => buildEq(body), { kind: 'eq' });
}
function buildEq(body) {
  const scroll = body.scrollTop;
  body.textContent = '';
  const wrap = h('div', { class: S.eq.on ? '' : 'eq-off' });
  const apply = () => { engine.setEq(S.eq); saveSettings(); drawCurve(); updateTools(); };
  body.append(switchRow('Égaliseur activé', null, S.eq.on, v => { S.eq.on = v; wrap.classList.toggle('eq-off', !v); apply(); }));
  if (P.source === 'radio' && P.radioMode === 'plain') body.append(h('p', { class: 'disabled-note', text: 'Cette radio n’autorise pas le traitement du son : l’égaliseur ne s’applique pas à elle.' }));
  const names = [...Object.keys(EQ_PRESETS), ...Object.keys(S.eqUser || {})];
  const presets = chipGroup(names.map(n => [n, n]), S.eq.preset, n => {
    const g = EQ_PRESETS[n] || S.eqUser[n];
    if (!g) return;
    S.eq.gains = g.slice();
    S.eq.preset = n;
    S.eq.pre = -Math.round(Math.max(0, ...g) / 2);
    S.eq.on = true;
    engine.setEq(S.eq);
    saveSettings();
    updateTools();
    buildEq(body);
  }, 'Préréglages');
  const curve = h('canvas', { class: 'eq-curve', 'aria-hidden': 'true' });
  const fmtDb = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v);
  const sliders = [], dbs = [];
  const bands = h('div', { class: 'eq-bands' }, EQ_FREQS.map((f, i) => {
    const s = h('input', { type: 'range', min: '-12', max: '12', step: '1', value: String(S.eq.gains[i]), 'aria-label': 'Bande ' + (f >= 1000 ? f / 1000 + ' kHz' : f + ' Hz') });
    const d = h('span', { class: 'db', text: fmtDb(S.eq.gains[i]) });
    s.addEventListener('input', () => {
      S.eq.gains[i] = +s.value;
      d.textContent = fmtDb(+s.value);
      S.eq.preset = 'Personnalisé';
      $$('.chip', presets).forEach(c => c.setAttribute('aria-pressed', 'false'));
      if (!S.eq.on) { S.eq.on = true; wrap.classList.remove('eq-off'); $('input[role="switch"]', body).checked = true; }
      apply();
    });
    sliders.push(s); dbs.push(d);
    return h('div', { class: 'eq-band' }, d, s, h('span', { class: 'hz', text: f >= 1000 ? f / 1000 + 'k' : String(f) }));
  }));
  const preR = h('input', { type: 'range', min: '-12', max: '6', step: '1', value: String(S.eq.pre || 0), 'aria-label': 'Préamplification en décibels' });
  const preO = h('output', { text: fmtDb(S.eq.pre || 0) + ' dB' });
  preR.addEventListener('input', () => { S.eq.pre = +preR.value; preO.textContent = fmtDb(S.eq.pre) + ' dB'; apply(); });
  wrap.append(h('div', { class: 'lbl', text: 'Préréglages' }), presets, curve, bands, h('div', { class: 'pre-row' }, h('span', { text: 'Préampli' }), preR, preO));
  body.append(wrap);
  const sel = presets.querySelector('[aria-pressed="true"]');
  if (sel) presets.scrollLeft = sel.offsetLeft - presets.clientWidth / 2 + sel.offsetWidth / 2;
  const nm = h('input', { class: 'field', type: 'text', placeholder: 'Nommer ce réglage', 'aria-label': 'Nom du réglage', maxlength: '30' });
  const saveUser = () => { const n = nm.value.trim(); if (!n || EQ_PRESETS[n]) { nm.focus(); return; } S.eqUser = Object.assign({}, S.eqUser, { [n]: S.eq.gains.slice() }); S.eq.preset = n; saveSettings(); buildEq(body); toast('Réglage « ' + n + ' » enregistré'); };
  nm.addEventListener('keydown', e => { if (e.key === 'Enter') saveUser(); });
  body.append(h('div', { class: 'inline-form', style: 'margin-top:16px' }, nm, h('button', { class: 'btn', type: 'button', onclick: saveUser, text: 'Enregistrer' })));
  if (S.eqUser && S.eqUser[S.eq.preset]) body.append(h('div', { class: 'btn-row', style: 'margin-top:10px' }, confirmButton('Supprimer « ' + S.eq.preset + ' »', 'Confirmer la suppression', () => { const u = Object.assign({}, S.eqUser); delete u[S.eq.preset]; S.eqUser = u; S.eq.preset = 'Personnalisé'; saveSettings(); buildEq(body); }, 'btn small danger')));
  function drawCurve() {
    const dpr = window.devicePixelRatio || 1, w = curve.clientWidth, hh = curve.clientHeight;
    if (!w) return;
    curve.width = Math.round(w * dpr); curve.height = Math.round(hh * dpr);
    const g = curve.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hh);
    const N = 160, freqs = new Float32Array(N);
    for (let i = 0; i < N; i++) freqs[i] = 20 * Math.pow(1000, i / (N - 1));
    const resp = eqResponse(S.eq.gains, S.eq.pre || 0, freqs);
    const y = v => hh / 2 - (clamp(v, -12, 12) / 12) * (hh / 2 - 6);
    g.strokeStyle = COL.line; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, hh / 2); g.lineTo(w, hh / 2); g.stroke();
    if (!resp) return;
    g.beginPath();
    for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * w; if (i) g.lineTo(x, y(resp[i])); else g.moveTo(x, y(resp[i])); }
    g.strokeStyle = COL.accent; g.lineWidth = 2.5; g.lineJoin = 'round'; g.stroke();
    g.lineTo(w, hh / 2); g.lineTo(0, hh / 2); g.closePath();
    g.fillStyle = COL.accent; g.globalAlpha = 0.14; g.fill(); g.globalAlpha = 1;
  }
  requestAnimationFrame(drawCurve);
  body.scrollTop = scroll;
}

// ============================================================ File d’attente
function queueSheet() { openSheet('À suivre', body => renderQueue(body), { kind: 'queue' }); }
function renderQueue(body) {
  const scroll = body.scrollTop;
  body.textContent = '';
  if (P.source === 'radio') body.append(h('p', { class: 'disabled-note', text: 'Une radio est en cours. Votre file d’attente reprendra quand vous relancerez un titre.' }));
  if (!P.queue.length) { body.append(h('p', { class: 'note', text: 'La file d’attente est vide.' })); return; }
  body.append(h('p', { class: 'sheet-sub', text: (P.context ? P.context + ', ' : '') + count(P.queue.length - P.index - 1, 'titre à suivre', 'titres à suivre') + (P.shuffle ? ', ordre aléatoire' : '') }));
  const ul = h('ul', { class: 'tracks' });
  const end = Math.min(P.queue.length, P.index + 300);
  for (let i = Math.max(0, P.index); i < end; i++) {
    const id = P.queue[i], t = L.tracks.get(id);
    if (!t) continue;
    const isCur = i === P.index;
    const row = h('li', { class: 'qrow' + (isCur ? ' cur' : '') },
      h('button', { class: 'trow-main', type: 'button', onclick: () => { if (!isCur) { jump(i, true); renderQueue(body); } } },
        coverEl(coverOf(t), 'sm', t.album || t.title),
        h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: t.title }), h('span', { class: 'tsub', text: isCur ? 'En cours' : t.artist || 'Artiste inconnu' }))));
    if (!isCur) {
      row.append(
        iconBtn('up-arrow', 'Monter ' + t.title, () => { if (i - 1 > P.index) { [P.queue[i - 1], P.queue[i]] = [P.queue[i], P.queue[i - 1]]; afterQueueEdit(body); } }, { disabled: i - 1 <= P.index }),
        iconBtn('down-arrow', 'Descendre ' + t.title, () => { if (i + 1 < P.queue.length) { [P.queue[i + 1], P.queue[i]] = [P.queue[i], P.queue[i + 1]]; afterQueueEdit(body); } }, { disabled: i + 1 >= P.queue.length }),
        iconBtn('close', 'Retirer ' + t.title + ' de la file', () => { P.queue.splice(i, 1); const bi = P.base.indexOf(id); if (bi >= 0) P.base.splice(bi, 1); afterQueueEdit(body); }));
    }
    ul.append(row);
  }
  body.append(ul);
  if (P.queue.length > P.index + 1) {
    body.append(h('div', { class: 'btn-row', style: 'margin-top:14px' }, confirmButton('Vider la suite', 'Confirmer', () => {
      const keep = curId();
      P.queue = keep ? [keep] : [];
      P.base = keep ? [keep] : [];
      P.index = keep ? 0 : -1;
      afterQueueEdit(body);
    }, 'btn small danger')));
  }
  body.scrollTop = scroll;
}
function afterQueueEdit(body) {
  if (engine.other.trackId && !P.transitioning) engine.unload(1 - engine.cur);
  preloadNext();
  saveState();
  renderQueue(body);
}

// ============================================================ Radios
const RB = ['https://all.api.radio-browser.info', 'https://de1.api.radio-browser.info', 'https://de2.api.radio-browser.info', 'https://fi1.api.radio-browser.info'];
async function rbGet(path) {
  let err = null;
  for (const host of RB.slice()) {
    try {
      const r = await fetch(host + path, { signal: AbortSignal.timeout(9000) });
      if (r.ok) { RB.splice(RB.indexOf(host), 1); RB.unshift(host); return await r.json(); }
      err = new Error('HTTP ' + r.status);
    } catch (e) { err = e; }
  }
  throw err || new Error('indisponible');
}
// ---------- Pays : la liste complète vient de l’annuaire (mise en cache 7 jours), noms en français
const FRANCO = ['FR', 'BE', 'CH', 'CA', 'LU', 'MC'];
const FALLBACK_COUNTRIES = ['FR', 'BE', 'CH', 'CA', 'LU', 'MC', 'DE', 'AT', 'ES', 'PT', 'IT', 'GB', 'IE', 'NL', 'DK', 'SE', 'NO', 'FI', 'IS', 'PL', 'CZ', 'SK', 'HU', 'RO', 'BG', 'HR', 'RS', 'SI', 'GR', 'CY', 'MT', 'TR', 'UA', 'RU', 'EE', 'LV', 'LT', 'US', 'MX', 'CU', 'BR', 'AR', 'CL', 'CO', 'PE', 'VE', 'AU', 'NZ', 'JP', 'KR', 'CN', 'TW', 'IN', 'TH', 'VN', 'PH', 'ID', 'IL', 'LB', 'EG', 'MA', 'DZ', 'TN', 'SN', 'CI', 'CM', 'CD', 'MG', 'ZA', 'NG', 'KE', 'HT', 'RE', 'MQ', 'GP', 'PF', 'NC'];
let regionNames = null;
try { regionNames = new Intl.DisplayNames(['fr'], { type: 'region' }); } catch (e) { /* noms anglais de l’annuaire */ }
function countryName(code, fallback) {
  let n = '';
  try { n = regionNames ? regionNames.of(code) : ''; } catch (e) { n = ''; }
  return n && n !== code ? n : fallback || code;
}
const RS = {
  q: '', country: store.get('radioCountry', 'FR'), tag: '', results: null, loading: false, error: '', more: false, offset: 0,
  box: null, seq: 0, countries: null, countriesReq: null
};
function loadCountries() {
  if (RS.countries) return Promise.resolve(RS.countries);
  const fromRaw = raw => raw.map(([c, n]) => [c, countryName(c, n)]);
  const cached = store.get('countries', null);
  if (cached && Date.now() - cached.at < 7 * 864e5 && Array.isArray(cached.list) && cached.list.length > 20) {
    RS.countries = fromRaw(cached.list);
    return Promise.resolve(RS.countries);
  }
  if (!RS.countriesReq) {
    RS.countriesReq = rbGet('/json/countries').then(list => {
      const m = new Map();
      for (const c of Array.isArray(list) ? list : []) {
        const code = String(c.iso_3166_1 || '').toUpperCase();
        if (!/^[A-Z]{2}$/.test(code) || !(c.stationcount > 0)) continue;   // l’annuaire contient parfois « fr » et « FR »
        if (!m.has(code)) m.set(code, String(c.name || code));
      }
      const raw = [...m];
      if (raw.length <= 20) return null;
      store.set('countries', { at: Date.now(), list: raw });
      RS.countries = fromRaw(raw);
      return RS.countries;
    }).catch(() => null).finally(() => { RS.countriesReq = null; });
  }
  return RS.countriesReq;
}
function fillCountrySelect(sel) {
  const list = (RS.countries || FALLBACK_COUNTRIES.map(c => [c, countryName(c)])).slice();
  if (RS.country && !list.some(c => c[0] === RS.country)) list.push([RS.country, countryName(RS.country)]);
  const franco = FRANCO.map(c => list.find(x => x[0] === c)).filter(Boolean);
  const others = list.filter(c => !FRANCO.includes(c[0])).sort((a, b) => collator.compare(a[1], b[1]));
  const opt = ([v, l]) => h('option', { value: v }, l);
  sel.textContent = '';
  sel.append(opt(['', 'Tous les pays']),
    h('optgroup', { label: 'Pays francophones' }, franco.map(opt)),
    h('optgroup', { label: 'Autres pays, de A à Z (' + others.length + ')' }, others.map(opt)));
  sel.value = RS.country;
}
const GENRES = [['', 'Tous'], ['pop', 'Pop'], ['rock', 'Rock'], ['jazz', 'Jazz'], ['blues', 'Blues'], ['classical', 'Classique'], ['news', 'Info'], ['electronic', 'Électro'], ['hip hop', 'Rap'], ['chillout', 'Chill'], ['80s', 'Années 80'], ['country', 'Country']];
function toStation(s) {
  return {
    id: s.stationuuid, uuid: s.stationuuid, name: String(s.name || '').trim() || 'Radio sans nom',
    url: s.url_resolved || s.url, favicon: /^https:\/\//i.test(s.favicon || '') ? s.favicon : '',
    tags: String(s.tags || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 3),
    country: s.countrycode || '', codec: s.codec || '', bitrate: s.bitrate || 0
  };
}
const stationCopy = s => ({ id: s.id, uuid: s.uuid || null, name: s.name, url: s.url, favicon: s.favicon || '', tags: (s.tags || []).slice(0, 3), country: s.country || '', codec: s.codec || '', bitrate: s.bitrate || 0 });

// ---------- Recherche, par pages de 100 (« Afficher plus de radios »)
const RB_PAGE = 100;
async function searchRadios(more) {
  more = more === true;
  if (more && (RS.loading || !RS.more)) return;
  const seq = ++RS.seq;
  if (!more) { RS.results = null; RS.offset = 0; RS.more = false; }
  RS.loading = more ? 'more' : 'all';
  RS.error = '';
  renderRadioResults();
  const base = { limit: String(RB_PAGE), hidebroken: 'true', order: 'clickcount', reverse: 'true' };
  if (RS.q.trim()) base.name = RS.q.trim();
  if (RS.country) base.countrycode = RS.country;
  if (RS.tag) base.tag = RS.tag;
  const acc = more && RS.results ? RS.results.slice() : [];
  const seen = new Set(acc.map(s => norm(s.name)));
  let added = 0, pages = 0;
  try {
    // Beaucoup de radios n’ont qu’une adresse non sécurisée : on enchaîne quelques pages pour en montrer assez.
    do {
      const list = await rbGet('/json/stations/search?' + new URLSearchParams(Object.assign({ offset: String(RS.offset) }, base)));
      if (seq !== RS.seq) return;
      const arr = Array.isArray(list) ? list : [];
      RS.offset += arr.length;
      RS.more = arr.length === RB_PAGE;
      for (const s of arr.map(toStation)) {
        const k = norm(s.name);
        if (!/^https:\/\//i.test(s.url || '') || seen.has(k)) continue;
        seen.add(k);
        acc.push(s);
        added++;
      }
      pages++;
    } while (RS.more && added < 40 && pages < 4);
    RS.results = acc;
  } catch (e) {
    if (seq !== RS.seq) return;
    if (!more) RS.results = null;
    RS.error = 'L’annuaire des radios ne répond pas. Vérifiez la connexion internet, puis réessayez.';
  }
  RS.loading = false;
  renderRadioResults();
}
function radioLogo(st, big) {
  const box = h('span', { class: big ? '' : 'rlogo', 'aria-hidden': 'true' });
  box.textContent = initialOf(st.name);
  if (big) return box;
  box.style.background = phStyle(st.name);
  if (st.favicon) {
    const img = new Image();
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.loading = 'lazy';
    img.onerror = () => img.remove();
    img.src = st.favicon;
    box.append(img);
  }
  return box;
}
const radioSub = st => [st.tags && st.tags.join(', '), st.codec && (st.codec + (st.bitrate ? ' ' + st.bitrate + ' kbit/s' : ''))].filter(Boolean).join(', ');
// ctx : d’où la radio est lancée (favorites, playlist de radios, recherche) ; sert à « précédente / suivante ».
function radioRow(st, ctx, listId) {
  const fav = L.radios.has(st.id);
  const sub = radioSub(st);
  return h('li', { class: 'rrow' + (P.source === 'radio' && P.radio && P.radio.id === st.id ? ' playing' : ''), dataset: { id: st.id } },
    h('button', { class: 'trow-main', type: 'button', onclick: () => playRadio(st, ctx) }, radioLogo(st),
      h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: st.name }), sub ? h('span', { class: 'tsub', text: sub }) : null),
      h('span', { class: 'tdur' }, h('span', { class: 'bars', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')))),
    h('button', { class: 'icon-btn fav', type: 'button', 'aria-pressed': String(fav), 'aria-label': fav ? 'Retirer ' + st.name + ' des favorites' : 'Ajouter ' + st.name + ' aux favorites', onclick: () => toggleRadioFav(st) }, icon(fav ? 'star-fill' : 'star')),
    iconBtn('more', 'Options pour ' + st.name, () => radioMenu(st, ctx, listId), { class: 'icon-btn rmore' }));
}
function renderRadioResults() {
  const box = RS.box;
  if (!box) return;
  box.textContent = '';
  if (RS.loading === 'all') { box.append(h('p', { class: 'note', text: 'Recherche des radios…' })); return; }
  if (RS.error && !RS.results) { box.append(h('p', { class: 'note', text: RS.error }), h('button', { class: 'btn', type: 'button', onclick: () => searchRadios(), text: 'Réessayer' })); return; }
  if (!RS.results) return;
  if (!RS.results.length && !RS.more) { box.append(h('p', { class: 'note', text: 'Aucune radio trouvée. Essayez un autre nom, un autre genre ou « Tous les pays ».' })); return; }
  box.append(h('p', { class: 'stat', text: count(RS.results.length, 'radio', 'radios') + (RS.more ? ' affichées, d’autres sont disponibles' : '') }));
  box.append(h('ul', { class: 'tracks' }, RS.results.map(st => radioRow(st, { type: 'search' }))));
  if (RS.error) box.append(h('p', { class: 'note', text: RS.error }));
  if (RS.more) {
    box.append(h('div', { class: 'more-row' }, h('button', { class: 'btn', type: 'button', disabled: RS.loading === 'more', onclick: () => searchRadios(true) },
      RS.loading === 'more' ? 'Chargement…' : RS.error ? 'Réessayer' : 'Afficher plus de radios')));
  }
}

// ---------- Onglet Radios : favorites, playlists de radios, recherche
const favRadios = () => [...L.radios.values()].sort((a, b) => collator.compare(a.name, b.name));
const radioListsSorted = () => [...L.radioLists.values()].sort((a, b) => collator.compare(a.name, b.name));
function renderRadios(inner, title, bar) {
  title.textContent = 'Radios';
  bar.append(iconBtn('link', 'Ajouter une radio par son adresse', addRadioSheet));
  if (V.radioSel !== 'fav' && !L.radioLists.has(V.radioSel)) V.radioSel = 'fav';
  const favs = favRadios();
  inner.append(h('h2', { class: 'sec-h', style: 'margin-top:4px', text: 'Mes radios' }));
  const pick = id => { V.radioSel = id; V.radioReorder = null; store.set('radioSel', id); render(); };
  const chip = (id, label, n) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(V.radioSel === id), onclick: () => pick(id) }, label, h('span', { class: 'chip-n', text: nf.format(n) }));
  inner.append(h('div', { class: 'chips wrap rl-chips', role: 'group', 'aria-label': 'Mes radios' },
    chip('fav', 'Favorites', favs.length),
    radioListsSorted().map(l => chip(l.id, l.name, l.stations.length)),
    h('button', { class: 'chip add', type: 'button', onclick: () => newRadioListSheet() }, icon('plus'), 'Nouvelle playlist')));
  if (V.radioSel === 'fav') {
    if (favs.length) inner.append(h('ul', { class: 'tracks' }, favs.map(st => radioRow(st, { type: 'fav' }))));
    else inner.append(h('p', { class: 'note', text: 'Touchez l’étoile d’une radio pour la garder ici.' }));
  } else renderRadioList(inner, L.radioLists.get(V.radioSel));
  inner.append(h('h2', { class: 'sec-h', text: 'Trouver une radio' }));
  const q = h('input', { class: 'field', type: 'search', placeholder: 'Nom de la radio', value: RS.q, 'aria-label': 'Nom de la radio', enterkeyhint: 'search' });
  const country = h('select', { class: 'field', 'aria-label': 'Pays' });
  fillCountrySelect(country);
  if (!RS.countries) loadCountries().then(list => { if (list && country.isConnected) fillCountrySelect(country); });
  const form = h('form', { class: 'radio-search', role: 'search' },
    h('div', { class: 'row' }, q, country),
    chipGroup(GENRES, RS.tag, v => { RS.tag = v; searchRadios(); }, 'Genre'));
  form.addEventListener('submit', e => { e.preventDefault(); RS.q = q.value; q.blur(); searchRadios(); });
  country.addEventListener('change', () => { RS.country = country.value; store.set('radioCountry', RS.country); searchRadios(); });
  let t = null;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { if (q.value.trim().length >= 3 || !q.value.trim()) { RS.q = q.value; searchRadios(); } }, 500); });
  inner.append(form);
  RS.box = h('div');
  inner.append(RS.box);
  if (!RS.results && !RS.loading && !RS.error) searchRadios(); else renderRadioResults();
  inner.append(h('p', { class: 'note', text: 'Annuaire : Radio Browser, une base libre et collaborative qui couvre plus de 200 pays. Seules les radios diffusées en adresse sécurisée (https) sont proposées, les autres ne peuvent pas être lues dans l’appli.' }));
}
function renderRadioList(inner, l) {
  const n = l.stations.length;
  inner.append(h('div', { class: 'stat-row' },
    h('p', { class: 'stat', text: count(n, 'radio', 'radios') }),
    h('div', { class: 'rl-actions' },
      h('button', { class: 'btn primary small', type: 'button', disabled: !n, onclick: () => playRadio(l.stations[0], { type: 'list', id: l.id }) }, icon('play'), 'Lire'),
      iconBtn('more', 'Options de la playlist ' + l.name, () => radioListMenu(l)))));
  if (!n) { inner.append(h('p', { class: 'note', text: 'Playlist vide. Ajoutez-y des radios avec le bouton ⋯ d’une radio (dans vos favorites ou dans les résultats de recherche), puis « Ajouter à une playlist de radios ».' })); return; }
  if (V.radioReorder === l.id) {
    inner.append(h('ul', { class: 'tracks' }, l.stations.map((st, i) => h('li', { class: 'qrow' },
      h('div', { class: 'trow-main', style: 'cursor:default' }, radioLogo(st), h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: st.name }))),
      iconBtn('up-arrow', 'Monter ' + st.name, () => moveInRadioList(l, i, -1), { disabled: i === 0 }),
      iconBtn('down-arrow', 'Descendre ' + st.name, () => moveInRadioList(l, i, 1), { disabled: i === n - 1 }),
      iconBtn('close', 'Retirer ' + st.name, () => removeFromRadioList(l.id, st.id))))));
    inner.append(h('div', { class: 'btn-row', style: 'margin-top:10px' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { V.radioReorder = null; render(); } }, icon('check'), 'Terminé')));
    return;
  }
  inner.append(h('ul', { class: 'tracks' }, l.stations.map(st => radioRow(st, { type: 'list', id: l.id }, l.id))));
}
function radioMenu(st, ctx, listId) {
  const fav = L.radios.has(st.id);
  openSheet(st.name, body => {
    const sub = [st.country && countryName(st.country), radioSub(st)].filter(Boolean).join(', ');
    if (sub) body.append(h('p', { class: 'sheet-sub', text: sub }));
    body.append(menu([
      { icon: 'play', label: 'Écouter', run: () => { closeSheet(); playRadio(st, ctx); } },
      { icon: 'playlist', label: 'Ajouter à une playlist de radios', run: () => radioListPicker(st) },
      listId && { icon: 'close', label: 'Retirer de cette playlist', run: async () => { await closeSheet(); removeFromRadioList(listId, st.id); } },
      { icon: fav ? 'star-fill' : 'star', label: fav ? 'Retirer des favorites' : 'Ajouter aux favorites', run: () => { toggleRadioFav(st); closeSheet(); } }
    ]));
  });
}
function radioListPicker(st) {
  openSheet('Ajouter à une playlist de radios', body => {
    body.append(h('p', { class: 'sheet-sub', text: st.name }));
    const name = h('input', { class: 'field', type: 'text', placeholder: 'Nouvelle playlist', 'aria-label': 'Nom de la nouvelle playlist de radios', maxlength: '60' });
    const create = async () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      await createRadioList(n, [st]);
      toast('Playlist « ' + n + ' » créée');
      await closeSheet();
      if (V.tab === 'radios') render();
    };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') create(); });
    body.append(h('div', { class: 'inline-form', style: 'margin:0 0 10px' }, name, h('button', { class: 'btn primary', type: 'button', onclick: create, text: 'Créer' })));
    const lists = radioListsSorted();
    if (lists.length) {
      body.append(menu(lists.map(l => ({ icon: 'playlist', label: l.name, run: async () => {
        const ok = await addToRadioList(l.id, st);
        toast(ok ? 'Ajoutée à « ' + l.name + ' »' : 'Déjà dans « ' + l.name + ' »');
        await closeSheet();
        if (V.tab === 'radios') render();
      } }))));
    } else body.append(h('p', { class: 'note', text: 'Donnez un nom à votre première playlist de radios, par exemple « Trajet », « Jazz » ou « Info du matin ».' }));
  });
}
function newRadioListSheet() {
  openSheet('Nouvelle playlist de radios', body => {
    const name = h('input', { class: 'field', type: 'text', placeholder: 'Nom de la playlist', 'aria-label': 'Nom de la playlist de radios', maxlength: '60' });
    const create = async () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      const l = await createRadioList(n, []);
      V.radioSel = l.id;
      store.set('radioSel', l.id);
      await closeSheet();
      render();
    };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') create(); });
    body.append(name,
      h('p', { class: 'note', text: 'Ajoutez ensuite des radios avec le bouton ⋯ de chaque radio.' }),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', type: 'button', onclick: create, text: 'Créer la playlist' })));
    setTimeout(() => name.focus(), 60);
  });
}
function radioListMenu(l) {
  openSheet(l.name, body => {
    body.append(menu([
      l.stations.length && { icon: 'play', label: 'Lire la playlist', run: () => { closeSheet(); playRadio(l.stations[0], { type: 'list', id: l.id }); } },
      { icon: 'edit', label: 'Renommer', run: () => renameRadioListSheet(l) },
      l.stations.length > 1 && { icon: 'sort', label: 'Changer l’ordre des radios', run: async () => { V.radioReorder = l.id; await closeSheet(); render(); } },
      { icon: 'trash', label: 'Supprimer la playlist', confirm: 'Confirmer la suppression', danger: true, run: async () => {
        await db.del('radiolists', l.id).catch(() => {});
        L.radioLists.delete(l.id);
        if (V.radioSel === l.id) { V.radioSel = 'fav'; store.set('radioSel', 'fav'); }
        if (P.radioCtx.type === 'list' && P.radioCtx.id === l.id) P.radioCtx = { type: 'fav' };
        await closeSheet();
        render();
        updateNP();
        updateControls();
        toast('Playlist supprimée');
      } }
    ]));
  });
}
function renameRadioListSheet(l) {
  openSheet('Renommer la playlist', body => {
    const name = h('input', { class: 'field', type: 'text', value: l.name, 'aria-label': 'Nom de la playlist de radios', maxlength: '60' });
    const save = async () => { const n = name.value.trim(); if (!n) return; l.name = n; l.updatedAt = Date.now(); await db.put('radiolists', l); await closeSheet(); render(); updateNP(); };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    body.append(name, h('div', { class: 'btn-row', style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: save, text: 'Renommer' })));
  });
}
async function createRadioList(name, stations) {
  const l = { id: uid('rl'), name, stations: stations.map(stationCopy), createdAt: Date.now(), updatedAt: Date.now() };
  L.radioLists.set(l.id, l);
  await db.put('radiolists', l);
  return l;
}
async function addToRadioList(id, st) {
  const l = L.radioLists.get(id);
  if (!l || l.stations.some(s => s.id === st.id)) return false;
  l.stations.push(stationCopy(st));
  l.updatedAt = Date.now();
  await db.put('radiolists', l);
  updateControls();
  return true;
}
async function removeFromRadioList(id, stId) {
  const l = L.radioLists.get(id);
  if (!l) return;
  l.stations = l.stations.filter(s => s.id !== stId);
  l.updatedAt = Date.now();
  await db.put('radiolists', l);
  if (V.tab === 'radios') render();
  updateNP();
  updateControls();
}
async function moveInRadioList(l, i, dir) {
  const j = i + dir;
  if (j < 0 || j >= l.stations.length) return;
  [l.stations[i], l.stations[j]] = [l.stations[j], l.stations[i]];
  l.updatedAt = Date.now();
  await db.put('radiolists', l);
  render();
}
async function toggleRadioFav(st) {
  if (L.radios.has(st.id)) { L.radios.delete(st.id); await db.del('radios', st.id); toast('Retirée des favorites'); }
  else { const r = Object.assign(stationCopy(st), { addedAt: Date.now() }); L.radios.set(r.id, r); await db.put('radios', r); toast('Ajoutée aux favorites'); }
  if (V.tab === 'radios') render();
  updateNP();
  updateControls();
}
function addRadioSheet() {
  openSheet('Ajouter une radio', body => {
    const name = h('input', { class: 'field', id: 'rn', type: 'text', placeholder: 'Ma radio', maxlength: '60' });
    const url = h('input', { class: 'field', id: 'ru', type: 'url', placeholder: 'https://…', inputmode: 'url', autocomplete: 'off' });
    const go2 = async () => {
      const u = url.value.trim();
      if (!/^https:\/\/\S+$/i.test(u)) { toast('L’adresse doit commencer par https://'); url.focus(); return; }
      const st = { id: uid('r'), uuid: null, name: name.value.trim() || 'Ma radio', url: u, favicon: '', tags: [], country: '', codec: '', bitrate: 0, addedAt: Date.now() };
      L.radios.set(st.id, st);
      await db.put('radios', st);
      await closeSheet();
      render();
      playRadio(st, { type: 'fav' });
    };
    body.append(h('label', { class: 'lbl', for: 'rn', text: 'Nom' }), name, h('label', { class: 'lbl', for: 'ru', text: 'Adresse du flux' }), url,
      h('p', { class: 'note', text: 'L’adresse du flux audio se trouve souvent sur le site de la radio (lien « écouter », fichier .m3u ou .pls). Elle doit commencer par https://. La radio est ajoutée à vos favorites.' }),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', type: 'button', onclick: go2, text: 'Ajouter et écouter' })));
  });
}

// ---------- Contexte de lecture des radios (pour « précédente / suivante »)
function radioCtxStations(ctx) {
  if (ctx.type === 'list') { const l = L.radioLists.get(ctx.id); return l ? l.stations : []; }
  if (ctx.type === 'search') return P.radioSnap;
  return favRadios();
}
// Liste dans laquelle on zappe : celle d’où la radio a été lancée, sinon les favorites.
function radioStepInfo() {
  if (!P.radio) return null;
  for (const ctx of [P.radioCtx, { type: 'fav' }]) {
    const list = radioCtxStations(ctx);
    if (list.length > 1 && list.some(r => r.id === P.radio.id)) return { ctx, list };
  }
  return null;
}
function radioCtxLabel() {
  const c = P.radioCtx;
  const inCtx = P.radio && radioCtxStations(c).some(r => r.id === P.radio.id);
  if (inCtx && c.type === 'list') return 'Playlist radio : ' + L.radioLists.get(c.id).name;
  if (inCtx && c.type === 'search') return 'Radio, résultats de recherche';
  if (P.radio && L.radios.has(P.radio.id)) return 'Radios favorites';
  return 'Radio';
}
async function playRadio(st, ctx) {
  const ready = engine.resume();
  if (P.source === 'local') {
    if (P.transitioning) finishTransition();
    for (const d of engine.decks) d.el.pause();
    flushMeter();
    saveStatePos();
  }
  if (ctx && ctx !== P.radioCtx) {
    if (ctx.type === 'search') P.radioSnap = (RS.results || []).slice();   // instantané des résultats affichés
    P.radioCtx = ctx.type === 'list' ? { type: 'list', id: ctx.id } : { type: ctx.type };
  }
  P.source = 'radio';
  P.radio = st;
  tvPauseForAudio();
  applyRadioPractice();
  P.radioRetries = 0;
  P.radioState = 'Connexion…';
  if (RNP.id !== st.id) rnpReset(st);
  setPlaying(false);
  updateAll();
  await ready;
  startRadioEl(engine.ctx ? 'cors' : 'plain');
  saveState();
  if (st.uuid) rbGet('/json/url/' + encodeURIComponent(st.uuid)).catch(() => {});
}
let savedLocalPos = 0;
function saveStatePos() { savedLocalPos = engine.active.el.currentTime || 0; }
function startRadioEl(mode) {
  P.radioMode = mode;
  updateBadges();
  if (sheet.kind === 'guitar') buildGuitar($('#sheetBody'));
  const a = engine.radioEl, b = engine.radioPlain;
  a.pause(); b.pause();
  const el = mode === 'cors' ? a : b, other = mode === 'cors' ? b : a;
  other.removeAttribute('src');
  other.load();
  el.src = P.radio.url;
  el.play().catch(e => { if (e && e.name === 'NotAllowedError') { P.radioState = 'Touchez Lecture pour démarrer'; updateMini(); updateNP(); } });
}
function stopRadio() {
  for (const el of [engine.radioEl, engine.radioPlain]) { el.pause(); el.removeAttribute('src'); el.load(); }
  P.radioState = '';
}
function radioStep(dir) {
  const info = radioStepInfo();
  if (!info) return;
  const i = info.list.findIndex(r => r.id === P.radio.id);
  playRadio(info.list[(i + dir + info.list.length) % info.list.length], info.ctx);
}
for (const [el, mode] of [[engine.radioEl, 'cors'], [engine.radioPlain, 'plain']]) {
  el.addEventListener('playing', () => { if (P.source === 'radio' && P.radioMode === mode) { P.radioState = ''; P.radioRetries = 0; setPlaying(true); updateMini(); updateNP(); markPlaying(); rnpStart(RNP.raw ? 4000 : 1200); } });
  el.addEventListener('waiting', () => { if (P.source === 'radio' && P.radioMode === mode && P.playing) { P.radioState = 'Mise en mémoire…'; updateMini(); updateNP(); } });
  el.addEventListener('pause', () => { if (P.source === 'radio' && P.radioMode === mode && P.playing && el.getAttribute('src')) setPlaying(false); });
  el.addEventListener('error', () => {
    if (P.source !== 'radio' || P.radioMode !== mode || !el.getAttribute('src')) return;
    if (mode === 'cors') { startRadioEl('plain'); return; }
    if (P.radioRetries < 2) { P.radioRetries++; P.radioState = 'Nouvelle tentative…'; updateMini(); updateNP(); setTimeout(() => { if (P.source === 'radio' && P.radioMode === 'plain') startRadioEl('plain'); }, 2500); return; }
    P.radioState = 'Cette radio ne répond pas';
    setPlaying(false);
    updateMini(); updateNP();
    toast('Cette radio ne répond pas. Essayez-en une autre.', 4000);
  });
}

// ============================================================ Radio : titre en cours et infos de la station
// Beaucoup de radios (serveurs Icecast) publient le titre diffusé : dans leur page d’état (status-json.xsl)
// ou dans le flux lui-même (métadonnées ICY). L’appli les lit quand le serveur l’autorise.
const RNP = {
  id: null, raw: '', artist: '', title: '', state: '', history: [], timer: null, busy: false, fails: 0,
  how: new Map(), info: null, details: new Map(), ly: { key: '', status: '', text: '' }
};
function rnpReset(st) {
  RNP.id = st ? st.id : null;
  RNP.raw = RNP.artist = RNP.title = '';
  RNP.state = st ? 'cherche' : '';
  RNP.history = [];
  RNP.info = null;
  RNP.fails = 0;
  RNP.ly = { key: '', status: '', text: '' };
}
const rnpSong = () => (P.source === 'radio' && P.radio && RNP.id === P.radio.id && RNP.raw ? RNP : null);
function rnpLine() { const s = rnpSong(); return s ? (s.artist ? s.artist + ' – ' + s.title : s.title) : ''; }
function rnpStart(delay = 1500) {
  clearTimeout(RNP.timer);
  if (P.source !== 'radio' || !P.radio) return;
  if (RNP.id !== P.radio.id) rnpReset(P.radio);
  RNP.timer = setTimeout(rnpTick, delay);
}
async function rnpTick() {
  clearTimeout(RNP.timer);
  const st = P.radio;
  if (P.source !== 'radio' || !st) return;
  if (RNP.id !== st.id) rnpReset(st);
  if (RNP.how.get(st.id) === 'none') { RNP.state = 'aucun'; return; }
  if (!P.playing || RNP.busy) { RNP.timer = setTimeout(rnpTick, 15000); return; }
  RNP.busy = true;
  let res = null;
  try { res = await rnpFetch(st); } catch (e) { res = null; }
  RNP.busy = false;
  if (P.radio !== st || P.source !== 'radio') return;
  if (res) { RNP.fails = 0; rnpApply(res); }
  else if (++RNP.fails >= 2 && !RNP.how.get(st.id)) { RNP.how.set(st.id, 'none'); RNP.state = 'aucun'; rnpRefresh(); return; }
  const icy = RNP.how.get(st.id) === 'icy';
  RNP.timer = setTimeout(rnpTick, (document.hidden ? 2 : 1) * (icy ? 30000 : 20000));
}
async function rnpFetch(st) {
  const how = RNP.how.get(st.id);
  if (how !== 'icy') {
    const r = await rnpStats(st).catch(() => null);
    if (r) { RNP.how.set(st.id, 'stats'); return r; }
    if (how === 'stats') return null;
  }
  const r = await rnpIcy(st).catch(() => null);
  if (r) { RNP.how.set(st.id, 'icy'); return r; }
  return null;
}
// Page d’état Icecast : titre, description, genre, nombre d’auditeurs
async function rnpStats(st) {
  const u = new URL(st.url);
  if (u.protocol !== 'https:') return null;
  const r = await fetch(u.origin + '/status-json.xsl', { signal: AbortSignal.timeout(8000), cache: 'no-store' });
  if (!r.ok) return null;
  const txt = await r.text();
  let j;
  try { j = JSON.parse(txt); } catch (e) { j = JSON.parse(txt.replace(/[\u0000-\u001f]/g, ' ').replace(/"title":\s*-\s*([,}])/g, '"title":""$1')); }
  let src = j && j.icestats && j.icestats.source;
  if (!src) return null;
  src = Array.isArray(src) ? src : [src];
  const path = u.pathname.replace(/\/+$/, '');
  const pathOf = s => { try { return new URL(s.listenurl).pathname.replace(/\/+$/, ''); } catch (e) { return ''; } };
  const pick = src.find(s => pathOf(s) === path) || (src.length === 1 ? src[0] : null);
  if (!pick) return null;
  const t = pick.title != null ? String(pick.title) : String(pick.yp_currently_playing || '');
  const raw = pick.artist && t && !t.includes(String(pick.artist)) ? pick.artist + ' - ' + t : t;
  return {
    raw, via: 'Icecast',
    info: { desc: String(pick.server_description || ''), genre: String(pick.genre || ''), listeners: Number.isFinite(+pick.listeners) ? +pick.listeners : null, name: String(pick.server_name || '') }
  };
}
// Métadonnées ICY : le serveur glisse « StreamTitle='…'; » dans le flux, tous les icy-metaint octets
function icyDecode(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { return new TextDecoder('iso-8859-1').decode(bytes); }
}
function icyTitleIn(bytes) {
  const s = new TextDecoder('iso-8859-1').decode(bytes);
  const i = s.indexOf("StreamTitle='");
  if (i < 0) return null;
  const start = i + 13, end = s.indexOf("';", start);
  if (end < 0) return null;
  return icyDecode(bytes.subarray(start, end));
}
async function rnpIcy(st) {
  if (!/^https:\/\//i.test(st.url) || /\.m3u8(\?|$)/i.test(st.url)) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(st.url, { headers: { 'Icy-MetaData': '1' }, signal: ctl.signal, cache: 'no-store' });
    if (!r.ok || !r.body) return null;
    const mi = parseInt(r.headers.get('icy-metaint'), 10);
    const known = Number.isFinite(mi) && mi > 0;
    const limit = known ? mi + 1 + 255 * 16 : 160 * 1024;
    const reader = r.body.getReader();
    let buf = new Uint8Array(0);
    while (buf.length < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      const nb = new Uint8Array(buf.length + value.length);
      nb.set(buf); nb.set(value, buf.length);
      buf = nb;
      if (known && buf.length > mi) {
        const len = buf[mi] * 16;
        if (buf.length >= mi + 1 + len) {
          if (!len) return { raw: '', via: 'ICY' };
          const t = icyTitleIn(buf.subarray(mi + 1, mi + 1 + len));
          return t == null ? null : { raw: t, via: 'ICY' };
        }
      } else if (!known) {
        const t = icyTitleIn(buf);
        if (t != null) return { raw: t, via: 'ICY' };
      }
    }
    return null;
  } finally { clearTimeout(timer); ctl.abort(); }
}
function rnpApply(res) {
  const st = P.radio;
  if (res.info) RNP.info = res.info;
  let raw = String(res.raw || '').replace(/\s+/g, ' ').trim();
  const low = raw.toLowerCase();
  // titres vides ou qui ne disent rien (nom de la radio, « - », « unknown »…)
  if (!raw || /^[-–—_.\s]*$/.test(raw) || low === String(st.name).toLowerCase() || (RNP.info && low === RNP.info.name.toLowerCase()) || /^(unknown|inconnu|untitled|n\/a|null|live|en direct|-\s*-?)$/i.test(raw)) raw = '';
  RNP.state = raw ? 'ok' : 'vide';
  if (raw === RNP.raw) { rnpRefresh(); return; }
  RNP.raw = raw;
  const m = raw.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  RNP.artist = m ? m[1].trim() : '';
  RNP.title = m ? m[2].trim() : raw;
  if (raw) {
    RNP.history.unshift({ raw, at: Date.now() });
    if (RNP.history.length > 40) RNP.history.length = 40;
  }
  rnpRefresh(true);
}
function rnpRefresh(changed) {
  updateMini();
  updateNP();
  if (changed) updateMediaSession();
  if (changed && np.showLyrics && P.source === 'radio') renderLyrics();
  if (sheet.kind === 'radioinfo') buildRadioInfo($('#sheetBody'));
}
// ---------- Fiche de la radio
async function radioDetails(st) {
  if (!st.uuid) return null;
  if (RNP.details.has(st.uuid)) return RNP.details.get(st.uuid);
  const r = await rbGet('/json/stations/byuuid/' + encodeURIComponent(st.uuid)).catch(() => null);
  const d = Array.isArray(r) && r[0] ? r[0] : null;
  RNP.details.set(st.uuid, d);
  return d;
}
let langNames = null;
try { langNames = new Intl.DisplayNames(['fr'], { type: 'language' }); } catch (e) { /* noms d’origine */ }
const langName = code => { try { const n = langNames && langNames.of(code); return n && n !== code ? n : ''; } catch (e) { return ''; } };
const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
function radioInfoSheet() {
  if (P.source !== 'radio' || !P.radio) return;
  openSheet(P.radio.name, body => buildRadioInfo(body), { kind: 'radioinfo' });
}
function buildRadioInfo(body) {
  const st = P.radio;
  if (!st) return;
  const scroll = body.scrollTop;
  body.textContent = '';
  const s = rnpSong();
  const now = h('section', { class: 'block' }, h('h3', {}, 'En ce moment'));
  if (s) {
    now.append(h('p', { class: 'rnp-now' }, s.artist ? h('b', { text: s.title }) : h('b', { text: s.raw }), s.artist ? h('span', { text: s.artist }) : null));
    const q = encodeURIComponent(s.raw);
    now.append(h('div', { class: 'btn-row' },
      s.artist ? h('button', { class: 'btn small', type: 'button', onclick: async () => { await closeSheet(); toggleLyrics(true); } }, icon('lyrics'), 'Paroles') : null,
      h('a', { class: 'btn small ghost', href: 'https://www.youtube.com/results?search_query=' + q, target: '_blank', rel: 'noopener' }, icon('external'), 'Chercher ce titre')));
  } else {
    const msg = RNP.state === 'aucun' ? 'Cette radio ne publie pas le titre en cours (ou ne laisse pas l’appli le lire).'
      : RNP.state === 'vide' ? 'La radio n’indique pas de titre pour le moment (émission, publicité ou flash info).'
      : P.playing ? 'Recherche du titre en cours…' : 'Lancez la radio pour voir le titre en cours.';
    now.append(h('p', { class: 'hint', text: msg }));
  }
  body.append(now);
  if (RNP.history.length > (s ? 1 : 0)) {
    const past = RNP.history.slice(s ? 1 : 0, 25);
    body.append(h('section', { class: 'block' }, h('h3', {}, 'Déjà diffusés'),
      h('ul', { class: 'rnp-hist' }, past.map(x => h('li', {}, h('time', { text: hm(x.at) }), h('span', { text: x.raw })))),
      h('p', { class: 'hint', text: 'Titres entendus depuis que vous écoutez cette radio.' })));
  }
  const box = h('section', { class: 'block' }, h('h3', {}, 'La radio'));
  const dl = h('dl', { class: 'facts' });
  const fact = (k, v) => { if (v) dl.append(h('dt', { text: k }), h('dd', { text: String(v) })); };
  box.append(dl);
  const fill = d => {
    dl.textContent = '';
    fact('Pays', st.country ? countryName(st.country) : '');
    const langs = d && d.languagecodes ? d.languagecodes.split(',').map(x => langName(x.trim())).filter(Boolean) : [];
    fact('Langue', langs.join(', ') || (d && d.language) || '');
    const tags = (d && d.tags ? d.tags.split(',') : st.tags || []).map(x => x.trim()).filter(Boolean).slice(0, 6);
    fact('Genres', tags.join(', '));
    fact('Qualité', [st.codec, st.bitrate ? st.bitrate + ' kbit/s' : ''].filter(Boolean).join(', '));
    if (RNP.info && RNP.info.listeners != null) fact('Auditeurs', nf.format(RNP.info.listeners) + ' en ce moment sur ce flux');
    if (d && d.votes) fact('Votes', nf.format(d.votes) + ' sur Radio Browser');
    if (RNP.info && RNP.info.desc && RNP.info.desc !== st.name) fact('Description', RNP.info.desc);
    links.textContent = '';
    const home = d && /^https?:\/\//i.test(d.homepage || '') ? d.homepage : '';
    if (home) links.append(h('a', { class: 'btn small', href: home.replace(/^http:/i, 'https:'), target: '_blank', rel: 'noopener' }, icon('external'), 'Site de la radio'));
    note.textContent = home ? 'La grille des programmes et les émissions se trouvent sur le site de la radio : aucun annuaire libre ne les publie.' : 'Aucun annuaire libre ne publie la grille des programmes des radios.';
  };
  const links = h('div', { class: 'btn-row' }), note = h('p', { class: 'hint' });
  box.append(links, note);
  body.append(box);
  fill(st.uuid && RNP.details.has(st.uuid) ? RNP.details.get(st.uuid) : null);
  if (st.uuid && !RNP.details.has(st.uuid)) radioDetails(st).then(d => { if (d && dl.isConnected && P.radio === st) fill(d); });
  body.scrollTop = scroll;
}
// ---------- Paroles du titre diffusé (texte simple : la position dans le morceau n’est pas connue)
function renderRadioLyrics(box, empty) {
  const s = rnpSong();
  if (!s) { empty(RNP.state === 'aucun' ? 'Cette radio ne publie pas le titre en cours : impossible de chercher les paroles.' : 'Le titre en cours n’est pas encore connu.'); return; }
  if (!s.artist) { empty('La radio n’indique pas l’artiste de « ' + s.raw + ' » : impossible de chercher les paroles.'); return; }
  const ly = RNP.ly;
  if (ly.key !== s.raw) {
    RNP.ly = { key: s.raw, status: 'searching', text: '' };
    const key = s.raw;
    lrclib({ title: s.title, artist: s.artist }).then(res => {
      if (RNP.ly.key !== key) return;
      const plain = res && (res.plainLyrics || (res.syncedLyrics ? String(res.syncedLyrics).replace(/^\s*\[[^\]]*\]\s?/gm, '') : ''));
      RNP.ly.status = res && res.instrumental ? 'instrumental' : plain ? 'ok' : 'none';
      RNP.ly.text = plain || '';
    }).catch(() => { if (RNP.ly.key === key) RNP.ly.status = 'error'; })
      .finally(() => { if (RNP.ly.key === key && np.showLyrics && P.source === 'radio') renderLyrics(); });
  }
  const st = RNP.ly.status;
  if (st === 'searching') { empty('Recherche des paroles de « ' + s.title + ' »…'); return; }
  if (st === 'instrumental') { empty('« ' + s.title + ' » est un titre instrumental.'); return; }
  if (st === 'error') { empty('Les paroles n’ont pas pu être cherchées (pas de connexion ?).'); return; }
  if (st !== 'ok') { empty('Pas de paroles trouvées pour « ' + s.title + ' » (' + s.artist + ').'); return; }
  box.classList.add('plain');
  box.append(h('p', { class: 'ly-radio-head' }, h('b', { text: s.title }), ' · ' + s.artist), h('p', { class: 'ly-plain', text: RNP.ly.text }));
}

// ============================================================ Réglages
function renderSettings(inner, title) {
  title.textContent = 'Réglages';
  const group = (name, ...rows) => h('section', { class: 'set-group' }, h('h2', { text: name }), rows.map(r => h('div', { class: 'set-row' }, r)));

  const xfOut = h('output', { text: S.crossfade + ' s' });
  const xfRange = h('input', { type: 'range', min: '1', max: '12', step: '1', value: String(S.crossfade), 'aria-label': 'Durée du fondu en secondes' });
  xfRange.addEventListener('input', () => { S.crossfade = +xfRange.value; xfOut.textContent = S.crossfade + ' s'; saveSettings(); });
  const xfBox = h('div', { hidden: S.transition !== 'crossfade' }, h('div', { class: 'lbl-line' }, h('b', { text: 'Durée du fondu' }), xfOut), xfRange);
  const trans = h('div', {},
    h('div', { class: 'lbl-line' }, h('b', { text: 'Enchaînement des titres' })),
    h('small', { class: 'hint', text: '« Sans blanc » prépare le titre suivant et le lance juste à la fin du précédent, pour les albums en continu (live, mix).' }),
    chipGroup([['normal', 'Normal'], ['gapless', 'Sans blanc'], ['crossfade', 'Fondu enchaîné']], S.transition, v => { S.transition = v; xfBox.hidden = v !== 'crossfade'; saveSettings(); if (v === 'normal' && engine.other.trackId && !P.transitioning) engine.unload(1 - engine.cur); preloadNext(); }, 'Enchaînement'),
    xfBox);

  inner.append(group('Lecture',
    trans,
    switchRow('Volume homogène', 'Égalise le volume d’un titre à l’autre. Utilise les infos ReplayGain des fichiers quand elles existent, sinon mesure chaque titre pendant sa première écoute.', S.normalize, v => {
      S.normalize = v; saveSettings();
      if (P.source === 'local' && curTrack()) engine.setDeckGain(engine.cur, dbToGain(gainDbFor(curTrack())), 0.3);
    }),
    switchRow('Compresseur doux', 'Resserre l’écart entre passages forts et faibles : utile en voiture ou le soir.', S.comp, v => { S.comp = v; engine.setCompressor(v); saveSettings(); }),
    switchRow('Reprendre là où je m’étais arrêté', 'Au lancement, retrouve le dernier titre à la même position.', S.resume, v => { S.resume = v; saveSettings(); })));

  inner.append(group('Paroles',
    switchRow('Chercher les paroles automatiquement', 'Envoie le titre et l’artiste à lrclib.net, un service libre de paroles synchronisées, quand un titre n’a pas encore de paroles.', S.autoLyrics, v => { S.autoLyrics = v; saveSettings(); })));

  inner.append(group('Apparence',
    h('div', {}, h('div', { class: 'lbl-line' }, h('b', { text: 'Thème' })),
      chipGroup([['auto', 'Comme le téléphone'], ['light', 'Clair'], ['dark', 'Sombre']], S.theme, v => { S.theme = v; saveSettings(); applyTheme(); npShownId = null; updateNP(); }, 'Thème'))));

  const used = h('span', { text: '…' });
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then(e => {
      const mo = v => (v >= 1e9 ? (v / 1e9).toFixed(1).replace('.', ',') + ' Go' : Math.round(v / 1e6) + ' Mo');
      used.textContent = mo(e.usage || 0) + (e.quota ? ' sur ' + mo(e.quota) + ' possibles' : '');
    }).catch(() => { used.textContent = 'inconnu'; });
  }
  inner.append(group('Bibliothèque',
    h('div', {}, h('div', { class: 'kv' }, h('span', { text: 'Titres' }), h('b', { text: nf.format(L.tracks.size) })),
      h('div', { class: 'kv' }, h('span', { text: 'Albums' }), h('b', { text: nf.format(L.albums.length) })),
      h('div', { class: 'kv' }, h('span', { text: 'Espace utilisé' }), used)),
    h('div', { class: 'btn-row', style: 'padding:12px 0' },
      h('button', { class: 'btn primary', type: 'button', onclick: pickFiles }, icon('import'), 'Importer de la musique'),
      confirmButton('Tout effacer', 'Confirmer : tout effacer', eraseAll))));

  inner.append(group('Sauvegarde',
    h('div', {}, h('small', { class: 'hint', style: 'margin-top:8px', text: 'Playlists, favoris, radios, réglages et sections de travail, dans un petit fichier. Les fichiers audio ne sont pas inclus : réimportez-les avant de restaurer.' }),
      h('div', { class: 'btn-row', style: 'padding:4px 0 12px' },
        h('button', { class: 'btn', type: 'button', onclick: exportBackup }, icon('export'), 'Exporter'),
        h('button', { class: 'btn', type: 'button', onclick: () => { const inp = $('#jsonIn'); inp.value = ''; inp.click(); } }, icon('import'), 'Restaurer')))));

  inner.append(group('À propos',
    h('div', {}, h('small', { class: 'hint', style: 'margin-top:8px', text: 'Médiator, ' + APP_VERSION + '. Paroles en ligne : LRCLIB. Annuaire des radios : Radio Browser. Annuaire et infos des chaînes de télévision : iptv-org. Programmes TV : Guide TV ouvert (AGENCE-BUZZLE/epg, sources libres xmltvfr.fr, epgshare01…). Lecture vidéo : hls.js (licence Apache 2.0). Police : Bricolage Grotesque (licence libre OFL).' }))));
}
async function eraseAll() {
  pause();
  engine.unload(0); engine.unload(1);
  stopRadio();
  try { (await db.open()).close(); } catch (e) { /* base déjà fermée */ }
  db.h = null;
  await new Promise(r => { const q = indexedDB.deleteDatabase('mediator'); q.onsuccess = q.onerror = q.onblocked = () => r(); });
  for (const k of ['settings', 'player']) { try { localStorage.removeItem('med.' + k); } catch (e) { /* rien */ } }
  location.reload();
}

// ============================================================ Télévision
// Annuaire : iptv-org, une liste libre et collaborative de liens publics vers des chaînes en direct,
// classée par pays. Seules les adresses sécurisées (https) sont gardées, les autres ne peuvent pas être lues.
const TV_BASE = 'https://iptv-org.github.io/iptv/countries/';
const TV_CODES = ('ad ae af ag al am ao ar at au aw az ba bb bd be bf bg bh bi bj bn bo bq br bs by bz ca cd cg ch ci cl cm cn co cr cu cv cw cy cz de dk do dz ec ee eg eh er es et fi fj fr ge gf gg gh gm gn gp gq gr gt gu gy hk hn hr ht hu id ie il in int iq ir is it jm jo jp ke kg kh km kn kp kr kw kz la lb lc li lk lt lu lv ly ma mc md me mg mk ml mm mn mo mq mr mt mu mv mw mx my mz na nc ne ng ni nl no np nz om pa pe pf pg ph pk pl pr ps pt py qa re ro rs ru rw sa sd se sg si sk sl sm sn so sr sv sx sy td tg th tj tm tn tr tt tw tz ua ug uk us uy uz va vc ve vg vn ws xk ye za zw').split(' ');
const TV_CATS = {
  General: 'Généralistes', News: 'Info', Entertainment: 'Divertissement', Movies: 'Films', Series: 'Séries', Kids: 'Jeunesse',
  Animation: 'Animation', Music: 'Musique', Sports: 'Sport', Documentary: 'Documentaires', Culture: 'Culture', Comedy: 'Humour',
  Lifestyle: 'Art de vivre', Cooking: 'Cuisine', Travel: 'Voyage', Outdoor: 'Nature', Science: 'Sciences', Education: 'Éducation',
  Business: 'Économie', Classic: 'Classiques', Family: 'Famille', Religious: 'Religion', Legislative: 'Parlement', Public: 'Service public',
  Weather: 'Météo', Auto: 'Auto', Relax: 'Détente', Shop: 'Téléachat', Interactive: 'Interactif', Undefined: 'Autres'
};
const TV_PAGE = 60;
const tvCode = c => { c = String(c || '').toLowerCase(); return c === 'gb' ? 'uk' : c; };
function tvCountryName(code) {
  if (code === 'int') return 'Chaînes internationales';
  return countryName(code === 'uk' ? 'GB' : code.toUpperCase());
}
const TVS = {
  country: store.get('tvCountry', null), cat: '', q: '', lists: new Map(), loading: false, error: '', shown: TV_PAGE, box: null, seq: 0,
  favs: store.get('tvFavs', []), playlists: store.get('tvPlaylists', []), sel: store.get('tvSel', 'fav'), reorder: null,
  cur: null, list: [], urlIdx: 0, refreshed: false, mode: '', hls: null, hlsTried: false, started: false, timer: null, open: false, runSeq: 0
};
if (!TVS.country || !TV_CODES.includes(TVS.country)) TVS.country = TV_CODES.includes(tvCode(RS.country)) ? tvCode(RS.country) : 'fr';

// Lecture du format M3U : une ligne #EXTINF (logo, catégories, nom) puis l’adresse du flux.
function parseM3U(text, code) {
  const out = new Map();
  let info = null, needsRef = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) { info = line; needsRef = /http-referrer="[^"]+"/i.test(line); continue; }
    if (line.startsWith('#EXTVLCOPT:')) { if (/^#EXTVLCOPT:http-referrer=\S/i.test(line)) needsRef = true; continue; }
    if (line.startsWith('#')) continue;
    if (!info) continue;
    const ext = info; info = null;
    // Les adresses http et celles qui exigent un site d’origine précis ne peuvent pas être lues ici.
    if (!/^https:\/\//i.test(line) || /[\[\]{}\s]/.test(line) || needsRef) continue;
    const attr = k => { const m = ext.match(new RegExp('\\b' + k + '="([^"]*)"', 'i')); return m ? m[1].trim() : ''; };
    const rawName = ext.replace(/^#EXTINF:-?\d+(\.\d+)?/, '').replace(/\s*[\w-]+="[^"]*"/g, '').replace(/^\s*,/, '').trim();
    const quality = (rawName.match(/\((\d{3,4})[pi]\)/i) || [])[1] || '';
    const name = rawName.replace(/\s*\[[^\]]*\]/g, '').replace(/\s*\(\d{3,4}[pi]\)/gi, '').trim();
    if (!name) continue;
    const tid = attr('tvg-id');
    const key = (tid || norm(name)) + '|' + code;
    const ch = out.get(key);
    if (ch) { if (!ch.urls.includes(line)) ch.urls.push(line); continue; }
    const cats = attr('group-title').split(';').map(s => s.trim()).filter(c => c && c !== 'Undefined');
    let logo = attr('tvg-logo');
    if (!/^https:\/\//i.test(logo)) logo = '';
    out.set(key, {
      id: 'tv:' + key, tid, name, logo, cats, urls: [line], country: code, quality: quality ? quality + 'p' : '',
      geo: /\[Geo-blocked\]/i.test(rawName), part: /\[Not 24\/7\]/i.test(rawName)
    });
  }
  return [...out.values()].sort((a, b) => collator.compare(a.name, b.name));
}
async function loadTvCountry(code) {
  if (TVS.lists.has(code)) return TVS.lists.get(code);
  const r = await fetch(TV_BASE + code + '.m3u', { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const list = parseM3U(await r.text(), code);
  TVS.lists.set(code, list);
  return list;
}
async function showTvCountry() {
  const seq = ++TVS.seq;
  TVS.shown = TV_PAGE;
  if (!TVS.lists.has(TVS.country)) {
    TVS.loading = true; TVS.error = '';
    renderTvResults();
    try { await loadTvCountry(TVS.country); }
    catch (e) { if (seq === TVS.seq) TVS.error = navigator.onLine === false ? 'Pas de connexion internet : la liste des chaînes ne peut pas être chargée.' : 'La liste des chaînes n’a pas pu être chargée. Réessayez dans un moment.'; }
    if (seq !== TVS.seq) return;
    TVS.loading = false;
  }
  renderTvResults();
}
function tvFiltered() {
  const list = TVS.lists.get(TVS.country) || [];
  const q = norm(TVS.q);
  return list.filter(c => (!TVS.cat || c.cats.includes(TVS.cat)) && (!q || norm(c.name).includes(q)));
}
const isTvFav = ch => TVS.favs.some(c => c.id === ch.id);
const tvCopy = ch => ch.official
  ? { id: ch.id, name: ch.name, official: true, url: ch.url, what: ch.what, country: ch.country, cats: [], urls: [] }
  : { id: ch.id, tid: ch.tid, name: ch.name, logo: ch.logo, cats: (ch.cats || []).slice(), urls: ch.urls.slice(), country: ch.country, quality: ch.quality, geo: !!ch.geo, part: !!ch.part };
// Raccourci vers un site officiel : il s’ouvre dans le navigateur (ou l’appli de la chaîne), pas dans le lecteur.
function tvOpenOfficial(ch) {
  if (P.playing) pause();
  window.open(ch.url, '_blank', 'noopener');
}
const tvPlayable = list => (list || []).filter(c => !c.official);
function toggleTvFav(ch) {
  const i = TVS.favs.findIndex(c => c.id === ch.id);
  if (i >= 0) { TVS.favs.splice(i, 1); toast('Retirée des chaînes favorites'); }
  else { TVS.favs.push(tvCopy(ch)); toast('Ajoutée aux chaînes favorites'); }
  store.set('tvFavs', TVS.favs);
  updateTvPlayer();
  if (V.tab === 'tv') render();
}
// ---------- Playlists de chaînes (même principe que les playlists de radios)
const saveTvPlaylists = () => store.set('tvPlaylists', TVS.playlists);
const tvPlaylist = id => TVS.playlists.find(l => l.id === id);
const tvPlaylistsSorted = () => TVS.playlists.slice().sort((a, b) => collator.compare(a.name, b.name));
function createTvList(name, items) {
  const l = { id: uid('tl'), name, items: items.map(tvCopy), createdAt: Date.now(), updatedAt: Date.now() };
  TVS.playlists.push(l);
  saveTvPlaylists();
  return l;
}
function addToTvList(id, ch) {
  const l = tvPlaylist(id);
  if (!l || l.items.some(c => c.id === ch.id)) return false;
  l.items.push(tvCopy(ch));
  l.updatedAt = Date.now();
  saveTvPlaylists();
  return true;
}
function removeFromTvList(id, chId) {
  const l = tvPlaylist(id);
  if (!l) return;
  l.items = l.items.filter(c => c.id !== chId);
  l.updatedAt = Date.now();
  saveTvPlaylists();
  if (V.tab === 'tv') render();
}
function moveInTvList(l, i, dir) {
  const j = i + dir;
  if (j < 0 || j >= l.items.length) return;
  [l.items[i], l.items[j]] = [l.items[j], l.items[i]];
  l.updatedAt = Date.now();
  saveTvPlaylists();
  render();
}
function tvMenu(ch, list, listId) {
  const fav = isTvFav(ch);
  openSheet(ch.name, body => {
    const sub = ch.official ? ch.what : [tvSub(ch), ch.country === 'int' ? '' : tvCountryName(ch.country)].filter(Boolean).join(', ');
    if (sub) body.append(h('p', { class: 'sheet-sub', text: sub }));
    body.append(menu([
      ch.official && { icon: 'external', label: 'Ouvrir le site officiel', run: async () => { tvOpenOfficial(ch); await closeSheet(); } },
      !ch.official && !TVS.open && { icon: 'play', label: 'Regarder', run: async () => { await closeSheet(); tvPlay(ch, list); } },
      { icon: 'guide', label: 'Programme et infos', run: () => tvInfoSheet(ch, list) },
      { icon: 'playlist', label: 'Ajouter à une playlist de chaînes', run: () => tvListPicker(ch) },
      listId && { icon: 'close', label: 'Retirer de cette playlist', run: async () => { await closeSheet(); removeFromTvList(listId, ch.id); } },
      { icon: fav ? 'star-fill' : 'star', label: fav ? 'Retirer des favorites' : 'Ajouter aux favorites', run: async () => { await closeSheet(); toggleTvFav(ch); } }
    ]));
  });
}
function tvListPicker(ch) {
  openSheet('Ajouter à une playlist de chaînes', body => {
    body.append(h('p', { class: 'sheet-sub', text: ch.name }));
    const name = h('input', { class: 'field', type: 'text', placeholder: 'Nouvelle playlist', 'aria-label': 'Nom de la nouvelle playlist de chaînes', maxlength: '60' });
    const create = async () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      createTvList(n, [ch]);
      toast('Playlist « ' + n + ' » créée');
      await closeSheet();
      if (V.tab === 'tv') render();
    };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') create(); });
    body.append(h('div', { class: 'inline-form', style: 'margin:0 0 10px' }, name, h('button', { class: 'btn primary', type: 'button', onclick: create, text: 'Créer' })));
    const lists = tvPlaylistsSorted();
    if (lists.length) {
      body.append(menu(lists.map(l => ({ icon: 'playlist', label: l.name, run: async () => {
        const ok = addToTvList(l.id, ch);
        toast(ok ? 'Ajoutée à « ' + l.name + ' »' : 'Déjà dans « ' + l.name + ' »');
        await closeSheet();
        if (V.tab === 'tv') render();
      } }))));
    } else body.append(h('p', { class: 'note', text: 'Donnez un nom à votre première playlist de chaînes, par exemple « Info », « Belgique » ou « Enfants ».' }));
  });
}
function newTvListSheet() {
  openSheet('Nouvelle playlist de chaînes', body => {
    const name = h('input', { class: 'field', type: 'text', placeholder: 'Nom de la playlist', 'aria-label': 'Nom de la playlist de chaînes', maxlength: '60' });
    const create = async () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      const l = createTvList(n, []);
      TVS.sel = l.id;
      store.set('tvSel', l.id);
      await closeSheet();
      render();
    };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') create(); });
    body.append(name,
      h('p', { class: 'note', text: 'Ajoutez ensuite des chaînes avec le bouton ⋯ de chaque chaîne.' }),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', type: 'button', onclick: create, text: 'Créer la playlist' })));
    setTimeout(() => name.focus(), 60);
  });
}
function tvListMenu(l) {
  openSheet(l.name, body => {
    body.append(menu([
      tvPlayable(l.items).length && { icon: 'play', label: 'Regarder la playlist', run: async () => { await closeSheet(); tvPlay(tvPlayable(l.items)[0], l.items); } },
      { icon: 'edit', label: 'Renommer', run: () => renameTvListSheet(l) },
      l.items.length > 1 && { icon: 'sort', label: 'Changer l’ordre des chaînes', run: async () => { TVS.reorder = l.id; await closeSheet(); render(); } },
      { icon: 'trash', label: 'Supprimer la playlist', confirm: 'Confirmer la suppression', danger: true, run: async () => {
        TVS.playlists = TVS.playlists.filter(x => x.id !== l.id);
        saveTvPlaylists();
        if (TVS.sel === l.id) { TVS.sel = 'fav'; store.set('tvSel', 'fav'); }
        await closeSheet();
        render();
        toast('Playlist supprimée');
      } }
    ]));
  });
}
function renameTvListSheet(l) {
  openSheet('Renommer la playlist', body => {
    const name = h('input', { class: 'field', type: 'text', value: l.name, 'aria-label': 'Nom de la playlist de chaînes', maxlength: '60' });
    const save = async () => { const n = name.value.trim(); if (!n) return; l.name = n; l.updatedAt = Date.now(); saveTvPlaylists(); await closeSheet(); render(); };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    body.append(name, h('div', { class: 'btn-row', style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: save, text: 'Renommer' })));
  });
}
function renderTvList(inner, l) {
  const n = l.items.length;
  inner.append(h('div', { class: 'stat-row' },
    h('p', { class: 'stat', text: count(n, 'chaîne', 'chaînes') }),
    h('div', { class: 'rl-actions' },
      h('button', { class: 'btn primary small', type: 'button', disabled: !tvPlayable(l.items).length, onclick: () => tvPlay(tvPlayable(l.items)[0], l.items) }, icon('play'), 'Regarder'),
      iconBtn('more', 'Options de la playlist ' + l.name, () => tvListMenu(l)))));
  if (!n) { inner.append(h('p', { class: 'note', text: 'Playlist vide. Ajoutez-y des chaînes avec le bouton ⋯ d’une chaîne (dans vos favorites ou dans la liste du pays), puis « Ajouter à une playlist de chaînes ».' })); return; }
  if (TVS.reorder === l.id) {
    inner.append(h('ul', { class: 'tracks' }, l.items.map((ch, i) => h('li', { class: 'qrow tvrow' },
      h('div', { class: 'trow-main', style: 'cursor:default' }, tvLogo(ch), h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: ch.name }))),
      iconBtn('up-arrow', 'Monter ' + ch.name, () => moveInTvList(l, i, -1), { disabled: i === 0 }),
      iconBtn('down-arrow', 'Descendre ' + ch.name, () => moveInTvList(l, i, 1), { disabled: i === n - 1 }),
      iconBtn('close', 'Retirer ' + ch.name, () => removeFromTvList(l.id, ch.id))))));
    inner.append(h('div', { class: 'btn-row', style: 'margin-top:10px' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { TVS.reorder = null; render(); } }, icon('check'), 'Terminé')));
    return;
  }
  inner.append(h('ul', { class: 'tracks' }, l.items.map(ch => tvRow(ch, l.items, l.id))));
}
// Chaînes absentes de l’annuaire : leur diffuseur les réserve à son propre site ou à son appli.
const TV_OFFICIAL = [
  { id: 'off:arte', official: true, country: 'fr', name: 'Arte', what: 'Direct gratuit, sans compte, sur le site d’Arte (ou dans l’appli ARTE TV).', url: 'https://www.arte.tv/fr/direct/', keys: ['arte'], cats: [], urls: [], guide: [{ name: 'Arte', id: 'Arte.fr' }] },
  { id: 'off:auvio', official: true, country: 'be', name: 'RTBF Auvio : La Une, Tipik, La Trois', what: 'Direct sur Auvio, avec un compte gratuit ; certains programmes sont réservés à la Belgique.', url: 'https://auvio.rtbf.be/direct', keys: ['rtbf', 'auvio', 'la une', 'tipik', 'la trois'], cats: [], urls: [], guide: [{ name: 'La Une', id: 'LaUne.be' }, { name: 'Tipik', id: 'LaDeux.be' }, { name: 'La Trois', id: 'LaTrois.be' }] }
];
function tvLogo(ch) {
  const box = h('span', { class: 'rlogo', 'aria-hidden': 'true' });
  box.textContent = initialOf(ch.name);
  box.style.background = phStyle(ch.name);
  if (ch.logo) {
    const img = new Image();
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.loading = 'lazy';
    img.onerror = () => img.remove();
    img.src = ch.logo;
    box.append(img);
  }
  return box;
}
const tvSub = ch => [ch.cats.map(c => TV_CATS[c] || c).join(', '), ch.quality].filter(Boolean).join(', ');
function tvRow(ch, list, listId) {
  const fav = isTvFav(ch);
  const tags = [ch.geo && 'Limitée à son pays', ch.part && 'Pas en continu'].filter(Boolean);
  const main = ch.official
    ? h('a', { class: 'trow-main', href: ch.url, target: '_blank', rel: 'noopener', onclick: () => { if (P.playing) pause(); } }, tvLogo(ch),
        h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: ch.name }), h('span', { class: 'tsub', text: ch.what })),
        h('span', { class: 'tdur', title: 'S’ouvre sur le site officiel' }, icon('external')))
    : h('button', { class: 'trow-main', type: 'button', onclick: () => tvPlay(ch, list) }, tvLogo(ch),
        h('span', { class: 'ttext' }, h('span', { class: 'ttitle', text: ch.name }),
          h('span', { class: 'tsub', text: [tvSub(ch), listId || list === TVS.favs || tvOrigin(ch) !== TVS.country ? tvOriginLabel(ch) : ''].filter(Boolean).join(' · ') || tvOriginLabel(ch) }),
          tags.length ? h('span', { class: 'tv-tags' }, tags.map(t => h('span', { class: 'tv-tag', text: t }))) : null),
        h('span', { class: 'tdur' }));
  return h('li', { class: 'rrow tvrow' + (ch.official ? ' official' : '') + (TVS.open && TVS.cur && TVS.cur.id === ch.id ? ' playing' : '') },
    main,
    h('button', { class: 'icon-btn fav', type: 'button', 'aria-pressed': String(fav), 'aria-label': fav ? 'Retirer ' + ch.name + ' des chaînes favorites' : 'Ajouter ' + ch.name + ' aux chaînes favorites', onclick: () => toggleTvFav(ch) }, icon(fav ? 'star-fill' : 'star')),
    iconBtn('more', 'Options pour ' + ch.name, () => tvMenu(ch, list, listId), { class: 'icon-btn rmore' }));
}
function fillTvCountrySelect(sel) {
  const opt = c => h('option', { value: c }, tvCountryName(c));
  const franco = ['fr', 'be', 'ch', 'ca', 'lu', 'mc'];
  const others = TV_CODES.filter(c => c !== 'int' && !franco.includes(c)).sort((a, b) => collator.compare(tvCountryName(a), tvCountryName(b)));
  sel.append(h('optgroup', { label: 'Pays francophones' }, franco.map(opt)),
    h('optgroup', { label: 'Monde' }, opt('int')),
    h('optgroup', { label: 'Autres pays, de A à Z (' + others.length + ')' }, others.map(opt)));
  sel.value = TVS.country;
}
function renderTv(inner, title) {
  title.textContent = 'Télévision';
  if (TVS.sel !== 'fav' && !tvPlaylist(TVS.sel)) TVS.sel = 'fav';
  inner.append(h('h2', { class: 'sec-h', style: 'margin-top:4px', text: 'Mes chaînes' }));
  const pick = id => { TVS.sel = id; TVS.reorder = null; store.set('tvSel', id); render(); };
  const chipSel = (id, label, n) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(TVS.sel === id), onclick: () => pick(id) }, label, h('span', { class: 'chip-n', text: nf.format(n) }));
  inner.append(h('div', { class: 'chips wrap rl-chips', role: 'group', 'aria-label': 'Mes chaînes' },
    chipSel('fav', 'Favorites', TVS.favs.length),
    tvPlaylistsSorted().map(l => chipSel(l.id, l.name, l.items.length)),
    h('button', { class: 'chip add', type: 'button', onclick: () => newTvListSheet() }, icon('plus'), 'Nouvelle playlist')));
  if (TVS.sel === 'fav') {
    if (TVS.favs.length) inner.append(h('ul', { class: 'tracks' }, TVS.favs.map(ch => tvRow(ch, TVS.favs))));
    else inner.append(h('p', { class: 'note', text: 'Touchez l’étoile d’une chaîne pour la garder ici.' }));
  } else renderTvList(inner, tvPlaylist(TVS.sel));
  inner.append(h('h2', { class: 'sec-h', text: 'Trouver une chaîne' }));
  const q = h('input', { class: 'field', type: 'search', placeholder: 'Nom de la chaîne', value: TVS.q, 'aria-label': 'Nom de la chaîne', enterkeyhint: 'search' });
  const country = h('select', { class: 'field', 'aria-label': 'Pays' });
  fillTvCountrySelect(country);
  const form = h('form', { class: 'radio-search', role: 'search' }, h('div', { class: 'row' }, q, country));
  form.addEventListener('submit', e => { e.preventDefault(); TVS.q = q.value; q.blur(); TVS.shown = TV_PAGE; renderTvResults(); });
  country.addEventListener('change', () => { TVS.country = country.value; TVS.cat = ''; store.set('tvCountry', TVS.country); showTvCountry(); });
  let t = null;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { TVS.q = q.value; TVS.shown = TV_PAGE; renderTvResults(); }, 250); });
  inner.append(form);
  TVS.box = h('div');
  inner.append(TVS.box);
  if (!TVS.lists.has(TVS.country) && !TVS.loading) showTvCountry(); else renderTvResults();
  inner.append(h('p', { class: 'note', text: 'Annuaire : iptv-org, une liste libre de liens publics vers des chaînes en direct. Seules les chaînes diffusées en adresse sécurisée (https) sont proposées. Certaines ne marchent que depuis leur pays, d’autres ne diffusent pas en continu ou s’arrêtent sans prévenir ; les grandes chaînes peuvent manquer.' }));
}
function renderTvResults() {
  const box = TVS.box;
  if (!box) return;
  box.textContent = '';
  if (TVS.loading) { box.append(h('p', { class: 'note', text: 'Chargement des chaînes…' })); return; }
  const all = TVS.lists.get(TVS.country);
  if (!all) {
    if (TVS.error) box.append(h('p', { class: 'note', text: TVS.error }), h('button', { class: 'btn', type: 'button', onclick: () => showTvCountry(), text: 'Réessayer' }));
    return;
  }
  const counts = new Map();
  for (const c of all) for (const k of c.cats) counts.set(k, (counts.get(k) || 0) + 1);
  if (TVS.cat && !counts.has(TVS.cat)) TVS.cat = '';
  const cats = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a));
  const chip = (k, label, n) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(TVS.cat === k), onclick: () => { TVS.cat = k; TVS.shown = TV_PAGE; renderTvResults(); } }, label, h('span', { class: 'chip-n', text: nf.format(n) }));
  if (cats.length) {
    const row = h('div', { class: 'chips tv-cats', role: 'group', 'aria-label': 'Catégorie' }, chip('', 'Toutes', all.length), cats.map(k => chip(k, TV_CATS[k] || k, counts.get(k))));
    box.append(row);
    requestAnimationFrame(() => { const on = row.querySelector('[aria-pressed="true"]'); if (on && on.offsetLeft > row.clientWidth - 40) row.scrollLeft = on.offsetLeft - 16; });
  }
  const list = tvFiltered();
  const q = norm(TVS.q).trim();
  const official = TV_OFFICIAL.filter(o => q ? o.keys.some(k => k.includes(q) || q.includes(k)) : o.country === TVS.country);
  const officialBox = () => official.length ? [h('h3', { class: 'sub-h', text: q ? 'Sur son site officiel' : 'Aussi sur leur site officiel' }), h('ul', { class: 'tracks' }, official.map(o => tvRow(o, null)))] : [];
  if (!list.length) {
    box.append(h('p', { class: 'note', text: all.length ? 'Aucune chaîne ne correspond dans la liste de ce pays.' : 'Aucune chaîne lisible pour ce pays.' }), ...officialBox());
    return;
  }
  if (q) box.append(...officialBox());
  const shown = list.slice(0, TVS.shown);
  box.append(h('p', { class: 'stat', text: count(list.length, 'chaîne', 'chaînes') + (shown.length < list.length ? ', ' + nf.format(shown.length) + ' affichées' : '') }));
  box.append(h('ul', { class: 'tracks' }, shown.map(ch => tvRow(ch, list))));
  if (shown.length < list.length) box.append(h('div', { class: 'more-row' }, h('button', { class: 'btn', type: 'button', onclick: () => { TVS.shown += TV_PAGE; renderTvResults(); }, text: 'Afficher plus de chaînes' })));
  if (!q) box.append(...officialBox());
}

// ---------- Guide des programmes (Guide TV ouvert, AGENCE-BUZZLE/epg) : chaînes de France, Belgique, Suisse
const EPG_BASES = ['https://agence-buzzle.github.io/epg', 'https://raw.githubusercontent.com/AGENCE-BUZZLE/epg/data'];
const EPG_CC = new Set(['fr', 'be', 'ch', 'lu', 'mc']);
const EPG_QUALITY = new Set(['hd', 'fhd', 'uhd', '4k', 'sd', 'hevc', 'h265', 'h264', 'tv']);
const epgFold = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\+/g, ' plus ').replace(/&/g, ' and ');
const epgWords = s => epgFold(s).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
// Clé d'une chaîne, comme le guide la calcule : « TF1 HD », « TF1.fr » et « tf1 » donnent « tf1 »
function epgKey(raw, isId) {
  let s = String(raw || '');
  if (isId) s = s.replace(/\.[a-z]{2,3}$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\./g, ' ');
  s = s.replace(/^\s*[a-z]{2,3}\s*:\s*/i, '');
  const w = epgWords(s);
  let kept = w.filter(x => !EPG_QUALITY.has(x));
  if (kept.join('').length < 4) kept = w.filter(x => x === 'tv' || !EPG_QUALITY.has(x));
  const key = (kept.length ? kept : w).join('');
  return /\p{L}/u.test(key) ? key : '';
}
const ccOfId = id => { const m = /\.([a-z]{2})$/i.exec(id || ''); return m ? m[1].toLowerCase() : ''; };
// Identifiant iptv-org (« TF1.fr@SD » → « TF1.fr ») d'une chaîne de l'annuaire
const tvTid = ch => { const t = (ch.tid != null ? ch.tid : String(ch.id || '').replace(/^tv:/, '').split('|')[0]).split('@')[0]; return /\.[a-z]{2}$/i.test(t) ? t : ''; };
// Pays d'origine : suffixe de l'identifiant (« .be »), sinon pays de la liste où on l'a trouvée
function tvOrigin(ch) {
  if (ch.official) return ch.country || '';
  const cc = ccOfId(tvTid(ch));
  if (cc) return cc;
  return ch.country && ch.country !== 'int' ? ch.country : '';
}
const EPG_LANG_FEED = /arab|english|engl|espa|spanish|german|deutsch|ital|portug|greek|turk|russ|persian|hindi|chinese|international/i;
function epgMatchIn(A, ch) {
  const tid = tvTid(ch), origin = tvOrigin(ch);
  if (!EPG_CC.has(origin)) return '';
  // déclinaison d’une chaîne pour une autre langue ou un autre pays : programme différent
  const feed = String(ch.tid != null ? ch.tid : String(ch.id || '').replace(/^tv:/, '').split('|')[0]).split('@')[1] || '';
  if (feed && !/^(SD|HD|FHD|UHD|4K|HEVC|\d{3,4}[pi])$/i.test(feed)) {
    if (/^[A-Z]{2}$/.test(feed) && feed.toLowerCase() !== origin) return '';
    if (EPG_LANG_FEED.test(feed)) return '';
  }
  if (/\b(english|arabic|spanish|español|deutsch|german|italiano|portugu)/i.test(ch.name)) return '';
  if (tid && A.ids.has(tid)) return tid;
  const same = id => id && (ccOfId(id) === origin || (!ccOfId(id) && origin === 'fr'));
  const tryKey = k => {
    if (!k) return '';
    const withCc = origin !== 'fr' && A.map[k + '@' + origin];
    if (withCc) return withCc;
    const id = A.map[k];
    return same(id) ? id : '';
  };
  return (tid && tryKey(epgKey(tid, true))) || tryKey(epgKey(ch.name)) || '';
}

const EPG = { A: null, loading: null, cache: new Map() };
async function epgGet(path) {
  let err = null;
  for (const base of EPG_BASES) {
    try {
      const r = await fetch(base + '/' + path, { signal: AbortSignal.timeout(12000) });
      if (r.ok) return await r.json();
      err = new Error('HTTP ' + r.status);
    } catch (e) { err = e; }
  }
  throw err || new Error('guide indisponible');
}
function epgAliases() {
  if (EPG.A) return Promise.resolve(EPG.A);
  if (!EPG.loading) EPG.loading = epgGet('fr/aliases.json').then(j => {
    const map = (j && j.aliases) || {};
    EPG.A = { map, ids: new Set(Object.values(map)) };
    return EPG.A;
  }).catch(e => { EPG.loading = null; throw e; });
  return EPG.loading;
}
const tvOfficialOf = ch => TV_OFFICIAL.find(o => o.id === ch.id);
async function epgFind(ch) {
  if (ch.official) { const o = tvOfficialOf(ch); return o && o.guide ? o.guide[0].id : ''; }
  if (!EPG_CC.has(tvOrigin(ch))) return '';
  return epgMatchIn(await epgAliases(), ch);
}
async function epgProgs(id) {
  const hit = EPG.cache.get(id);
  if (hit && Date.now() - hit.at < 30 * 60000) return hit.progs;
  const safe = id.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120);
  const d = await epgGet('fr/ch/' + encodeURIComponent(safe) + '.json');
  const progs = ((d && d.programmes) || []).filter(p => p && p.s && p.e > p.s && p.t).sort((a, b) => a.s - b.s);
  EPG.cache.set(id, { at: Date.now(), progs });
  if (EPG.cache.size > 30) EPG.cache.delete(EPG.cache.keys().next().value);
  return progs;
}
function epgNowNext(progs, t = Date.now()) {
  const cur = progs.find(p => p.s <= t && p.e > t) || null;
  const next = progs.find(p => p !== cur && p.s >= (cur ? cur.e - 60000 : t)) || null;
  return { cur, next };
}
const epgImg = u => (u ? String(u).replace(/^http:\/\//i, 'https://') : '');
const epgEp = ep => (ep && ep.episode ? (ep.season ? 'Saison ' + ep.season + ', épisode ' + ep.episode : 'Épisode ' + ep.episode) : '');
const epgCats = p => [].concat(p.c || []).slice(0, 2).join(', ');
const epgRating = p => (p.r && !/tout public/i.test(p.r) ? (/^-?\d+$/.test(p.r) ? 'Déconseillé aux moins de ' + String(p.r).replace('-', '') + ' ans' : p.r) : '');

// ---------- Pays d’origine et renseignements (fichier tv-infos.json, tiré d’iptv-org)
const flagOf = cc => { cc = cc === 'uk' ? 'GB' : String(cc || '').toUpperCase(); return /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map(c => 0x1F1A5 + c.charCodeAt(0))) : ''; };
const tvOriginLabel = ch => { const cc = tvOrigin(ch); return cc ? (flagOf(cc) + ' ' + tvCountryName(cc)).trim() : ''; };
let tvInfosReq = null;
function tvInfos() {
  if (!tvInfosReq) tvInfosReq = fetch('tv-infos.json').then(r => (r.ok ? r.json() : null)).catch(() => { tvInfosReq = null; return null; });
  return tvInfosReq;
}
function tvFacts(I, ch) {
  const row = I && I.c && I.c[tvTid(ch)];
  if (!row) return null;
  const [site, group, year, city, langs, closed] = row;
  return { site: site ? 'https://' + site : '', group: group || '', year: year || 0, city: city || '', langs: String(langs || '').split(' ').filter(Boolean).map(l => (I.langs && I.langs[l]) || '').filter(Boolean), closed: !!closed };
}

// ---------- Bloc « pays, infos et programme » (lecteur et fiche d’une chaîne)
function tvGuideBlock(ch, opts = {}) {
  const box = h('div', { class: 'tvg' });
  const origin = h('p', { class: 'tvg-origin' }, tvOriginLabel(ch));
  const links = h('div', { class: 'btn-row tvg-links' });
  const guide = h('div', { class: 'tvg-guide' }, h('p', { class: 'hint', text: 'Programme : chargement…' }));
  box.append(origin, guide, links);
  const off = ch.official ? tvOfficialOf(ch) : null;
  // renseignements
  if (!ch.official) tvInfos().then(I => {
    const f = tvFacts(I, ch);
    if (!f) return;
    const bits = [f.group, f.year ? 'depuis ' + f.year : '', f.city, f.langs.length ? f.langs.join(', ') : ''].filter(Boolean);
    if (bits.length) origin.append(h('span', { text: ' · ' + bits.join(' · ') }));
    if (f.site) links.append(h('a', { class: 'btn small ghost', href: f.site, target: '_blank', rel: 'noopener' }, icon('external'), 'Site de la chaîne'));
  });
  else if (off) links.append(h('a', { class: 'btn small ghost', href: off.url, target: '_blank', rel: 'noopener', onclick: () => { if (P.playing) pause(); } }, icon('external'), 'Regarder sur le site officiel'));
  // programme
  let gid = '', progs = null, which = 0;
  const choices = off && off.guide && off.guide.length > 1 ? off.guide : null;
  const draw = () => {
    if (!box.isConnected && box._drawn) return;
    box._drawn = true;
    guide.textContent = '';
    if (choices) guide.append(h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'Chaîne' }, choices.map((g, i) =>
      h('button', { class: 'chip', type: 'button', 'aria-pressed': String(i === which), onclick: () => { which = i; load(); } }, g.name))));
    if (!progs) return;
    const { cur, next } = epgNowNext(progs);
    if (cur) {
      const pct = clamp((Date.now() - cur.s) / (cur.e - cur.s), 0, 1) * 100;
      const sub = [cur.st, epgEp(cur.ep)].filter(Boolean).join(' · ');
      const meta = [epgCats(cur), epgRating(cur)].filter(Boolean).join(' · ');
      const img = cur.i ? h('img', { class: 'tvg-img', alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', src: epgImg(cur.i), onerror: e => e.currentTarget.remove() }) : null;
      guide.append(h('div', { class: 'tvg-now' },
        h('div', { class: 'tvg-when' }, h('b', { text: 'En ce moment' }), h('span', { text: hm(cur.s) + ' – ' + hm(cur.e) })),
        h('div', { class: 'tvg-bar', role: 'progressbar', 'aria-label': 'Avancement du programme', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(pct)) }, h('i', { style: 'width:' + pct.toFixed(1) + '%' })),
        h('div', { class: 'tvg-body' }, img, h('div', { class: 'tvg-text' }, h('b', { class: 'tvg-title', text: cur.t }), sub ? h('span', { text: sub }) : null, meta ? h('span', { class: 'tvg-meta', text: meta }) : null)),
        cur.d ? h('p', { class: 'tvg-desc', text: cur.d, title: 'Toucher pour tout lire', onclick: e => e.currentTarget.classList.toggle('open') }) : null));
    } else guide.append(h('p', { class: 'hint', text: 'Pas de programme connu à cette heure-ci.' }));
    if (next) guide.append(h('p', { class: 'tvg-next' }, h('b', { text: 'Ensuite · ' + hm(next.s) }), ' ' + next.t + (epgCats(next) ? ' (' + epgCats(next) + ')' : '')));
    const name = choices ? choices[which].name : ch.name;
    guide.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn small', type: 'button', onclick: () => tvScheduleSheet(name, progs) }, icon('guide'), 'Programme de la journée')));
  };
  const load = async () => {
    progs = null;
    draw();
    guide.append(h('p', { class: 'hint', text: 'Programme : chargement…' }));
    try {
      gid = choices ? choices[which].id : await epgFind(ch);
      if (!gid) {
        guide.lastChild.remove();
        guide.append(h('p', { class: 'hint', text: EPG_CC.has(tvOrigin(ch)) ? 'Programme non disponible pour cette chaîne.' : 'Le programme n’est proposé que pour des chaînes de France, de Belgique et de Suisse.' }));
        return;
      }
      const want = gid;
      const p = await epgProgs(gid);
      if (want !== gid) return;
      progs = p;
      draw();
    } catch (e) {
      if (guide.lastChild) guide.lastChild.remove();
      guide.append(h('p', { class: 'hint', text: navigator.onLine === false ? 'Pas de connexion : programme indisponible.' : 'Le programme n’a pas pu être chargé.' }));
    }
  };
  box._refresh = () => { if (progs) draw(); };
  load();
  return box;
}
function tvScheduleSheet(name, progs) {
  openSheet('Programme · ' + name, body => {
    const day0 = new Date(); day0.setHours(0, 0, 0, 0);
    const dayStart = n => { const d = new Date(day0); d.setDate(d.getDate() + n); return d.getTime(); };
    const days = [];
    for (let n = 0; n < 10; n++) {
      const a = dayStart(n), b = dayStart(n + 1);
      const items = progs.filter(p => p.e > a && p.s < b);
      if (items.length) days.push({ n, a, items });
    }
    if (!days.length) { body.append(h('p', { class: 'note', text: 'Aucun programme à venir.' })); return; }
    const label = d => d.n === 0 ? 'Aujourd’hui' : d.n === 1 ? 'Demain' : new Date(d.a).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
    let sel = 0;
    const chips = h('div', { class: 'chips tvg-days', role: 'group', 'aria-label': 'Jour' });
    const list = h('ul', { class: 'tvg-list' });
    const show = () => {
      chips.textContent = '';
      days.forEach((d, i) => chips.append(h('button', { class: 'chip', type: 'button', 'aria-pressed': String(i === sel), onclick: () => { sel = i; show(); body.scrollTop = 0; } }, label(d))));
      list.textContent = '';
      const t = Date.now();
      let curEl = null;
      for (const p of days[sel].items) {
        const live = p.s <= t && p.e > t, past = p.e <= t;
        const extra = h('div', { class: 'tvg-extra', hidden: true });
        const li = h('li', { class: 'tvg-row' + (live ? ' cur' : '') + (past ? ' past' : '') },
          h('button', { type: 'button', 'aria-expanded': 'false', onclick: e => {
            const open = extra.hidden;
            extra.hidden = !open;
            e.currentTarget.setAttribute('aria-expanded', String(open));
            if (open && !extra.firstChild) {
              const sub = [p.st, epgEp(p.ep), hm(p.s) + ' – ' + hm(p.e), epgRating(p)].filter(Boolean).join(' · ');
              extra.append(p.i ? h('img', { class: 'tvg-img', alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', src: epgImg(p.i), onerror: ev => ev.currentTarget.remove() }) : null,
                h('p', { class: 'tvg-meta', text: sub }), p.d ? h('p', { text: p.d }) : h('p', { class: 'hint', text: 'Pas de résumé.' }));
            }
          } },
            h('time', { text: hm(p.s) }),
            h('span', { class: 'tvg-t' }, h('b', { text: p.t }), epgCats(p) ? h('small', { text: epgCats(p) + (live ? ' · en ce moment' : '') }) : live ? h('small', { text: 'en ce moment' }) : null)),
          extra);
        if (live) curEl = li;
        list.append(li);
      }
      if (curEl) setTimeout(() => { if (curEl.isConnected) curEl.scrollIntoView({ block: 'center' }); }, 300);
    };
    body.append(chips, list, h('p', { class: 'hint', text: 'Programmes : Guide TV ouvert (sources libres xmltvfr.fr, epgshare01…). Les horaires peuvent bouger un peu.' }));
    show();
  }, { kind: 'tvguide' });
}
function tvInfoSheet(ch, list) {
  openSheet(ch.name, body => {
    body.append(tvGuideBlock(ch));
    if (!ch.official) body.append(h('div', { class: 'btn-row', style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: async () => { await closeSheet(); tvPlay(ch, list); } }, icon('play'), 'Regarder')));
  }, { kind: 'tvinfo' });
}
function tvShowInfo() {
  const ch = TVS.cur, box = $('#tvInfo');
  if (!ch || !box) return;
  if (TVS.infoFor === ch.id) return;
  TVS.infoFor = ch.id;
  box.textContent = '';
  TVS.infoBox = tvGuideBlock(ch);
  box.append(TVS.infoBox);
}

// ---------- Lecteur vidéo
const tvVideo = () => $('#tvVideo');
let hlsReady = null;
function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (!hlsReady) hlsReady = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'hls.light.min.js';
    s.onload = () => (window.Hls ? res(window.Hls) : rej(new Error('hls')));
    s.onerror = () => { hlsReady = null; rej(new Error('hls')); };
    document.head.append(s);
  });
  return hlsReady;
}
function tvSetState(text) { $('#tvState').textContent = text || ''; }
// Les liens des chaînes changent souvent : on reprend ceux de l’annuaire quand il est chargé.
function tvFreshOf(ch) {
  if (ch.official) return ch;
  const l = TVS.lists.get(ch.country);
  const f = l && l.find(c => c.id === ch.id);
  if (!f) return ch;
  if (f.urls.join(' ') !== ch.urls.join(' ')) {
    for (const c of [...TVS.favs, ...TVS.playlists.flatMap(p => p.items)]) if (c.id === f.id) { c.urls = f.urls.slice(); c.logo = f.logo || c.logo; }
    store.set('tvFavs', TVS.favs);
    saveTvPlaylists();
  }
  return f;
}
function tvPlay(ch, list) {
  if (ch.official) { tvOpenOfficial(ch); return; }
  if (P.playing) pause();          // la musique ou la radio s’arrête pendant la télévision
  ch = tvFreshOf(ch);
  TVS.refreshed = TVS.lists.has(ch.country);
  TVS.cur = ch;
  TVS.list = tvPlayable(list || [ch]);
  if (!TVS.list.some(c => c.id === ch.id)) TVS.list.unshift(ch);
  TVS.urlIdx = 0;
  if (!TVS.open) openTvPlayer();
  tvStart();
  if (V.tab === 'tv') render();
}
function tvStart(forceHls) {
  tvStopStream();
  const run = ++TVS.runSeq;
  const v = tvVideo(), url = TVS.cur.urls[TVS.urlIdx];
  TVS.started = false;
  TVS.hlsTried = !!forceHls;
  const looksHls = !/\.(mp4|webm|mkv|mov)(\?|$)/i.test(url);
  const native = !!v.canPlayType('application/vnd.apple.mpegurl');
  updateTvPlayer();
  tvSetState('Connexion…');
  TVS.timer = setTimeout(() => { if (run === TVS.runSeq && !TVS.started) tvFail(run, 'délai'); }, 20000);
  if (looksHls && (forceHls || !native)) {
    TVS.mode = 'hls';
    TVS.hlsTried = true;
    loadHls().then(Hls => {
      if (run !== TVS.runSeq) return;
      if (!Hls.isSupported()) { tvFail(run, 'hls absent'); return; }
      const hls = new Hls({ maxBufferLength: 20, backBufferLength: 10, enableWorker: true, lowLatencyMode: false });
      TVS.hls = hls;
      hls.on(Hls.Events.ERROR, (e, d) => { if (d && d.fatal && run === TVS.runSeq) tvFail(run, d.details || 'hls'); });
      hls.loadSource(url);
      hls.attachMedia(v);
      v.play().catch(e => tvPlayRefused(run, e));
    }).catch(() => tvFail(run, 'hls indisponible'));
  } else {
    TVS.mode = 'native';
    v.src = url;
    v.play().catch(e => tvPlayRefused(run, e));
  }
}
function tvPlayRefused(run, e) {
  if (run !== TVS.runSeq) return;
  if (e && e.name === 'NotAllowedError') { tvSetState('Touchez Lecture pour démarrer'); clearTimeout(TVS.timer); updateTvPlayer(); }
}
// Un flux ne répond pas : autre méthode de lecture, puis autre adresse de la même chaîne, puis message.
function tvFail(run, why) {
  if (run !== TVS.runSeq || !TVS.cur) return;
  const url = TVS.cur.urls[TVS.urlIdx];
  if (!TVS.hlsTried && !TVS.started && !/\.(mp4|webm|mkv|mov)(\?|$)/i.test(url)) { tvStart(true); return; }
  if (TVS.urlIdx < TVS.cur.urls.length - 1) { TVS.urlIdx++; tvStart(); return; }
  if (!TVS.refreshed) {            // chaîne gardée en favorite : peut-être un lien périmé
    TVS.refreshed = true;
    const old = TVS.cur;
    tvSetState('Recherche d’un lien à jour…');
    loadTvCountry(old.country).then(() => {
      if (run !== TVS.runSeq || TVS.cur !== old) return;
      const f = tvFreshOf(old);
      if (f !== old && f.urls.join(' ') !== old.urls.join(' ')) { TVS.cur = f; TVS.list = TVS.list.map(c => c.id === f.id ? f : c); TVS.urlIdx = 0; tvStart(); }
      else tvFail(run, why);
    }).catch(() => { if (run === TVS.runSeq) tvFail(run, why); });
    return;
  }
  tvStopStream();
  tvSetState(TVS.cur.geo ? 'Cette chaîne ne répond pas. Elle n’est peut-être visible que depuis son pays.' : 'Cette chaîne ne répond pas pour le moment. Essayez-en une autre.');
  updateTvPlayer();
}
function tvStopStream() {
  clearTimeout(TVS.timer);
  if (TVS.hls) { try { TVS.hls.destroy(); } catch (e) { /* déjà arrêté */ } TVS.hls = null; }
  const v = tvVideo();
  v.pause();
  if (v.getAttribute('src')) { v.removeAttribute('src'); v.load(); }
}
function tvStep(dir) {
  if (!TVS.cur || TVS.list.length < 2) return;
  const i = TVS.list.findIndex(c => c.id === TVS.cur.id);
  TVS.cur = tvFreshOf(TVS.list[(i + dir + TVS.list.length) % TVS.list.length]);
  TVS.refreshed = TVS.lists.has(TVS.cur.country);
  TVS.urlIdx = 0;
  tvStart();
  if (V.tab === 'tv') render();
}
function updateTvPlayer() {
  const ch = TVS.cur;
  if (!ch) return;
  const v = tvVideo();
  $('#tvName').textContent = ch.name;
  const alt = TVS.cur.urls.length > 1 ? 'source ' + (TVS.urlIdx + 1) + ' sur ' + TVS.cur.urls.length : '';
  $('#tvSub').textContent = [tvSub(ch), tvOriginLabel(ch), alt].filter(Boolean).join(' · ');
  tvShowInfo();
  const fav = isTvFav(ch), fb = $('#tvFav');
  fb.setAttribute('aria-pressed', String(fav));
  fb.setAttribute('aria-label', fav ? 'Retirer des chaînes favorites' : 'Ajouter aux chaînes favorites');
  setIcon(fb, fav ? 'star-fill' : 'star');
  const playing = !v.paused && !!(v.getAttribute('src') || TVS.hls);
  const pb = $('#tvPlay');
  pb.setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  setIcon(pb, playing ? 'pause' : 'play');
  $('#tvPrev').disabled = $('#tvNext').disabled = TVS.list.length < 2;
  $('#tvNote').textContent = ch.part ? 'Cette chaîne ne diffuse pas en continu : un écran noir peut simplement vouloir dire qu’elle est à l’arrêt.' : '';
}
function openTvPlayer() {
  const el = $('#tvp');
  TVS.open = true;
  el.hidden = false;
  el.setAttribute('aria-hidden', 'false');
  $('.app').inert = true;
  pushLayer('tv', closeTvNow);
  clearInterval(TVS.infoTimer);
  TVS.infoTimer = setInterval(() => { if (TVS.infoBox && TVS.infoBox._refresh) TVS.infoBox._refresh(); }, 30000);
  requestAnimationFrame(() => $('#tvClose').focus({ preventScroll: true }));
}
function closeTvNow() {
  TVS.open = false;
  clearInterval(TVS.infoTimer);
  TVS.infoFor = null;
  tvStopStream();
  tvSetState('');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  const el = $('#tvp');
  el.hidden = true;
  el.setAttribute('aria-hidden', 'true');
  $('.app').inert = false;
  if (V.tab === 'tv') render();
}
// La musique ou la radio reprend : la télévision se ferme.
function tvPauseForAudio() { if (TVS.open) popLayer(); }
function tvToggleFull() {
  if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
  const box = $('#tvScreen');
  if (!box.requestFullscreen) return;
  box.requestFullscreen({ navigationUI: 'hide' }).then(() => {
    try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* rotation non pilotable */ }
  }).catch(() => {});
}
(function wireTv() {
  const v = tvVideo();
  v.addEventListener('playing', () => { if (!TVS.open) return; TVS.started = true; clearTimeout(TVS.timer); tvSetState(''); updateTvPlayer(); });
  v.addEventListener('waiting', () => { if (TVS.open && TVS.started) tvSetState('Mise en mémoire…'); });
  v.addEventListener('pause', () => { if (TVS.open) updateTvPlayer(); });
  v.addEventListener('play', () => { if (TVS.open) { if (P.playing) pause(); updateTvPlayer(); } });
  v.addEventListener('error', () => { if (TVS.open && TVS.mode === 'native' && v.getAttribute('src')) tvFail(TVS.runSeq, 'lecteur'); });
  $('#tvClose').addEventListener('click', () => popLayer());
  $('#tvFav').addEventListener('click', () => { if (TVS.cur) toggleTvFav(TVS.cur); });
  $('#tvAdd').addEventListener('click', () => { if (TVS.cur) tvListPicker(TVS.cur); });
  $('#tvPrev').addEventListener('click', () => tvStep(-1));
  $('#tvNext').addEventListener('click', () => tvStep(1));
  $('#tvFull').addEventListener('click', tvToggleFull);
  $('#tvPlay').addEventListener('click', () => {
    if (!TVS.cur) return;
    if (!v.getAttribute('src') && !TVS.hls) { TVS.urlIdx = 0; tvStart(); return; }
    if (v.paused) v.play().catch(() => {}); else v.pause();
  });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) { try { screen.orientation.unlock(); } catch (e) { /* rien à libérer */ } }
  });
})();

// ============================================================ Sauvegarde et restauration
const sig = t => ({ title: t.title, artist: t.artist || '', duration: Math.round(t.duration || 0) });
async function exportBackup() {
  await flushTracks();
  const data = {
    app: 'mediator', version: 1, exportedAt: new Date().toISOString(),
    settings: Object.assign({}, S),
    playlists: [...L.playlists.values()].map(p => ({ name: p.name, tracks: p.ids.map(id => L.tracks.get(id)).filter(Boolean).map(sig) })),
    favorites: [...L.tracks.values()].filter(t => t.fav).map(sig),
    practice: [...L.tracks.values()].filter(t => t.practice).map(t => Object.assign(sig(t), { practice: t.practice, lyricsOffset: t.lyricsOffset || 0 })),
    radios: [...L.radios.values()],
    radioLists: [...L.radioLists.values()],
    tvFavs: TVS.favs,
    tvPlaylists: TVS.playlists
  };
  const d = new Date();
  const name = 'mediator-sauvegarde-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.json';
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  try {
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  toast('Sauvegarde téléchargée : ' + name);
}
async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (e) { toast('Ce fichier n’est pas une sauvegarde de Médiator'); return; }
  if (!data || data.app !== 'mediator') { toast('Ce fichier n’est pas une sauvegarde de Médiator'); return; }
  const index = new Map();
  for (const t of L.tracks.values()) {
    const k = norm(t.title) + '|' + norm(t.artist);
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(t);
  }
  const find = s => { const list = index.get(norm(s.title) + '|' + norm(s.artist)) || []; return list.find(t => Math.abs(Math.round(t.duration || 0) - (s.duration || 0)) <= 3) || list[0] || null; };
  let pl = 0, fav = 0, pr = 0, rad = 0, rl = 0, missing = 0;
  for (const p of data.playlists || []) {
    const ids = [];
    for (const s of p.tracks || []) { const t = find(s); if (t) ids.push(t.id); else missing++; }
    await createPlaylist(String(p.name || 'Playlist'), ids);
    pl++;
  }
  for (const s of data.favorites || []) { const t = find(s); if (t && !t.fav) { t.fav = true; t.favAt = Date.now(); saveTrack(t); fav++; } }
  for (const s of data.practice || []) { const t = find(s); if (t) { t.practice = s.practice; t.lyricsOffset = s.lyricsOffset || 0; saveTrack(t); pr++; } }
  for (const r of data.radios || []) { if (r && r.id && r.url && !L.radios.has(r.id)) { L.radios.set(r.id, r); await db.put('radios', r); rad++; } }
  if (Array.isArray(data.tvFavs)) {
    const have = new Set(TVS.favs.map(c => c.id));
    for (const c of data.tvFavs) if (c && c.id && Array.isArray(c.urls) && !have.has(c.id)) { TVS.favs.push(c); have.add(c.id); }
    store.set('tvFavs', TVS.favs);
  }
  if (Array.isArray(data.tvPlaylists)) {
    const have = new Set(TVS.playlists.map(l => l.id));
    for (const l of data.tvPlaylists) if (l && l.id && l.name && Array.isArray(l.items) && !have.has(l.id)) { TVS.playlists.push(l); have.add(l.id); }
    saveTvPlaylists();
  }
  for (const l of data.radioLists || []) {
    if (!l || !l.id || !Array.isArray(l.stations) || L.radioLists.has(l.id)) continue;
    const rec = { id: String(l.id), name: String(l.name || 'Playlist de radios'), stations: l.stations.filter(x => x && x.id && /^https:\/\//i.test(x.url || '')).map(stationCopy), createdAt: l.createdAt || Date.now(), updatedAt: Date.now() };
    L.radioLists.set(rec.id, rec);
    await db.put('radiolists', rec);
    rl++;
  }
  if (data.settings) {
    for (const k of ['theme', 'transition', 'crossfade', 'normalize', 'comp', 'resume', 'autoLyrics', 'eq', 'eqUser', 'sort']) if (data.settings[k] !== undefined) S[k] = data.settings[k];
    saveSettings();
    applyTheme();
    engine.setEq(S.eq);
    engine.setCompressor(S.comp);
  }
  await flushTracks();
  render();
  updateAll();
  openSheet('Restauration terminée', body => {
    body.append(h('ul', { class: 'report' },
      h('li', { text: count(pl, 'playlist restaurée', 'playlists restaurées') }),
      h('li', { text: count(fav, 'favori retrouvé', 'favoris retrouvés') }),
      h('li', { text: count(pr, 'titre avec réglages de travail', 'titres avec réglages de travail') }),
      h('li', { text: count(rad, 'radio favorite ajoutée', 'radios favorites ajoutées') }),
      h('li', { text: count(rl, 'playlist de radios restaurée', 'playlists de radios restaurées') }),
      missing ? h('li', { text: count(missing, 'titre de playlist introuvable dans la bibliothèque', 'titres de playlist introuvables dans la bibliothèque') }) : null),
    h('div', { class: 'btn-row', style: 'margin-top:16px' }, h('button', { class: 'btn primary', type: 'button', text: 'Fermer', onclick: closeSheet })));
  });
}

// ============================================================ Démarrage
function bindUi() {
  $$('.tab').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $('#miniOpen').addEventListener('click', openNP);
  $('#miniPlay').addEventListener('click', toggle);
  $('#miniNext').addEventListener('click', () => next());
  $('#npClose').addEventListener('click', () => popLayer());
  $('#npPlay').addEventListener('click', toggle);
  $('#npNext').addEventListener('click', () => next());
  $('#npPrev').addEventListener('click', () => prev());
  $('#npShuffle').addEventListener('click', toggleShuffle);
  $('#npRepeat').addEventListener('click', cycleRepeat);
  $('#npFav').addEventListener('click', () => { if (P.source === 'radio' && P.radio) toggleRadioFav(P.radio); else if (curId()) toggleFav(curId()); });
  $('#npMore').addEventListener('click', () => {
    if (P.source === 'radio' && P.radio) {
      const st = P.radio;
      openSheet(st.name, body => body.append(menu([
        { icon: 'info', label: 'Titre en cours et infos de la radio', run: async () => { await closeSheet(); radioInfoSheet(); } },
        { icon: L.radios.has(st.id) ? 'star-fill' : 'star', label: L.radios.has(st.id) ? 'Retirer des favorites' : 'Ajouter aux favorites', run: () => { toggleRadioFav(st); closeSheet(); } },
        { icon: 'playlist', label: 'Ajouter à une playlist de radios', run: () => radioListPicker(st) },
        { icon: 'close', label: 'Arrêter la radio', run: async () => { await closeSheet(); pause(); stopRadio(); P.source = 'local'; await closeOverlays(); updateAll(); if (curTrack()) { const ok = await loadInto(engine.cur, curId(), savedLocalPos); if (ok) applyTrack(curTrack()); } saveState(); } }
      ])));
    } else if (curId()) trackMenu(curId(), {});
  });
  $('#npCover').addEventListener('click', () => { if (P.source === 'local' && curTrack()) toggleLyrics(true); });
  $('#tLyrics').addEventListener('click', () => toggleLyrics());
  $('#npInfo').addEventListener('click', radioInfoSheet);
  $('#tQueue').addEventListener('click', queueSheet);
  $('#tGuitar').addEventListener('click', guitarSheet);
  $('#tEq').addEventListener('click', eqSheet);
  $('#tSleep').addEventListener('click', sleepSheet);
  const lyBox = $('#npLyrics');
  for (const ev of ['touchstart', 'wheel', 'pointerdown']) lyBox.addEventListener(ev, () => { LY.userAt = Date.now(); }, { passive: true });
  const sh = $('#sheet');
  sh.addEventListener('cancel', e => { e.preventDefault(); closeSheet(); });
  sh.addEventListener('click', e => { if (e.target === sh) closeSheet(); });
  $('#sheetClose').addEventListener('click', () => closeSheet());
  $('#fileIn').addEventListener('change', e => { const f = e.target.files; if (f && f.length) importFiles(f); e.target.value = ''; });
  $('#dirIn').addEventListener('change', e => { const f = e.target.files; if (f && f.length) importFiles(f); e.target.value = ''; });
  $('#jsonIn').addEventListener('change', e => { const f = e.target.files[0]; if (f) importBackup(f); });
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (S.theme === 'auto') { applyTheme(); npShownId = null; updateNP(); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { saveState(); flushTracks(); } });
  window.addEventListener('pagehide', () => { saveState(); flushTracks(); });
  document.addEventListener('keydown', e => {
    if (e.target.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); toggle(); }
    else if (e.key === 'n') next();
    else if (e.key === 'p') prev();
  });
  setupWave();
  np.el.inert = true;
}

async function boot() {
  bindUi();
  applyTheme();
  engine.setEq(S.eq);
  engine.setCompressor(S.comp);
  engine.setVolume(S.volume);
  try {
    const [tracks, pls, radios, rlists] = await Promise.all([db.all('tracks'), db.all('playlists'), db.all('radios'), db.all('radiolists')]);
    for (const t of tracks) L.tracks.set(t.id, t);
    for (const p of pls) L.playlists.set(p.id, p);
    for (const r of radios) L.radios.set(r.id, r);
    for (const l of rlists) L.radioLists.set(l.id, l);
  } catch (e) {
    toast('La mémoire de l’appli est indisponible : la bibliothèque ne pourra pas être enregistrée.', 6000);
  }
  rebuildIndex();
  render('top');
  setupMediaSession();
  await restoreState().catch(() => {});
  updateAll();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__med = { L, P, S, V, engine, db, LY, wave, sleep, np, flushTracks };
}
boot();
