// Teeworlds/DDNet map (datafile) reader and the bits of physics needed for playback.

const BEZIER_UUID = [0x3ab4f84d, 0xd9cc3c78 | 0, 0xb5850d6c | 0, 0xcdb2e25c | 0];

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const w = ds.writable.getWriter();
  w.write(bytes).catch(() => {}); w.close().catch(() => {});
  const r = ds.readable.getReader(), parts = [];
  let n = 0;
  try {
    for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); n += value.length; }
  } catch { /* damaged block: use what was unpacked */ }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of parts) { out.set(c, o); o += c.length; }
  return out;
}

const utf8 = new TextDecoder();
const cstr = (b) => { const e = b.indexOf(0); return utf8.decode(e < 0 ? b : b.subarray(0, e)); };

export async function loadMap(buffer) {
  const dv = new DataView(buffer);
  const magic = dv.getUint32(0);
  if (magic !== 0x44415441 && magic !== 0x41544144) throw new Error('map');
  const I = (o) => dv.getInt32(o, true);
  const version = I(4), nTypes = I(16), nItems = I(20), nData = I(24), itemSize = I(28);
  let p = 36;
  const types = [];
  for (let i = 0; i < nTypes; i++, p += 12) types.push({ type: I(p), start: I(p + 4), num: I(p + 8) });
  const itemOff = p; p += nItems * 4;
  const dataOff = p; p += nData * 4;
  if (version === 4) p += nData * 4; // uncompressed sizes
  const items = p, data = p + itemSize;

  const item = (i) => { const o = items + I(itemOff + i * 4); return new Int32Array(buffer.slice(o + 8, o + 8 + I(o + 4))); };
  const ofType = (t) => {
    const e = types.find((x) => x.type === t), out = [];
    if (e) for (let i = 0; i < e.num; i++) out.push(item(e.start + i));
    return out;
  };
  const blocks = new Map();
  const block = (i) => {
    if (i < 0 || i >= nData) return Promise.resolve(new Uint8Array(0));
    if (!blocks.has(i)) {
      const s = data + I(dataOff + i * 4), e = i + 1 < nData ? data + I(dataOff + i * 4 + 4) : buffer.byteLength;
      const raw = new Uint8Array(buffer.slice(s, e));
      blocks.set(i, version === 4 ? inflate(raw) : Promise.resolve(raw));
    }
    return blocks.get(i);
  };

  const images = await Promise.all(ofType(2).map(async (d) => {
    const im = { w: d[1], h: d[2], external: !!d[3], name: cstr(await block(d[4])), data: null };
    if (!im.external) {
      im.data = await block(d[5]);
      if (im.data.length < im.w * im.h * 4) im.data = null; // RGB leftovers of ancient maps
    }
    return im;
  }));

  // envelopes
  const envItems = ofType(3);
  const pts = ofType(6)[0] || new Int32Array(0);
  const upstream = envItems.some((e) => e[0] >= 3);
  const stride = upstream ? 22 : 6;
  let bez = null;
  if (!upstream) {
    const helper = types.find((t) => t.type === 0xffff);
    if (helper) for (let i = 0; i < helper.num; i++) {
      const o = items + I(itemOff + (helper.start + i) * 4), d = item(helper.start + i);
      if (BEZIER_UUID.every((v, k) => d[k] === v)) bez = ofType(I(o) & 0xffff)[0] || null;
    }
  }
  const envelopes = envItems.map((e) => {
    const points = [];
    for (let i = 0; i < e[3]; i++) {
      const k = (e[2] + i) * stride;
      if (k + 6 > pts.length) break;
      const pt = { t: pts[k], curve: pts[k + 1], v: [0, 1, 2, 3].map((c) => pts[k + 2 + c] / 1024) };
      const src = upstream ? pts : bez, q = upstream ? k + 6 : (e[2] + i) * 16;
      if (src && q + 16 <= src.length) pt.bez = src.slice(q, q + 16);
      points.push(pt);
    }
    return { channels: e[1], points, sync: e[0] >= 2 && !!e[12] };
  });

  // groups and layers
  const layerItems = ofType(5);
  const map = { images, envelopes, groups: [], game: null, front: null, tele: null, sw: null, width: 0, height: 0 };
  for (const g of ofType(4)) {
    const group = {
      ox: g[1], oy: g[2], px: g[3], py: g[4],
      clip: g[0] >= 2 && g[7] ? [g[8], g[9], g[10], g[11]] : null, layers: [], isGame: false,
    };
    map.groups.push(group);
    for (let i = g[5]; i < g[5] + g[6]; i++) {
      const l = layerItems[i];
      if (!l) continue;
      if (l[1] === 2) {
        const v = l[3], w = l[4], h = l[5], flags = l[6];
        const x = v <= 2 ? 15 : 18;
        const src = flags & 2 ? l[x] : flags & 8 ? l[x + 2] : flags & 16 ? l[x + 3] : l[14];
        const kind = flags & 1 ? 'game' : flags & 2 ? 'tele' : flags & 4 ? 'speedup' : flags & 8 ? 'front' : flags & 16 ? 'sw' : flags & 32 ? 'tune' : '';
        if (kind === 'speedup' || kind === 'tune' || w <= 0 || h <= 0) continue;
        const raw = await block(src);
        const cells = new Uint8Array(w * h * 2); // index, flags
        if (kind === 'tele') for (let k = 0; k < w * h && k * 2 + 1 < raw.length; k++) cells[k * 2] = raw[k * 2 + 1];
        else if (kind === 'sw') for (let k = 0; k < w * h && k * 4 + 3 < raw.length; k++) { cells[k * 2] = raw[k * 4 + 1] === 22 ? 8 : raw[k * 4 + 1]; cells[k * 2 + 1] = raw[k * 4 + 2]; }
        else if (v > 3) for (let s = 0, k = 0; s + 3 < raw.length && k < w * h; s += 4)
          for (let r = raw[s + 2]; r >= 0 && k < w * h; r--, k++) { cells[k * 2] = raw[s]; cells[k * 2 + 1] = raw[s + 1]; }
        else for (let k = 0; k < w * h && k * 4 + 3 < raw.length; k++) { cells[k * 2] = raw[k * 4]; cells[k * 2 + 1] = raw[k * 4 + 1]; }
        const layer = { type: 'tiles', kind, w, h, cells, color: [l[7] / 255, l[8] / 255, l[9] / 255, l[10] / 255], env: l[11], envOff: l[12], image: l[13] };
        if (kind) {
          map[kind] = layer;
          if (kind === 'game') { group.isGame = true; map.width = w; map.height = h; Object.assign(group, { ox: 0, oy: 0, px: 100, py: 100, clip: null }); }
        }
        group.layers.push(layer);
      } else if (l[1] === 3) {
        const raw = await block(l[5]);
        const n = Math.min(l[4], Math.floor(raw.length / 152));
        group.layers.push({ type: 'quads', n, q: new Int32Array(raw.buffer.slice(0, n * 152)), image: l[6] });
      }
    }
  }
  if (!map.game) throw new Error('map');
  map.solid = collision(map.game);
  return map;
}

/* ---------- envelopes ---------- */
function solveBezier(x, p0, p1, p2, p3) { // monotonic in x: bisection is enough
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const t = (lo + hi) / 2, s = 1 - t;
    if (s * s * s * p0 + 3 * s * s * t * p1 + 3 * s * t * t * p2 + t * t * t * p3 < x) lo = t; else hi = t;
  }
  return (lo + hi) / 2;
}

export function evalEnvelope(env, ms, out) {
  const P = env.points, n = P.length;
  if (!n) return;
  if (n === 1) { for (let c = 0; c < 4; c++) out[c] = P[0].v[c]; return; }
  const max = P[n - 1].t;
  ms = max > 0 ? ((ms % max) + max) % max : 0;
  let i = 0;
  while (i < n - 1 && !(ms >= P[i].t && ms < P[i + 1].t)) i++;
  if (i === n - 1) { for (let c = 0; c < 4; c++) out[c] = P[n - 1].v[c]; return; }
  const a = P[i], b = P[i + 1];
  let t = (ms - a.t) / (b.t - a.t);
  if (a.curve === 0) t = 0;
  else if (a.curve === 2) t = t * t * t;
  else if (a.curve === 3) { t = 1 - t; t = 1 - t * t * t; }
  else if (a.curve === 4) t = -2 * t * t * t + 3 * t * t;
  else if (a.curve === 5 && a.bez && b.bez) {
    const cl = (v) => Math.min(b.t, Math.max(a.t, v));
    for (let c = 0; c < 4; c++) {
      const k = solveBezier(ms, a.t, cl(a.t + a.bez[8 + c]), cl(b.t + b.bez[c]), b.t), s = 1 - k;
      const y1 = a.v[c] + a.bez[12 + c] / 1024, y2 = b.v[c] + b.bez[4 + c] / 1024;
      out[c] = s * s * s * a.v[c] + 3 * s * s * k * y1 + 3 * s * k * k * y2 + k * k * k * b.v[c];
    }
    return;
  }
  for (let c = 0; c < 4; c++) out[c] = a.v[c] + (b.v[c] - a.v[c]) * t;
}

/* ---------- collision + character extrapolation ---------- */
function collision({ w, h, cells }) {
  return (x, y) => {
    const tx = Math.min(w - 1, Math.max(0, Math.trunc(Math.round(x) / 32)));
    const ty = Math.min(h - 1, Math.max(0, Math.trunc(Math.round(y) / 32)));
    const t = cells[(ty * w + tx) * 2];
    return t === 1 || t === 3 ? t : 0;
  };
}

const box = (hit, x, y) => hit(x - 14, y - 14) || hit(x + 14, y - 14) || hit(x - 14, y + 14) || hit(x + 14, y + 14);

/** Servers skip character updates while the client can predict them; replays that prediction. */
export function evolve(src, tick, hit, tune) {
  const c = src.slice();
  const T = (i, d) => (tune && tune.length > i ? tune[i] : d);
  if (!c[0] || tick - c[0] > 150 || !hit) return c;
  const gSpeed = T(0, 10), gAcc = T(1, 2), gFric = T(2, 0.5), aSpeed = T(5, 5), aAcc = T(6, 1.5), aFric = T(7, 0.95);
  const hookLen = T(8, 380), hookFire = T(9, 80), dragAcc = T(10, 3), dragSpeed = T(11, 15), grav = T(12, 0.5);
  const rs = T(13, 550), rr = T(14, 2000), rc = T(15, 1.4);
  while (c[0] < tick) {
    c[0]++;
    let x = c[1], y = c[2], vx = c[3] / 256, vy = c[4] / 256;
    const dir = c[6];
    let hs = c[9], hx = c[11], hy = c[12];
    const ground = hit(x + 14, y + 19) || hit(x - 14, y + 19);
    vy += grav;
    const max = ground ? gSpeed : aSpeed, acc = ground ? gAcc : aAcc;
    if (ground) c[7] &= ~2;
    if (dir < 0) vx = vx < -max ? vx : Math.max(-max, vx - acc);
    else if (dir > 0) vx = vx > max ? vx : Math.min(max, vx + acc);
    else vx *= ground ? gFric : aFric;
    if (hs === 0) { c[8] = -1; hx = x; hy = y; }
    else if (hs >= 1 && hs < 3) hs++;
    else if (hs === 3) hs = -1;
    else if (hs === 4) {
      let nx = hx + (c[13] / 256) * hookFire, ny = hy + (c[14] / 256) * hookFire;
      const d = Math.hypot(nx - x, ny - y);
      if (d > hookLen) { hs = 1; nx = x + ((nx - x) / d) * hookLen; ny = y + ((ny - y) / d) * hookLen; }
      const end = Math.trunc(Math.hypot(nx - hx, ny - hy) + 1);
      for (let i = 0; i <= end; i++) {
        const px = hx + ((nx - hx) * i) / end, py = hy + ((ny - hy) * i) / end, t = hit(px, py);
        if (t) { nx = px; ny = py; if (hs === 4) hs = t === 3 ? 1 : 5; break; }
      }
      hx = nx; hy = ny;
    }
    if (hs === 5) {
      const d = Math.hypot(hx - x, hy - y);
      if (c[8] === -1 && d > 46) {
        let ax = ((hx - x) / d) * dragAcc, ay = ((hy - y) / d) * dragAcc;
        if (ay > 0) ay *= 0.3;
        ax *= (ax < 0 && dir < 0) || (ax > 0 && dir > 0) ? 0.95 : 0.75;
        const nl = Math.hypot(vx + ax, vy + ay);
        if (nl < dragSpeed || nl < Math.hypot(vx, vy)) { vx += ax; vy += ay; }
      }
      c[10]++;
      if (c[8] !== -1 && c[10] > 60) { c[8] = -1; hs = -1; hx = x; hy = y; }
    }
    // move
    const sp = Math.hypot(vx, vy) * 50, ramp = sp < rs ? 1 : 1 / Math.pow(rc, (sp - rs) / rr);
    vx *= ramp;
    const dist = Math.hypot(vx, vy), n = Math.trunc(dist);
    if (dist > 1e-5) {
      const f = 1 / (n + 1);
      for (let i = 0; i <= n && (vx || vy); i++) {
        let nx = x + vx * f, ny = y + vy * f;
        if (box(hit, nx, ny)) {
          let hits = 0;
          if (box(hit, x, ny)) { ny = y; vy = 0; hits++; }
          if (box(hit, nx, y)) { nx = x; vx = 0; hits++; }
          if (!hits) { nx = x; ny = y; vx = vy = 0; }
        }
        x = nx; y = ny;
      }
    }
    vx /= ramp;
    c[1] = Math.round(x); c[2] = Math.round(y); c[3] = Math.round(vx * 256); c[4] = Math.round(vy * 256);
    c[9] = hs; c[11] = Math.round(hx); c[12] = Math.round(hy);
  }
  return c;
}
