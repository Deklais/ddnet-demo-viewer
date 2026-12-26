import { loadImage, WHITE } from './gl.js';
import { evalEnvelope } from './map.js';

const loadedExternal = new Map();
const external = (name) => {
  if (!/^[\w.\- ]+$/.test(name)) return Promise.reject();
  if (!loadedExternal.has(name)) loadedExternal.set(name, loadImage(`data/mapres/${encodeURIComponent(name)}.png`));
  return loadedExternal.get(name);
};

export class MapRenderer {
  constructor(gl, map) { this.gl = gl; this.map = map; this.textures = []; this.env = [1, 1, 1, 1]; this.pos = [0, 0, 0, 0]; }

  async init(entities) {
    const { gl, map } = this;
    const used2d = new Set(), usedTiles = new Set();
    for (const g of map.groups) for (const l of g.layers) if (l.image >= 0 && !l.kind) (l.type === 'quads' ? used2d : usedTiles).add(l.image);
    await Promise.all(map.images.map(async (im, i) => {
      if (!used2d.has(i) && !usedTiles.has(i)) return;
      const src = im.external || !im.data ? await external(im.name).catch(() => null) : im;
      if (!src || !src.w || !src.h) return;
      if (used2d.has(i)) this.textures.push((im.tex = gl.texture(src, { repeat: true })));
      if (usedTiles.has(i)) this.textures.push((im.tiles = gl.tileset(src)));
      im.data = null; // free memory
    }));
    this.textures.push((this.entities = gl.tileset(entities)));
    let front = false;
    this.bg = []; this.fg = []; this.physics = [];
    for (const g of map.groups) for (const l of g.layers) {
      if (l.type === 'tiles' && !this.bounds(l)) { if (l.kind === 'game') front = true; continue; }
      if (l.type === 'tiles') this.textures.push((l.tex = gl.cells(l)));
      if (l.kind) { this.physics.push([g, l]); if (l.kind === 'game') front = true; } else (front ? this.fg : this.bg).push([g, l]);
    }
    this.physics.sort((a, b) => (b[1].kind === 'game') - (a[1].kind === 'game'));
  }

  /** World rectangle worth drawing; layers extend past the edge when border tiles are set. */
  bounds(l) {
    const { w, h, cells } = l;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 2) if (cells[i]) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 < 0) return null;
    const far = 1e6, e = !l.kind || l.kind === 'game';
    return (l.rect = [e && x0 === 0 ? -far : x0 * 32, e && y0 === 0 ? -far : y0 * 32, e && x1 === w - 1 ? far : (x1 + 1) * 32, e && y1 === h - 1 ? far : (y1 + 1) * 32]);
  }

  groupView(g, cam) {
    const z = cam.zoom, pz = Math.min(100, Math.max(0, Math.max(g.px, g.py)));
    const s = (pz * (z - 1) + 100) / 100 / z, w = cam.w * s, h = cam.h * s;
    this.gl.setView(g.ox + (cam.x * g.px) / 100 - w / 2, g.oy + (cam.y * g.py) / 100 - h / 2, w, h);
  }

  /** time: {tick, round} in milliseconds, for free-running and synchronised envelopes. */
  draw(list, cam, time, opacity = 1) {
    const { gl, map } = this;
    for (const [g, l] of list) {
      if (g.clip) { gl.setView(cam.x - cam.w / 2, cam.y - cam.h / 2, cam.w, cam.h); if (!gl.clip(g.clip)) continue; }
      this.groupView(g, cam);
      if (l.type === 'tiles') this.tiles(l, time, opacity); else this.quads(l, map.images[l.image], time);
      gl.clip(null);
    }
  }

  tiles(l, time, opacity) {
    const { gl, map } = this, v = gl.view, r = l.rect;
    const x0 = Math.max(v[0], r[0]), y0 = Math.max(v[1], r[1]), x1 = Math.min(v[0] + v[2], r[2]), y1 = Math.min(v[1] + v[3], r[3]);
    if (x1 <= x0 || y1 <= y0) return;
    let c = [1, 1, 1, opacity], set = this.entities;
    if (!l.kind) {
      const im = map.images[l.image];
      if (l.image >= 0 && !im?.tiles) return;
      set = im?.tiles || null;
      c = l.color.slice();
      const e = map.envelopes[l.env];
      if (e) { const o = this.env; o.fill(1); evalEnvelope(e, (e.sync ? time.round : time.tick) + l.envOff, o); for (let i = 0; i < 4; i++) c[i] *= o[i]; }
      if (c[3] <= 0) return;
    }
    gl.tiles(l.tex, set, l.w, l.h, [x0, y0, x1 - x0, y1 - y0], c);
  }

  quads(l, im, time) {
    const { gl, map, env, pos } = this, q = l.q, v = gl.view, F = 1 / 1024;
    const tex = l.image >= 0 ? im?.tex : gl.white;
    if (!tex) return;
    const vx1 = v[0] + v[2], vy1 = v[1] + v[3], X = [0, 0, 0, 0], Y = [0, 0, 0, 0], ORDER = [0, 1, 3, 2];
    for (let i = 0; i < l.n; i++) {
      const o = i * 38;
      env.fill(1);
      const ce = map.envelopes[q[o + 36]];
      if (ce) evalEnvelope(ce, (ce.sync ? time.round : time.tick) + q[o + 37], env);
      if (env[3] <= 0) continue;
      pos.fill(0);
      const pe = map.envelopes[q[o + 34]];
      if (pe) evalEnvelope(pe, (pe.sync ? time.round : time.tick) + q[o + 35], pos);
      const rot = (pos[2] / 180) * Math.PI, cs = Math.cos(rot), sn = Math.sin(rot), px = q[o + 8] * F, py = q[o + 9] * F;
      let ax = 1e9, ay = 1e9, bx = -1e9, by = -1e9;
      for (let k = 0; k < 4; k++) {
        let x = q[o + k * 2] * F, y = q[o + k * 2 + 1] * F;
        if (rot) { const dx = x - px, dy = y - py; x = dx * cs - dy * sn + px; y = dx * sn + dy * cs + py; }
        X[k] = x += pos[0]; Y[k] = y += pos[1];
        if (x < ax) ax = x; if (x > bx) bx = x; if (y < ay) ay = y; if (y > by) by = y;
      }
      if (bx < v[0] || ax > vx1 || by < v[1] || ay > vy1) continue;
      gl.use(tex);
      const b = gl.v;
      let n = gl.n++ * 32;
      for (const k of ORDER) {
        const c = o + 10 + k * 4, t = o + 26 + k * 2;
        b[n++] = X[k]; b[n++] = Y[k]; b[n++] = q[t] * F; b[n++] = q[t + 1] * F;
        b[n++] = (q[c] / 255) * env[0]; b[n++] = (q[c + 1] / 255) * env[1]; b[n++] = (q[c + 2] / 255) * env[2]; b[n++] = (q[c + 3] / 255) * env[3];
      }
    }
  }

  dispose() { for (const t of this.textures) this.gl.free('', t); for (const im of this.map.images) im.tex = im.tiles = null; }
}
