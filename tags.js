// Médiator : lecture des étiquettes des fichiers audio et des paroles .lrc
// Formats : MP3 (ID3v1, ID3v2.2/2.3/2.4), FLAC, OGG Vorbis/Opus, M4A/MP4, WAV.

const GENRES = ['Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal',
  'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska',
  'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance',
  'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise', 'Alternative Rock', 'Bass',
  'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave',
  'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta',
  'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychedelic', 'Rave',
  'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll',
  'Hard Rock'];

const makeDecoder = enc => { try { return new TextDecoder(enc); } catch (e) { return new TextDecoder(); } };
const D_LATIN = makeDecoder('windows-1252');
const D_UTF8 = makeDecoder('utf-8');
const D_U16LE = makeDecoder('utf-16le');
const D_U16BE = makeDecoder('utf-16be');

async function bytes(file, start, len) {
  start = Math.max(0, start);
  const end = Math.min(file.size, start + len);
  if (end <= start) return new Uint8Array(0);
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}
const ascii = (u, o, n) => { let s = ''; for (let i = 0; i < n && o + i < u.length; i++) s += String.fromCharCode(u[o + i]); return s; };
const be32 = (u, o) => ((u[o] << 24) >>> 0) + (u[o + 1] << 16) + (u[o + 2] << 8) + u[o + 3];
const be16 = (u, o) => (u[o] << 8) | u[o + 1];
const le32 = (u, o) => (u[o] | (u[o + 1] << 8) | (u[o + 2] << 16)) + u[o + 3] * 16777216;
const synch = (u, o) => ((u[o] & 0x7f) << 21) | ((u[o + 1] & 0x7f) << 14) | ((u[o + 2] & 0x7f) << 7) | (u[o + 3] & 0x7f);

function put(out, key, value) {
  if (value == null) return;
  if (typeof value === 'string') { value = value.replace(/\0+$/, '').trim(); if (!value) return; }
  if (out[key] == null) out[key] = value;
}

function decodeText(u, enc) {
  if (!u.length) return '';
  let s;
  if (enc === 0) s = D_LATIN.decode(u);
  else if (enc === 3) s = D_UTF8.decode(u);
  else if (enc === 2) s = D_U16BE.decode(u);
  else if (u[0] === 0xFE && u[1] === 0xFF) s = D_U16BE.decode(u.subarray(2));
  else if (u[0] === 0xFF && u[1] === 0xFE) s = D_U16LE.decode(u.subarray(2));
  else s = D_U16LE.decode(u);
  return s.replace(/﻿/g, '');
}

// Fin d’une chaîne terminée par zéro, selon l’encodage : [fin du texte, début de la suite]
function term(u, from, enc) {
  if (enc === 1 || enc === 2) {
    for (let i = from; i + 1 < u.length; i += 2) if (u[i] === 0 && u[i + 1] === 0) return [i, i + 2];
    return [u.length, u.length];
  }
  const i = u.indexOf(0, from);
  return i < 0 ? [u.length, u.length] : [i, i + 1];
}

function unsync(u) {
  const out = new Uint8Array(u.length);
  let j = 0;
  for (let i = 0; i < u.length; i++) { out[j++] = u[i]; if (u[i] === 0xFF && u[i + 1] === 0x00) i++; }
  return out.subarray(0, j);
}

function sniff(u, hint) {
  if (u[0] === 0xFF && u[1] === 0xD8) return 'image/jpeg';
  if (u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4E) return 'image/png';
  if (ascii(u, 0, 4) === 'RIFF' && ascii(u, 8, 4) === 'WEBP') return 'image/webp';
  if (ascii(u, 0, 3) === 'GIF') return 'image/gif';
  hint = String(hint || '').toLowerCase();
  if (hint.includes('png')) return 'image/png';
  return 'image/jpeg';
}

function pickPicture(out, type, data, mime) {
  if (!data || data.length < 64) return;
  if (!out.picture || (type === 3 && out.picture.type !== 3)) out.picture = { type, mime: sniff(data, mime), data };
}

const lrcStamp = ms => {
  const t = Math.max(0, ms) / 1000, m = Math.floor(t / 60), s = t - m * 60;
  return '[' + String(m).padStart(2, '0') + ':' + s.toFixed(2).padStart(5, '0') + ']';
};

function b64(str) {
  try {
    const s = atob(String(str).replace(/\s+/g, ''));
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  } catch (e) { return null; }
}

function flacPicture(b) {
  if (b.length < 32) return null;
  let p = 0;
  const type = be32(b, p); p += 4;
  const ml = be32(b, p); p += 4;
  const mime = ascii(b, p, ml); p += ml;
  const dl = be32(b, p); p += 4 + dl;
  p += 16;
  const len = be32(b, p); p += 4;
  if (len <= 0 || p + len > b.length) return null;
  return { type, mime, data: b.subarray(p, p + len) };
}

// Étiquettes de type « clé = valeur » (Vorbis, TXXX, MP4 libres)
function setTag(key, val, out) {
  key = String(key).trim().toUpperCase();
  val = String(val || '').replace(/\0+$/, '').trim();
  if (!val) return;
  switch (key) {
    case 'TITLE': put(out, 'title', val); break;
    case 'ARTIST': out.artist = out.artist ? out.artist + ' / ' + val : val; break;
    case 'ALBUM': put(out, 'album', val); break;
    case 'ALBUMARTIST': case 'ALBUM ARTIST': case 'ALBUM_ARTIST': put(out, 'albumArtist', val); break;
    case 'TRACKNUMBER': case 'TRACK': put(out, 'track', val); break;
    case 'DISCNUMBER': case 'DISC': put(out, 'disc', val); break;
    case 'DATE': case 'YEAR': case 'ORIGINALDATE': put(out, 'year', val); break;
    case 'GENRE': out.genre = out.genre ? out.genre + ' / ' + val : val; break;
    case 'LYRICS': case 'UNSYNCEDLYRICS': case 'UNSYNCED LYRICS': put(out, 'lyrics', val); break;
    case 'SYNCEDLYRICS': put(out, 'syncedLyrics', val); break;
    case 'REPLAYGAIN_TRACK_GAIN': put(out, 'rgTrack', parseFloat(val)); break;
    case 'REPLAYGAIN_ALBUM_GAIN': put(out, 'rgAlbum', parseFloat(val)); break;
    case 'REPLAYGAIN_TRACK_PEAK': put(out, 'rgPeak', parseFloat(val)); break;
    case 'METADATA_BLOCK_PICTURE': { const b = b64(val); const pic = b && flacPicture(b); if (pic) pickPicture(out, pic.type, pic.data, pic.mime); break; }
    case 'COVERARTMIME': out.coverMime = val; break;
    case 'COVERART': { const b = b64(val); if (b) pickPicture(out, 3, b, out.coverMime); break; }
  }
}

// ---------- ID3v2 ----------
const ID3_TEXT = {
  TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TPE2: 'albumArtist', TP2: 'albumArtist',
  TALB: 'album', TAL: 'album', TRCK: 'track', TRK: 'track', TPOS: 'disc', TPA: 'disc',
  TYER: 'year', TYE: 'year', TDRC: 'year', TDOR: 'origYear', TORY: 'origYear', TCON: 'genre', TCO: 'genre', TLEN: 'tlen', TLE: 'tlen'
};

function id3Frame(id, fd, out) {
  const enc = fd[0];
  const key = ID3_TEXT[id];
  if (key) {
    const vals = decodeText(fd.subarray(1), enc).split('\0').map(x => x.trim()).filter(Boolean);
    if (vals.length) put(out, key, key === 'artist' || key === 'genre' ? vals.join(' / ') : vals[0]);
    return;
  }
  switch (id) {
    case 'APIC': {
      const m = fd.indexOf(0, 1);
      if (m < 0) return;
      const mime = ascii(fd, 1, m - 1), type = fd[m + 1];
      const [, after] = term(fd, m + 2, enc);
      pickPicture(out, type, fd.subarray(after), mime);
      return;
    }
    case 'PIC': {
      const fmt = ascii(fd, 1, 3), type = fd[4];
      const [, after] = term(fd, 5, enc);
      pickPicture(out, type, fd.subarray(after), fmt);
      return;
    }
    case 'USLT': case 'ULT': {
      const [, after] = term(fd, 4, enc);
      put(out, 'lyrics', decodeText(fd.subarray(after), enc));
      return;
    }
    case 'SYLT': case 'SLT': {
      if (fd[4] !== 2) return;                 // horodatage en millisecondes uniquement
      let [, p] = term(fd, 6, enc);
      const lines = [];
      while (p < fd.length) {
        const [e, n] = term(fd, p, enc);
        if (n + 4 > fd.length) break;
        const text = decodeText(fd.subarray(p, e), enc).replace(/^\n/, '');
        lines.push(lrcStamp(be32(fd, n)) + text);
        p = n + 4;
      }
      if (lines.length) put(out, 'syncedLyrics', lines.join('\n'));
      return;
    }
    case 'TXXX': case 'TXX': {
      const [e, n] = term(fd, 1, enc);
      setTag(decodeText(fd.subarray(1, e), enc), decodeText(fd.subarray(n), enc), out);
    }
  }
}

function parseID3(u, out) {
  if (u.length < 10 || ascii(u, 0, 3) !== 'ID3') return 0;
  const ver = u[3], flags = u[5], tagSize = synch(u, 6);
  let d = u.subarray(10, Math.min(u.length, 10 + tagSize));
  if ((flags & 0x80) && ver < 4) d = unsync(d);
  let p = 0;
  if ((flags & 0x40) && ver >= 3) p = ver === 3 ? 4 + be32(d, 0) : synch(d, 0);
  const v2 = ver === 2, idLen = v2 ? 3 : 4, hLen = v2 ? 6 : 10;
  const okAt = o => o + idLen > d.length || d[o] === 0 || /^[A-Z0-9]+$/.test(ascii(d, o, idLen));
  while (p + hLen <= d.length) {
    if (d[p] === 0) break;                     // remplissage
    const id = ascii(d, p, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let fs;
    if (v2) fs = (d[p + 3] << 16) | (d[p + 4] << 8) | d[p + 5];
    else if (ver === 4) {
      fs = synch(d, p + 4);
      const alt = be32(d, p + 4);                // certains logiciels écrivent une taille non « synchsafe »
      if (alt !== fs && !okAt(p + hLen + fs) && okAt(p + hLen + alt)) fs = alt;
    } else fs = be32(d, p + 4);
    const fl = v2 ? 0 : be16(d, p + 8);
    const s = p + hLen, e = s + fs;
    if (fs <= 0 || e > d.length) break;
    let fd = d.subarray(s, e), skip = false;
    if (ver === 3) { if (fl & 0xC0) skip = true; else if (fl & 0x20) fd = fd.subarray(1); }
    if (ver === 4) {
      if (fl & 0x0C) skip = true;
      else { if (fl & 0x40) fd = fd.subarray(1); if (fl & 0x01) fd = fd.subarray(4); if (fl & 0x02) fd = unsync(fd); }
    }
    if (!skip && fd.length) { try { id3Frame(id, fd, out); } catch (err) { /* cadre illisible ignoré */ } }
    p = e;
  }
  return 10 + tagSize + (flags & 0x10 ? 10 : 0);
}

async function readID3v1(file, out) {
  if (file.size < 128) return;
  const b = await bytes(file, file.size - 128, 128);
  if (ascii(b, 0, 3) !== 'TAG') return;
  const s = (o, n) => D_LATIN.decode(b.subarray(o, o + n)).replace(/\0.*$/s, '').trim();
  put(out, 'title', s(3, 30));
  put(out, 'artist', s(33, 30));
  put(out, 'album', s(63, 30));
  put(out, 'year', s(93, 4));
  if (b[125] === 0 && b[126]) put(out, 'track', String(b[126]));
  if (GENRES[b[127]]) put(out, 'genre', GENRES[b[127]]);
}

// ---------- FLAC ----------
function vorbisComments(b, out) {
  let p = 0;
  const vl = le32(b, p); p += 4 + vl;
  const n = le32(b, p); p += 4;
  for (let i = 0; i < n && p + 4 <= b.length; i++) {
    const l = le32(b, p); p += 4;
    if (p + l > b.length) break;
    const s = D_UTF8.decode(b.subarray(p, p + l)); p += l;
    const eq = s.indexOf('=');
    if (eq > 0) setTag(s.slice(0, eq), s.slice(eq + 1), out);
  }
}

async function readFlac(file, start, out) {
  let p = start + 4;
  for (let guard = 0; guard < 128; guard++) {
    const h = await bytes(file, p, 4);
    if (h.length < 4) break;
    const last = h[0] & 0x80, type = h[0] & 0x7f, len = (h[1] << 16) | (h[2] << 8) | h[3];
    if (type === 0) {
      const b = await bytes(file, p + 4, 34);
      const sr = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
      const total = (b[13] & 0x0f) * 4294967296 + be32(b, 14);
      if (sr && total) out.duration = total / sr;
    } else if (type === 4) {
      vorbisComments(await bytes(file, p + 4, Math.min(len, 8 << 20)), out);
    } else if (type === 6 && len < (24 << 20)) {
      const pic = flacPicture(await bytes(file, p + 4, len));
      if (pic) pickPicture(out, pic.type, pic.data, pic.mime);
    }
    p += 4 + len;
    if (last) break;
  }
}

// ---------- OGG (Vorbis, Opus) ----------
async function readOgg(file, out) {
  const max = Math.min(file.size, 16 << 20);
  let buf = await bytes(file, 0, Math.min(max, 256 << 10));
  const ensure = async n => {
    while (n > buf.length && buf.length < max) {
      const more = await bytes(file, buf.length, 1 << 20);
      if (!more.length) break;
      const nb = new Uint8Array(buf.length + more.length);
      nb.set(buf); nb.set(more, buf.length); buf = nb;
    }
    return n <= buf.length;
  };
  const packets = [];
  let pos = 0, serial = null, cur = [];
  while (packets.length < 2) {
    if (!await ensure(pos + 27) || ascii(buf, pos, 4) !== 'OggS') break;
    const segs = buf[pos + 26];
    if (!await ensure(pos + 27 + segs)) break;
    const table = buf.slice(pos + 27, pos + 27 + segs);
    const bodyLen = table.reduce((a, v) => a + v, 0);
    if (!await ensure(pos + 27 + segs + bodyLen)) break;
    const ser = le32(buf, pos + 14);
    if (serial === null) serial = ser;
    let q = pos + 27 + segs;
    if (ser === serial) {
      for (const lace of table) {
        cur.push(buf.slice(q, q + lace)); q += lace;
        if (lace < 255) {
          const total = cur.reduce((a, c) => a + c.length, 0), pk = new Uint8Array(total);
          let o = 0; for (const c of cur) { pk.set(c, o); o += c.length; }
          packets.push(pk); cur = [];
          if (packets.length >= 2) break;
        }
      }
    }
    pos += 27 + segs + bodyLen;
  }
  if (packets.length < 2) return;
  let rate = 0, preSkip = 0;
  const id = packets[0], tags = packets[1];
  if (ascii(id, 1, 6) === 'vorbis') rate = le32(id, 12);
  else if (ascii(id, 0, 8) === 'OpusHead') { rate = 48000; preSkip = id[10] | (id[11] << 8); }
  if (tags[0] === 3 && ascii(tags, 1, 6) === 'vorbis') vorbisComments(tags.subarray(7), out);
  else if (ascii(tags, 0, 8) === 'OpusTags') vorbisComments(tags.subarray(8), out);
  if (rate) {                                   // durée : position du dernier paquet
    const tail = await bytes(file, file.size - 65536, 65536);
    for (let i = tail.length - 27; i >= 0; i--) {
      if (tail[i] === 0x4F && ascii(tail, i, 4) === 'OggS' && le32(tail, i + 14) === serial) {
        const g = le32(tail, i + 6) + le32(tail, i + 10) * 4294967296;
        if (g > preSkip) out.duration = (g - preSkip) / rate;
        break;
      }
    }
  }
}

// ---------- MP4 / M4A ----------
async function readMp4(file, out) {
  let p = 0, moov = null;
  for (let guard = 0; guard < 4096 && p + 8 <= file.size; guard++) {
    const h = await bytes(file, p, 16);
    let size = be32(h, 0), hdr = 8;
    const type = ascii(h, 4, 4);
    if (size === 1) { size = be32(h, 8) * 4294967296 + be32(h, 12); hdr = 16; }
    else if (size === 0) size = file.size - p;
    if (size < hdr) break;
    if (type === 'moov') { moov = { p, size }; break; }
    p += size;
  }
  if (!moov || moov.size > (96 << 20)) return;
  const m = await bytes(file, moov.p, moov.size);
  const kids = (s, e) => {
    const list = [];
    let q = s;
    while (q + 8 <= e) {
      let size = be32(m, q), hdr = 8;
      const type = ascii(m, q + 4, 4);
      if (size === 1) { size = be32(m, q + 8) * 4294967296 + be32(m, q + 12); hdr = 16; }
      else if (size === 0) size = e - q;
      if (size < hdr || q + size > e) break;
      list.push({ type, s: q + hdr, e: q + size });
      q += size;
    }
    return list;
  };
  const top = kids(8, m.length);
  const mvhd = top.find(a => a.type === 'mvhd');
  if (mvhd) {
    const v1 = m[mvhd.s] === 1;
    const ts = be32(m, mvhd.s + (v1 ? 20 : 12));
    const du = v1 ? be32(m, mvhd.s + 24) * 4294967296 + be32(m, mvhd.s + 28) : be32(m, mvhd.s + 16);
    if (ts) out.duration = du / ts;
  }
  const udta = top.find(a => a.type === 'udta');
  if (!udta) return;
  const meta = kids(udta.s, udta.e).find(a => a.type === 'meta');
  if (!meta) return;
  const ms = ascii(m, meta.s + 4, 4) === 'hdlr' ? meta.s : meta.s + 4;
  const ilst = kids(ms, meta.e).find(a => a.type === 'ilst');
  if (!ilst) return;
  for (const it of kids(ilst.s, ilst.e)) {
    const ch = kids(it.s, it.e);
    const data = ch.find(a => a.type === 'data');
    if (!data) continue;
    const dtype = be32(m, data.s) & 0xffffff;
    const v = m.subarray(data.s + 8, data.e);
    const text = () => D_UTF8.decode(v);
    switch (it.type) {
      case '©nam': put(out, 'title', text()); break;
      case '©ART': put(out, 'artist', text()); break;
      case 'aART': put(out, 'albumArtist', text()); break;
      case '©alb': put(out, 'album', text()); break;
      case '©day': put(out, 'year', text()); break;
      case '©gen': put(out, 'genre', text()); break;
      case 'gnre': { const g = be16(v, 0); if (g > 0 && GENRES[g - 1]) put(out, 'genre', GENRES[g - 1]); break; }
      case 'trkn': if (v.length >= 4 && be16(v, 2)) put(out, 'track', String(be16(v, 2))); break;
      case 'disk': if (v.length >= 4 && be16(v, 2)) put(out, 'disc', String(be16(v, 2))); break;
      case '©lyr': put(out, 'lyrics', text()); break;
      case 'covr': pickPicture(out, 3, v, dtype === 14 ? 'image/png' : 'image/jpeg'); break;
      case '----': {
        const nm = ch.find(a => a.type === 'name');
        if (nm) setTag(D_UTF8.decode(m.subarray(nm.s + 4, nm.e)), text(), out);
        break;
      }
    }
  }
}

// ---------- WAV ----------
async function readWav(file, out) {
  let p = 12;
  for (let guard = 0; guard < 64 && p + 8 <= file.size; guard++) {
    const h = await bytes(file, p, 12);
    const id = ascii(h, 0, 4), size = le32(h, 4);
    if (id === 'LIST' && ascii(h, 8, 4) === 'INFO' && size < (1 << 20)) {
      const b = await bytes(file, p + 12, size - 4);
      let q = 0;
      while (q + 8 <= b.length) {
        const sid = ascii(b, q, 4), sl = le32(b, q + 4);
        const key = { INAM: 'title', IART: 'artist', IPRD: 'album', ICRD: 'year', IGNR: 'genre', ITRK: 'track', IPRT: 'track' }[sid];
        if (key) put(out, key, D_UTF8.decode(b.subarray(q + 8, q + 8 + sl)));
        q += 8 + sl + (sl & 1);
      }
    } else if ((id === 'id3 ' || id === 'ID3 ') && size < (24 << 20)) {
      parseID3(await bytes(file, p + 8, size), out);
    }
    p += 8 + size + (size & 1);
  }
}

// ---------- Synthèse ----------
function finish(o, name) {
  const clean = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v);
  const base = String(name || '').replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  let title = clean(o.title), artist = clean(o.artist), track = o.track;
  if (!title) {
    let rest = base;
    const m = rest.match(/^(\d{1,3})(?:\s*[-.)]\s*|\s+)(.+)$/);
    if (m) { if (!track) track = m[1]; rest = m[2]; }
    const parts = rest.split(/\s+-\s+/);
    if (parts.length >= 2 && !artist) { artist = parts[0].trim(); title = parts.slice(1).join(' - ').trim(); }
    else title = rest;
  }
  const num = v => { const n = parseInt(String(v == null ? '' : v), 10); return Number.isFinite(n) && n > 0 ? n : null; };
  let genre = clean(o.genre);
  if (genre) {
    genre = genre.replace(/^\((\d+)\)(.*)$/, (all, n, rest) => rest.trim() || GENRES[+n] || all)
      .replace(/^(\d+)$/, (all, n) => GENRES[+n] || all);
  }
  const year = (String(o.year || o.origYear || '').match(/\d{4}/) || [])[0];
  const fin = v => (Number.isFinite(v) ? v : null);
  const duration = o.duration || (o.tlen ? parseInt(o.tlen, 10) / 1000 : null);
  return {
    title: title || base || 'Sans titre',
    artist: artist || null,
    album: clean(o.album) || null,
    albumArtist: clean(o.albumArtist) || null,
    track: num(track),
    disc: num(o.disc),
    year: year ? +year : null,
    genre: genre || null,
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    picture: o.picture || null,
    lyrics: o.syncedLyrics || o.lyrics || null,
    rgTrack: fin(o.rgTrack), rgAlbum: fin(o.rgAlbum), rgPeak: fin(o.rgPeak)
  };
}

export async function readTags(file) {
  const out = {};
  try {
    const h = await bytes(file, 0, 12);
    if (ascii(h, 0, 3) === 'ID3') {
      const size = synch(h, 6) + 10 + (h[5] & 0x10 ? 10 : 0);
      parseID3(await bytes(file, 0, Math.min(size, 24 << 20)), out);
      if (ascii(await bytes(file, size, 4), 0, 4) === 'fLaC') await readFlac(file, size, out);
    } else if (ascii(h, 0, 4) === 'fLaC') await readFlac(file, 0, out);
    else if (ascii(h, 0, 4) === 'OggS') await readOgg(file, out);
    else if (ascii(h, 4, 4) === 'ftyp') await readMp4(file, out);
    else if (ascii(h, 0, 4) === 'RIFF' && ascii(h, 8, 4) === 'WAVE') await readWav(file, out);
    if (!out.title) await readID3v1(file, out);
  } catch (e) { /* étiquettes illisibles : on se rabat sur le nom du fichier */ }
  return finish(out, file.name);
}

// ---------- Paroles .lrc ----------
export const hasStamps = text => /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(String(text || ''));

export function parseLrc(text) {
  const lines = [], meta = {};
  let offset = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const off = line.match(/^\[offset:\s*([+-]?\d+)\s*\]$/i);
    if (off) { offset = parseInt(off[1], 10) / 1000; continue; }
    const mt = line.match(/^\[(ti|ar|al|length|by|re|ve|au):(.*)\]$/i);
    if (mt) { meta[mt[1].toLowerCase()] = mt[2].trim(); continue; }
    const stamps = [];
    let rest = line, m;
    while ((m = rest.match(/^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/))) {
      stamps.push(parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(':', '.')));
      rest = rest.slice(m[0].length);
    }
    if (!stamps.length) continue;
    const txt = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();
    for (const s of stamps) lines.push({ t: Math.max(0, s - offset), text: txt });
  }
  lines.sort((a, b) => a.t - b.t);
  return { lines, meta, synced: lines.length > 0 };
}
