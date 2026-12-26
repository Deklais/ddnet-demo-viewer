// Demo container: header, chunk index, huffman, varints, snapshots, messages.
// Written from the format used by DDNet (src/engine/shared/{demo,snapshot,huffman,compression}.cpp).

export const TICKS = 50;

/* ---------- huffman ---------- */
const FREQ = [1 << 30, 4545, 2657, 431, 1950, 919, 444, 482, 2244, 617, 838, 542, 715, 1814, 304, 240, 754, 212, 647, 186,
  283, 131, 146, 166, 543, 164, 167, 136, 179, 859, 363, 113, 157, 154, 204, 108, 137, 180, 202, 176,
  872, 404, 168, 134, 151, 111, 113, 109, 120, 126, 129, 100, 41, 20, 16, 22, 18, 18, 17, 19,
  16, 37, 13, 21, 362, 166, 99, 78, 95, 88, 81, 70, 83, 284, 91, 187, 77, 68, 52, 68,
  59, 66, 61, 638, 71, 157, 50, 46, 69, 43, 11, 24, 13, 19, 10, 12, 12, 20, 14, 9,
  20, 20, 10, 10, 15, 15, 12, 12, 7, 19, 15, 14, 13, 18, 35, 19, 17, 14, 8, 5,
  15, 17, 9, 15, 14, 18, 8, 10, 2173, 134, 157, 68, 188, 60, 170, 60, 194, 62, 175, 71,
  148, 67, 167, 78, 211, 67, 156, 69, 1674, 90, 174, 53, 147, 89, 181, 51, 174, 63, 163, 80,
  167, 94, 128, 122, 223, 153, 218, 77, 200, 110, 190, 73, 174, 69, 145, 66, 277, 143, 141, 60,
  136, 53, 180, 57, 142, 57, 158, 61, 166, 112, 152, 92, 26, 22, 21, 28, 20, 26, 30, 21,
  32, 27, 20, 17, 23, 21, 30, 22, 22, 21, 27, 25, 17, 27, 23, 18, 39, 26, 15, 21,
  12, 18, 18, 27, 20, 18, 15, 19, 11, 17, 33, 12, 18, 15, 19, 18, 16, 26, 17, 18,
  9, 10, 25, 22, 22, 17, 20, 16, 6, 16, 15, 20, 14, 18, 24, 335, 1];
const EOF_SYM = 256, LUT_BITS = 10;
const L0 = new Int16Array(513).fill(-1), L1 = new Int16Array(513).fill(-1);
const lutNode = new Int16Array(1 << LUT_BITS), lutLen = new Uint8Array(1 << LUT_BITS);
(function build() {
  let left = FREQ.map((f, id) => ({ id, f }));
  let n = 257;
  while (left.length > 1) {
    left.sort((a, b) => b.f - a.f); // stable
    const a = left.pop(), b = left[left.length - 1];
    L0[n] = a.id; L1[n] = b.id;
    left[left.length - 1] = { id: n, f: a.f + b.f };
    n++;
  }
  const root = n - 1;
  for (let i = 0; i < 1 << LUT_BITS; i++) {
    let node = root, k = 0;
    while (k < LUT_BITS && node > EOF_SYM) { node = (i >> k) & 1 ? L1[node] : L0[node]; k++; }
    lutNode[i] = node; lutLen[i] = k;
  }
})();

const huffOut = new Uint8Array(1 << 18);
function huffman(src, pos, end) {
  let bits = 0, count = 0, o = 0;
  for (;;) {
    while (count < 24 && pos < end) { bits |= src[pos++] << count; count += 8; }
    let node = lutNode[bits & 1023];
    const len = lutLen[bits & 1023];
    bits >>>= len; count -= len;
    while (node > EOF_SYM) {
      if (count <= 0) {
        if (pos >= end) return -1;
        while (count < 24 && pos < end) { bits |= src[pos++] << count; count += 8; }
      }
      node = bits & 1 ? L1[node] : L0[node];
      bits >>>= 1; count--;
    }
    if (node === EOF_SYM) return o;
    if (count < 0 || o >= huffOut.length) return -1;
    huffOut[o++] = node;
  }
}

/* ---------- varint ---------- */
const intOut = new Int32Array(1 << 17);
function unpackInts(src, size) {
  let p = 0, n = 0;
  while (p < size && n < intOut.length) {
    let b = src[p++];
    const sign = -((b >> 6) & 1);
    let v = b & 63, shift = 6;
    while (b & 128 && shift <= 27) {
      if (p >= size) return n;
      b = src[p++];
      v |= (b & (shift === 27 ? 15 : 127)) << shift;
      shift += 7;
    }
    intOut[n++] = v ^ sign;
  }
  return n;
}

/* ---------- snapshots: Map<key, Int32Array>, key = type << 16 | id ---------- */
// Item sizes (in ints) of the non-extended net objects; everything else carries its size.
const SIZES = [0, 10, 6, 5, 4, 3, 8, 4, 15, 22, 5, 17, 3, 2, 2, 2, 2, 3, 3, 3, 3];

function readFull(d, n) {
  const dataSize = d[0], items = d[1], base = 2 + items;
  if (items < 0 || items > 1 << 14 || base + dataSize / 4 > n) return null;
  const snap = new Map();
  for (let i = 0; i < items; i++) {
    const from = d[2 + i] >> 2, to = (i + 1 < items ? d[3 + i] : dataSize) >> 2;
    if (from < 0 || to <= from || base + to > n) return null;
    snap.set(d[base + from], d.slice(base + from + 1, base + to));
  }
  return snap;
}

function readDelta(prev, d, n) {
  const del = d[0], upd = d[1];
  let p = 3;
  if (del < 0 || p + del > n) return null;
  const snap = new Map(prev);
  for (let i = 0; i < del; i++) snap.delete(d[p++]);
  for (let i = 0; i < upd; i++) {
    if (p + 2 > n) return null;
    const type = d[p++], id = d[p++];
    const size = SIZES[type] || d[p++];
    if (size < 0 || p + size > n) return null;
    const key = (type << 16) | id, old = prev.get(key), out = d.slice(p, p + size);
    if (old && old.length === size) for (let k = 0; k < size; k++) out[k] = (out[k] + old[k]) | 0;
    p += size;
    snap.set(key, out);
  }
  return snap;
}

/* ---------- extended (uuid) types ---------- */
export const OBJ = {
  PROJECTILE: 2, LASER: 3, PICKUP: 4, FLAG: 5, GAMEINFO: 6, GAMEDATA: 7, CHARACTER: 9, PLAYERINFO: 10,
  CLIENTINFO: 11, SPECTATORINFO: 12, EXPLOSION: 14, SPAWN: 15, HAMMERHIT: 16, DEATH: 17,
  X_CHARACTER: 1001, X_PLAYER: 1002, X_PROJECTILE: 1003, X_LASER: 1004, X_DDPROJECTILE: 1005, X_PICKUP: 1006,
  X_ENTITY: 1007,
};
const UUID = {
  '76ce455bf9eb3a48add7e04b941d045c': OBJ.X_CHARACTER,
  '22ca938d13803e2b9e7bd2558ea6be11': OBJ.X_PLAYER,
  '0e6db85c2b61386fbbf2d0d0471b9272': OBJ.X_PROJECTILE,
  '29de68a2692831b88360a2307e0d844f': OBJ.X_LASER,
  '6550fbcef3173b318ffed2b37f3ab40e': OBJ.X_DDPROJECTILE,
  'ea5e4a5158fb368496e4e0d267f4ca65': OBJ.X_PICKUP,
  '2de9aec332e439868f7ee7459da7f535': OBJ.X_ENTITY,
};
const MSG_TEAMS = 'a091961a95e83744bb605eac9bd563c6', MSG_FINISH = 'c915ba680a493324915a7a6220cecf33';
const SHA_EXT = '6be6da4acebd380c9b5b1289c842d780';
const hex = (a) => Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');

/** Groups a raw snapshot by object type: Map<type, Map<id, Int32Array>> */
export function groupSnap(snap) {
  const ext = new Map();
  for (const [key, d] of snap) {
    if (key >> 16 !== 0 || d.length < 4) continue;
    let h = '';
    for (let i = 0; i < 4; i++) h += (d[i] >>> 0).toString(16).padStart(8, '0');
    ext.set(key & 0xffff, UUID[h] || 0);
  }
  const out = new Map();
  for (const [key, d] of snap) {
    let type = key >> 16;
    if (type >= 0x4000) type = ext.get(type) || 0;
    if (!type) continue;
    let g = out.get(type);
    if (!g) out.set(type, (g = new Map()));
    g.set(key & 0xffff, d);
  }
  return out;
}

const utf8 = new TextDecoder();
export function intsToStr(d, from, count) {
  const b = [];
  for (let i = from; i < from + count; i++)
    for (let s = 24; s >= 0; s -= 8) {
      const c = (((d[i] >> s) & 255) - 128) & 255;
      if (!c) return utf8.decode(new Uint8Array(b));
      b.push(c);
    }
  b.pop(); // the last byte is always the terminator
  return utf8.decode(new Uint8Array(b));
}

/* ---------- network messages ---------- */
class Unpacker {
  constructor(b) { this.b = b; this.p = 0; this.err = false; }
  int() {
    const b = this.b;
    if (this.p >= b.length) { this.err = true; return 0; }
    let c = b[this.p++];
    const sign = -((c >> 6) & 1);
    let v = c & 63, shift = 6;
    while (c & 128 && shift <= 27) {
      if (this.p >= b.length) { this.err = true; return 0; }
      c = b[this.p++];
      v |= (c & (shift === 27 ? 15 : 127)) << shift;
      shift += 7;
    }
    return v ^ sign;
  }
  str() {
    const s = this.p;
    while (this.p < this.b.length && this.b[this.p]) this.p++;
    if (this.p >= this.b.length) this.err = true;
    return utf8.decode(this.b.subarray(s, this.p++)).replace(/[\x00-\x09\x0b-\x1f]/g, ' ');
  }
  raw(n) { const r = this.b.subarray(this.p, this.p + n); this.p += n; return r; }
}

/* ---------- demo ---------- */
export class Demo {
  constructor(buffer) {
    const b = (this.b = new Uint8Array(buffer));
    const dv = new DataView(buffer);
    if (b.length < 176 || String.fromCharCode(...b.subarray(0, 6)) !== 'TWDEMO') throw new Error('not-demo');
    const str = (o, n) => { const s = b.subarray(o, o + n); const e = s.indexOf(0); return utf8.decode(e < 0 ? s : s.subarray(0, e)); };
    this.version = b[7];
    if (this.version < 3 || this.version > 6) throw new Error('version');
    this.netversion = str(8, 64);
    this.mapName = str(72, 64);
    this.timestamp = str(156, 20);
    if (this.netversion.startsWith('0.7')) throw new Error('sixup');
    const mapSize = dv.getUint32(136);
    let p = 176;
    this.markers = [];
    if (this.version > 3) {
      const n = Math.min(64, dv.getUint32(p));
      for (let i = 0; i < n; i++) this.markers.push(dv.getUint32(p + 4 + i * 4));
      p += 260;
    }
    if (this.version >= 6 && hex(b.subarray(p, p + 16)) === SHA_EXT) p += 48;
    this.map = mapSize ? buffer.slice(p, p + mapSize) : null;
    this.scan(p + mapSize);
    if (!this.ticks.length || this.key[0] !== 0) throw new Error('empty');
    this.first = this.ticks[0];
    this.last = this.ticks[this.ticks.length - 1];
    this.markers = this.markers.filter((t) => t >= this.first && t <= this.last);
    this.cache = new Map();
    this.pos = -1; this.raw = null;
  }

  /** Indexes every snapshot chunk and decodes all messages up front, so seeking is stateless. */
  scan(p) {
    const b = this.b, end = b.length;
    const ticks = [], off = [], size = [], full = [], key = [];
    let tick = -1, lastKey = 0;
    this.chat = []; this.emotes = []; this.teams = []; this.tunes = []; this.broadcasts = []; this.finishes = [];
    while (p < end) {
      const c = b[p++];
      if (c & 0x80) {
        const legacy = c & 0x3f;
        if (this.version < 5 && legacy) tick += legacy;
        else if (this.version >= 5 && c & 0x20) tick += c & 0x1f;
        else {
          if (p + 4 > end) break;
          tick = (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3];
          p += 4;
        }
        continue;
      }
      const type = (c >> 5) & 3;
      let s = c & 31;
      if (s === 30) s = b[p++];
      else if (s === 31) { s = b[p] | (b[p + 1] << 8); p += 2; }
      if (p + s > end) break; // truncated file: play what we have
      if (type === 1 || (type === 3 && ticks.length)) {
        if (type === 1) lastKey = ticks.length;
        if (ticks.length && ticks[ticks.length - 1] === tick) { // same tick twice: keep both only if needed
          tick += 0;
        }
        ticks.push(tick); off.push(p); size.push(s); full.push(type === 1); key.push(lastKey);
      } else if (type === 2) this.message(tick, p, s);
      p += s;
    }
    Object.assign(this, { ticks, off, size, full, key });
  }

  message(tick, p, s) {
    const n = huffman(this.b, p, p + s);
    if (n < 0) return;
    const ints = unpackInts(huffOut, n);
    const u = new Unpacker(new Uint8Array(intOut.buffer.slice(0, ints * 4)));
    const head = u.int();
    if (head & 1) return; // system message
    let id = head >> 1;
    if (id === 0) id = hex(u.raw(16));
    if (id === 3) {
      const team = u.int(), cid = u.int(), text = u.str();
      if (!u.err) this.chat.push({ tick, team, cid, text });
    } else if (id === 2) {
      const text = u.str();
      if (!u.err) this.broadcasts.push({ tick, text });
    } else if (id === 10) {
      const cid = u.int(), emoticon = u.int();
      if (!u.err) this.emotes.push({ tick, cid, emoticon });
    } else if (id === 6) {
      const v = [];
      while (v.length < 64) { const x = u.int(); if (u.err) break; v.push(x / 100); }
      this.tunes.push({ tick, v });
    } else if (id === MSG_TEAMS || id === 32) {
      const teams = [];
      while (teams.length < 128) { const t = u.int(); if (u.err) break; teams.push(t); }
      this.teams.push({ tick, teams });
    } else if (id === MSG_FINISH) {
      const cid = u.int(), time = u.int();
      if (!u.err) this.finishes.push({ tick, cid, time });
    }
  }

  /** Index of the last snapshot at or before `tick`. */
  indexAt(tick) {
    let lo = 0, hi = this.ticks.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.ticks[m] <= tick) lo = m; else hi = m - 1; }
    return lo;
  }

  decode(i) {
    const n = huffman(this.b, this.off[i], this.off[i] + this.size[i]);
    if (n < 0) return null;
    const ints = unpackInts(huffOut, n);
    return this.full[i] ? readFull(intOut, ints) : this.raw && readDelta(this.raw, intOut, ints);
  }

  /** Grouped snapshot by index. Sequential access is cheap; seeking replays from the last keyframe. */
  snap(i) {
    let s = this.cache.get(i);
    if (s) return s;
    let from = this.pos + 1;
    if (this.pos >= i || this.key[i] > this.pos) from = this.key[i];
    for (let k = from; k <= i; k++) {
      const r = this.decode(k);
      if (r) this.raw = r;
      this.pos = k;
    }
    s = groupSnap(this.raw);
    s.tick = this.ticks[i]; s.index = i;
    this.cache.set(i, s);
    if (this.cache.size > 8) this.cache.delete(this.cache.keys().next().value);
    return s;
  }
}

/** Last element of a tick-sorted event list at or before `tick`; returns its index or -1. */
export function lastBefore(list, tick) {
  let lo = -1, hi = list.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (list[m].tick <= tick) lo = m; else hi = m - 1; }
  return lo;
}
