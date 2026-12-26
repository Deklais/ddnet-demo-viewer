// Turns snapshots into a picture: characters, hooks, weapons, projectiles, lasers, pickups, particles, names.
import { OBJ, TICKS, intsToStr, lastBefore } from './demo.js';
import { evolve } from './map.js';
import { WHITE, loadImage } from './gl.js';
import { hsl } from './skins.js';
import { Anim } from './anim.js';

const PI = Math.PI;
const uv = (gw, gh) => (x, y, w, h) => [x / gw, y / gh, (x + w) / gw, (y + h) / gh];
const G = uv(32, 16), P = uv(8, 8), X = uv(16, 16), S = uv(8, 4), flip = (s) => [s[0], s[3], s[2], s[1]];
const scaled = (size, w, h) => { const f = Math.hypot(w, h); return [(size * w) / f, (size * h) / f]; };
const TEE = {
  body: S(0, 0, 3, 3), bodyO: S(3, 0, 3, 3), foot: S(6, 1, 2, 1), footO: S(6, 2, 2, 1), hand: S(6, 0, 1, 1), handO: S(7, 0, 1, 1),
  eyes: [2, 4, 5, 7, 3, 2].map((x) => S(x, 3, 1, 1)), // normal, pain, happy, surprise, angry, blink
};
const weapon = (x, y, w, h, size, ox, oy) => ({ s: G(x, y, w, h), f: flip(G(x, y, w, h)), d: scaled(size, w, h), ox, oy });
const WEAPONS = [
  weapon(2, 1, 4, 3, 96, 4, -20), weapon(2, 4, 4, 2, 64, 32, 4), weapon(2, 6, 8, 2, 96, 24, -2),
  weapon(2, 8, 7, 2, 96, 24, -2), weapon(2, 12, 7, 3, 92, 24, -2), weapon(2, 10, 8, 2, 96, 0, 0),
];
const MUZZLE = {
  1: { s: [8, 12, 16].map((x) => G(x, 4, 4, 2)), d: [scaled(64, 96, 64)[0] * (4 / 3), scaled(64, 96, 64)[1]], ox: 58.8752 },
  2: { s: [12, 16, 20].map((x) => G(x, 6, 4, 2)), d: [scaled(96, 96, 64)[0] * (4 / 3), scaled(96, 96, 64)[1]], ox: 83.3128 },
  5: { s: [0, 4, 8].map((y) => G(25, y, 7, 4)), d: scaled(160, 7, 4), ox: 40 },
};
const HAND = { 1: [-0.75 * PI, -15, 4], 2: [-PI / 2, -5, 4], 3: [-PI / 2, -4, 7] };
const PROJ = [null, G(6, 4, 2, 2), G(10, 6, 2, 2), G(10, 8, 2, 2), G(10, 12, 2, 2), null];
const HOOK_HEAD = G(3, 0, 2, 1), HOOK_CHAIN = G(2, 0, 1, 1);
const D64 = scaled(64, 2, 2);
const PICKUP = {
  0: [G(10, 2, 2, 2), D64], 1: [G(12, 2, 2, 2), D64], 3: [G(2, 10, 8, 2), scaled(128, 8, 2)], 4: [G(15, 2, 2, 2), D64],
  5: [G(17, 2, 2, 2), D64], 6: [G(10, 10, 2, 2), D64], 7: [G(19, 2, 2, 2), D64], 8: [G(6, 2, 2, 2), D64],
};
const FLAGS = [G(16, 8, 4, 8), G(12, 8, 4, 8)];
const PART = {
  slice: P(0, 0, 1, 1), ball: P(1, 0, 1, 1), splat: [P(2, 0, 1, 1), P(3, 0, 1, 1), P(4, 0, 1, 1)], smoke: P(0, 1, 1, 1),
  shell: P(0, 2, 2, 2), expl: P(0, 4, 4, 4), airjump: P(2, 2, 2, 2), hit: P(4, 1, 2, 2),
};
const SNOW = X(0, 0, 2, 2), PULLEY = X(4, 0, 1, 1), HECTAGON = X(6, 0, 2, 2);
const LASER = { rifle: [11206591, 11176233], shotgun: [1467241, 1866773], door: [7701379, 7667473], freeze: [12001153, 11613223], dragger: [42398, 57618] };
for (const k in LASER) LASER[k] = LASER[k].map((c) => hsl(c));

const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export async function loadAssets(gl) {
  const [game, particles, emoticons, extras, entities] = await Promise.all(['game', 'particles', 'emoticons', 'extras', 'entities/ddnet'].map((n) => loadImage(`data/${n}.png`)));
  const t = (im) => gl.texture(im, { maxLod: 2 });
  return { game: t(game), particles: t(particles), emoticons: t(emoticons), extras: t(extras), entities };
}

export class Game {
  constructor(gl, assets, skins, demo, map) {
    Object.assign(this, { gl, assets, skins, demo, map });
    this.parts = []; this.friction = 0;
    this.clients = new Map(); // id -> last known identity
    this.follow = null; // null: as recorded, -1: free camera, id: player
    this.cam = { x: 0, y: 0, zoom: 1, w: 1, h: 1 };
    this.hit = map ? map.solid : null;
    this.names = true;
    this.trail = 0;
  }

  /* ---------- state ---------- */
  chars(s) {
    if (s.chars) return s.chars;
    const out = (s.chars = new Map()), g = s.get(OBJ.CHARACTER), tune = this.tuning(s.tick);
    if (g) for (const [id, raw] of g) {
      const p = this.lastChars?.tick < s.tick ? this.lastChars.map.get(id) : null;
      const from = p && p.raw === raw && s.tick - raw[0] <= 150 ? p.c : raw; // continue the previous prediction
      out.set(id, { raw, c: raw[0] ? evolve(from, s.tick, this.hit, tune) : raw, x: s.get(OBJ.X_CHARACTER)?.get(id) });
    }
    this.lastChars = { tick: s.tick, map: out };
    return out;
  }

  tuning(tick) { const i = lastBefore(this.demo.tunes, tick); return i < 0 ? null : this.demo.tunes[i].v; }

  client(id, raw) {
    let c = this.clients.get(id);
    if (!raw || c?.raw === raw) return c;
    c = { raw, name: intsToStr(raw, 0, 4), clan: intsToStr(raw, 4, 3), skin: intsToStr(raw, 8, 6), body: raw[14] ? hsl(raw[15] & 0xffffff, 0.5) : null, feet: raw[14] ? hsl(raw[16] & 0xffffff, 0.5) : null };
    this.clients.set(id, c);
    return c;
  }

  /** Prepares interpolated state for a fractional tick. */
  update(t) {
    const d = this.demo;
    let i = d.indexAt(Math.floor(t));
    if (i >= d.ticks.length - 1) i = Math.max(0, d.ticks.length - 2);
    const prev = d.snap(i), cur = d.snap(Math.min(i + 1, d.ticks.length - 1));
    const k = cur.tick > prev.tick ? clamp((t - prev.tick) / (cur.tick - prev.tick), 0, 1) : 1;
    const infos = cur.get(OBJ.CLIENTINFO);
    if (infos) for (const [id, raw] of infos) this.client(id, raw);
    const a = this.chars(prev), b = this.chars(cur);
    const players = (this.players = new Map());
    for (const [id, B] of b) {
      const A = a.get(id) || B, p = A.c, c = B.c;
      let x = mix(p[1], c[1], k), y = mix(p[2], c[2], k);
      if (Math.hypot(c[1] - p[1], c[2] - p[2]) > 600) { x = c[1]; y = c[2]; }
      players.set(id, { id, p, c, x, y, ex: B.x, pex: A.x });
    }
    const pi = cur.get(OBJ.PLAYERINFO), px = cur.get(OBJ.X_PLAYER);
    this.local = -1;
    this.list = [];
    if (pi) for (const [id, inf] of pi) {
      if (inf[0]) this.local = id;
      const flags = px?.get(id)?.[0] || 0, pl = players.get(id);
      if (pl) pl.away = !!(flags & 3);
      if (pl) pl.afk = !!(flags & 1);
      this.list.push({ id, team: inf[2], score: inf[3], spec: !pl, client: this.clients.get(id) });
    }
    const ti = lastBefore(d.teams, t);
    this.teams = ti < 0 ? null : d.teams[ti].teams;
    Object.assign(this, { prev, cur, k, t });

    // camera
    const cam = this.cam, spec = cur.get(OBJ.SPECTATORINFO)?.values().next().value;
    let id = this.follow ?? (spec && spec[0] >= 0 ? spec[0] : this.local);
    this.target = id;
    const pl = players.get(id);
    if (this.follow !== -1) {
      if (pl) { cam.x = pl.x; cam.y = pl.y; }
      else if (this.follow === null && spec) {
        const o = prev.get(OBJ.SPECTATORINFO)?.values().next().value || spec;
        cam.x = mix(o[1], spec[1], k); cam.y = mix(o[2], spec[2], k);
      }
    }
  }

  alpha(id) {
    const T = this.teams;
    if (!T || id < 0 || this.target < 0 || id === this.target) return 1;
    const a = T[id] || 0, b = T[this.target] || 0;
    return a === b || !this.players.has(this.target) ? 1 : 0.4;
  }

  /* ---------- effects ---------- */
  spawn(o) {
    if (this.parts.length > 3000) return;
    this.parts.push({ x: 0, y: 0, vx: 0, vy: 0, life: 0, span: 0.5, s0: 32, s1: 0, rot: rnd(0, 2 * PI), spin: 0, g: 0, fr: 0.7, c: WHITE, a: 1, fade: false, tex: 'particles', back: false, ...o });
  }

  burst(n, f) { for (let i = 0; i < n; i++) { const d = rnd(0, 2 * PI); this.spawn(f(Math.cos(d), Math.sin(d))); } }

  /** Fires effects of a snapshot that playback has just passed. */
  events(s, before) {
    const each = (type, f) => { const g = s.get(type); if (g) for (const e of g.values()) f(e[0], e[1], e); };
    each(OBJ.EXPLOSION, (x, y) => {
      this.spawn({ s: PART.expl, x, y, span: 0.4, s0: 150 });
      this.burst(24, (dx, dy) => { const v = rnd(1000, 1200), l = rnd(0.5, 0.75); return { s: PART.smoke, x, y, vx: dx * v, vy: dy * v, span: rnd(0.5, 0.9), s0: rnd(32, 40), g: rnd(0, -800), fr: 0.4, c: [l, l, l] }; });
    });
    each(OBJ.HAMMERHIT, (x, y) => this.spawn({ s: PART.hit, x, y, span: 0.3, s0: 120 }));
    each(OBJ.SPAWN, (x, y) => this.burst(32, (dx, dy) => { const v = rnd() ** 3 * 600; return { s: PART.shell, x, y, vx: dx * v, vy: dy * v, span: rnd(0.3, 0.6), s0: rnd(64, 96), g: rnd(0, -400), c: [0.71, 0.31, 0.8] }; }));
    each(OBJ.DEATH, (x, y, e) => {
      const cl = this.clients.get(e[2]), col = cl?.body || (cl ? this.skins.get(cl.skin).blood : WHITE);
      this.burst(64, (dx, dy) => { const v = rnd(90, 990), l = rnd(0.75, 1); return { s: PART.splat[(Math.random() * 3) | 0], x, y, vx: dx * v, vy: dy * v, span: rnd(0.3, 0.6), s0: rnd(24, 40), spin: rnd(-PI / 2, PI / 2), g: 800, fr: 0.8, c: col.map((q) => q * l), a: 0.75 }; });
    });
    if (before) {
      const a = this.chars(before), b = this.chars(s);
      for (const [id, { c }] of b) {
        const o = a.get(id)?.c;
        if (o && !(o[7] & 2) && c[7] & 2 && c[4] < 0 && !(this.hit && (this.hit(o[1] + 14, o[2] + 19) || this.hit(o[1] - 14, o[2] + 19))))
          for (const dx of [-6, 6]) this.spawn({ s: PART.airjump, x: c[1] + dx, y: c[2] + 16, vy: -200, s0: 48, spin: 2 * PI, g: 500, a: this.alpha(id) });
      }
    }
  }

  tickParticles(dt) {
    if (dt <= 0) return;
    this.friction += dt;
    let n = 0;
    while (this.friction > 0.05) { n++; this.friction -= 0.05; }
    this.parts = this.parts.filter((p) => {
      p.vy += p.g * dt;
      for (let i = 0; i < n; i++) { p.vx *= p.fr; p.vy *= p.fr; }
      const nx = p.x + p.vx * dt, ny = p.y + p.vy * dt;
      if (this.hit && !p.ghost && this.hit(nx, ny)) { p.vx *= -0.5; p.vy *= -0.5; } else { p.x = nx; p.y = ny; }
      p.rot += p.spin * dt;
      return (p.life += dt) < p.span;
    });
    this.trail += dt;
    this.emit = this.trail > 0.02;
    if (this.emit) this.trail = 0;
  }

  drawParticles(back) {
    for (const p of this.parts) if (p.back === back) {
      const k = p.life / p.span, s = mix(p.s0, p.s1, k);
      this.gl.sprite(this.assets[p.tex], p.s, p.x, p.y, s, s, p.rot, p.c, p.fade ? p.a * (1 - k) : p.a);
    }
  }

  /* ---------- drawing ---------- */
  draw() {
    this.drawParticles(true);
    this.items();
    for (const p of this.players.values()) this.hook(p);
    const t = this.players.get(this.target);
    for (const p of this.players.values()) if (p !== t) this.player(p);
    if (t) this.player(t);
    this.emit = false;
  }

  items() {
    const { cur, prev, gl, assets, k, t } = this, time = t / TICKS;
    const shot = (g, kind) => { if (g) for (const [id, d] of g) this.projectile(id, d, kind); };
    shot(cur.get(OBJ.PROJECTILE), 0); shot(cur.get(OBJ.X_PROJECTILE), 1); shot(cur.get(OBJ.X_DDPROJECTILE), 2);
    for (const type of [OBJ.PICKUP, OBJ.X_PICKUP]) {
      const g = cur.get(type), o = prev.get(type);
      if (g) for (const [id, d] of g) {
        const q = o?.get(id) || d;
        this.pickup(mix(q[0], d[0], k), mix(q[1], d[1], k), d[2], d[3], type === OBJ.X_PICKUP ? d[5] | 0 : 0, time);
      }
    }
    const ent = cur.get(OBJ.X_ENTITY);
    const l0 = cur.get(OBJ.LASER), l1 = cur.get(OBJ.X_LASER);
    if (l0) for (const [id, d] of l0) {
      const cls = ent?.get(id)?.[2];
      const type = cls === undefined ? 0 : cls === 9 ? 3 : cls >= 5 && cls <= 8 ? 5 : cls >= 2 && cls <= 4 ? 4 : cls === 1 ? 2 : 0;
      this.laser(d[2], d[3], d[0], d[1], d[4], type, -1, -1);
    }
    if (l1) for (const d of l1.values()) this.laser(d[2], d[3], d[0], d[1], d[4], d[6], d[8] ?? -1, d[5]);
    const flags = cur.get(OBJ.FLAG), data = cur.get(OBJ.GAMEDATA)?.values().next().value;
    if (flags) for (const [id, d] of flags) {
      const q = prev.get(OBJ.FLAG)?.get(id) || d, c = data && this.players.get(data[2 + (d[2] & 1)]);
      gl.sprite(assets.game, FLAGS[d[2] & 1], c ? c.x : mix(q[0], d[0], k), (c ? c.y : mix(q[1], d[1], k)) - 31.5, 42, 84);
    }
  }

  projectile(id, d, kind) {
    let x = d[0], y = d[1], vx = d[2] / 100, vy = d[3] / 100, type = d[4], start = d[5], owner = -1;
    if (kind === 1 || (kind === 0 && d[3] >= 0 && d[3] & 512)) {
      const a = -d[2] / 1e6;
      x /= 100; y /= 100; vx = Math.sin(a); vy = Math.cos(a); owner = d[3] & 256 ? -1 : d[3] & 255;
    } else if (kind === 2) {
      x /= 100; y /= 100; vx = d[2]; vy = d[3]; owner = d[6];
      if (owner < 0) { vx /= 1e6; vy /= 1e6; }
      if (d[9] & 16) { const l = Math.hypot(vx, vy) || 1; vx /= l; vy /= l; }
    }
    type = clamp(type, 0, 5);
    const T = this.tuning(this.t), g = (i, def) => (T && T.length > i ? T[i] : def);
    const [curv, speed] = type === 3 ? [g(23, 7), g(24, 1000)] : type === 2 ? [g(19, 1.25), g(20, 2750)] : type === 1 ? [g(16, 1.25), g(17, 2200)] : [0, 0];
    const ct = Math.max(0, (this.t - start) / TICKS);
    if (this.t - start < -2) return;
    const at = (q) => { q *= speed; return [x + vx * q, y + vy * q + (curv / 10000) * q * q]; };
    const [px, py] = at(ct), [ox, oy] = at(ct - 0.001), a = this.alpha(owner);
    let rot = Math.atan2(py - oy, px - ox);
    if (type === 3) {
      rot = (this.t / TICKS) * PI * 4 + id;
      if (this.emit) { const w = rnd(0, 2 * PI); this.spawn({ s: PART.smoke, x: px, y: py, vx: Math.cos(w) * 50, vy: Math.sin(w) * 50, span: rnd(0.5, 1), s0: rnd(12, 20), g: rnd(0, -500), a, back: true }); }
    } else if (this.emit) this.spawn({ s: PART.ball, x: px, y: py, span: rnd(0.25, 0.5), s0: 8, a, back: true });
    if (PROJ[type]) this.gl.sprite(this.assets.game, PROJ[type], px, py, 32, 32, rot, WHITE, a);
  }

  pickup(x, y, type, sub, flags, time) {
    const w = WEAPONS[clamp(sub, 0, 5)], [s, d] = type === 2 ? [w.s, w.d] : PICKUP[type] || [];
    if (!s) return;
    let sx = flags & 1 ? -1 : 1, sy = flags & 2 ? -1 : 1;
    if (type === 3) {
      if (this.emit) this.spawn({ s: PART.slice, x: x + rnd(-0.5, 0.5) * (flags & 4 ? 18 : 96), y: y + rnd(-0.5, 0.5) * (flags & 4 ? 96 : 18), s0: 16, spin: 2 * PI, g: 500, fr: 0.9, back: true });
      if (flags & 4) y += flags & 1 ? 10 : -10; else x += flags & 1 ? 10 : -10;
    }
    const a = time * 2 + x / 32 + y / 32;
    if (flags & 4) [sx, sy] = [sy, sx];
    this.gl.sprite(this.assets.game, s, x + Math.cos(a) * 2.5, y + Math.sin(a) * 2.5, d[0] * sx, d[1] * sy, flags & 4 ? PI / 2 : 0);
  }

  laser(fx, fy, tx, ty, start, type, sub, owner) {
    const { gl, assets } = this, len = Math.hypot(tx - fx, ty - fy), al = this.alpha(owner);
    const [inner, outer] = type === 1 ? LASER.shotgun : type === 2 ? LASER.door : type === 3 || (type >= 5 && sub >= 2) ? LASER.freeze : type === 4 ? LASER.dragger : LASER.rifle;
    let ticks = type === 2 ? 1 : Math.max(0, this.t - start), head = this.t;
    if (type === 4) { head *= ((sub >> 1) % 3) * 4 + 1; if (sub & 1) head = -head; ticks = clamp(Math.sqrt(len) / 5, 1, 5); }
    if (len > 0) {
      const T = this.tuning(this.t), delay = type < 2 && T && T.length > 27 && T[27] > 0 ? T[27] : 150;
      const ia = 1 - clamp((ticks * 20) / delay, 0, 1), dx = (tx - fx) / len, dy = (ty - fy) / len;
      const beam = (w, c, e0, e1) => {
        const ox = dy * w * ia, oy = -dx * w * ia, ax = fx + dx * e0, ay = fy + dy * e0, bx = tx - dx * e1, by = ty - dy * e1;
        gl.quad(gl.white, ax - ox, ay - oy, ax + ox, ay + oy, bx + ox, by + oy, bx - ox, by - oy, 0, 0, 1, 1, c[0], c[1], c[2], al);
      };
      beam(7, outer, 0, 0);
      beam(5, inner, type === 2 ? 0 : 1, 1);
    }
    const W = [0, 0, 1, 1], R = Math.SQRT1_2;
    if (type === 2) {
      gl.sprite(gl.white, W, tx, ty, 16, 16, 0, outer, al);
      gl.sprite(gl.white, W, tx, ty, 12, 12, 0, inner, al);
    } else if (type === 4) {
      for (const [c, s, o] of [[outer, 1, 0.75], [inner, 0.8, 0.55]]) {
        if (len > 0) gl.sprite(assets.extras, PULLEY, fx, fy, 20 * R * s, 20 * R * s, 0, c, al);
        for (let i = 0; i < 3; i++) {
          const a = ((i * 120 + head) * PI) / 180;
          gl.sprite(assets.extras, PULLEY, fx + Math.cos(a) * 10, fy + Math.sin(a) * 10, 20 * R * o, 20 * R * o, 0, c, al);
        }
      }
    } else if (type === 3) {
      const s = 20 * R * (1.2 + 0.1 * Math.sin(head / 2)), a = Math.atan2(ty - fy, tx - fx);
      gl.sprite(assets.extras, HECTAGON, tx, ty, s * 1.2, s * 1.2, a, outer, al);
      gl.sprite(assets.extras, SNOW, tx, ty, s, s, a, WHITE, al);
    } else {
      const s = PART.splat[Math.floor(head) % 3], a = Math.floor(head);
      gl.sprite(assets.particles, s, tx, ty, 24, 24, a, outer, al);
      gl.sprite(assets.particles, s, tx, ty, 20, 20, a, inner, al);
    }
  }

  look(p) {
    const cl = this.clients.get(p.id), frozen = p.ex && p.ex[1] !== 0;
    if (frozen || p.c[19] === 5) return { tex: this.skins.ninja.tex, body: WHITE, feet: WHITE, frozen };
    const s = cl ? this.skins.get(cl.skin) : this.skins.default;
    return cl?.body ? { tex: s.grey, body: cl.body, feet: cl.feet } : { tex: s.tex, body: WHITE, feet: WHITE };
  }

  hand(l, cx, cy, dx, dy, off, px, py, a) {
    const s = dx < 0 ? -1 : 1, x = cx + dx + dx * px - dy * s * py, y = cy + dy + dy * px + dx * s * py;
    const rot = Math.atan2(dy, dx) + off * s;
    this.gl.sprite(l.tex, TEE.handO, x, y, 20, 20, rot, l.body, a);
    this.gl.sprite(l.tex, TEE.hand, x, y, 20, 20, rot, l.body, a);
  }

  hook(p) {
    const { c, x, y } = p;
    if (c[9] <= 0) return;
    let hx, hy;
    if (c[8] >= 0) { const o = this.players.get(c[8]); if (!o) return; hx = o.x; hy = o.y; }
    else if (p.p[9] <= 0) { hx = mix(x, c[11], this.k); hy = mix(y, c[12], this.k); }
    else { hx = mix(p.p[11], c[11], this.k); hy = mix(p.p[12], c[12], this.k); }
    const d = Math.hypot(x - hx, y - hy);
    if (!d) return;
    const dx = (x - hx) / d, dy = (y - hy) / d, rot = Math.atan2(dy, dx) + PI, a = this.alpha(p.id);
    for (let f = 24, n = 0; f < d && n < 1024; f += 24, n++) this.gl.sprite(this.assets.game, HOOK_CHAIN, hx + dx * f, hy + dy * f, 24, 16, rot, WHITE, a);
    this.gl.sprite(this.assets.game, HOOK_HEAD, hx, hy, 24, 16, rot, WHITE, a);
    this.hand(this.look(p), x, y, -dx, -dy, -PI / 2, 20, 0, a);
  }

  angle({ p, c, ex, pex }) {
    const k = this.k;
    if (ex && ex.length > 9 && ex[5] !== -1) { const o = pex && pex.length > 9 ? pex : ex; return Math.atan2(mix(o[9], ex[9], k), mix(o[8], ex[8], k)); }
    let a = p[5], b = c[5];
    if (b > 256 * PI && a < 0) b -= 512 * PI; else if (b < 0 && a > 256 * PI) b += 512 * PI;
    return mix(a, b, k) / 256;
  }

  player(p) {
    const { gl, assets, k, cam } = this, { c, x, y } = p;
    if (Math.abs(x - cam.x) > cam.w / 2 + 100 || Math.abs(y - cam.y) > cam.h / 2 + 100) return;
    const l = this.look(p), al = this.alpha(p.id), ang = this.angle(p), dx = Math.cos(ang), dy = Math.sin(ang);
    const vx = mix(p.p[3], c[3], k) / 256;
    const still = c[3] <= 1 && c[3] >= -1, air = !(this.hit && this.hit(c[1], c[2] + 16));
    const other = (c[6] === -1 && vx > 0) || (c[6] === 1 && vx < 0);
    const wrap = (n) => (((x % n) + n) % n) / n, an = new Anim();
    const sit = p.away && !air && still;
    if (air) an.add('inair', 0);
    else if (still) an.add(p.away ? (dx < 0 ? 'sit_left' : 'sit_right') : 'idle', 0);
    else if (!other) Math.abs(c[3]) >= 5000 ? an.add(c[3] < 0 ? 'run_left' : 'run_right', wrap(200)) : an.add('walk', wrap(100));
    const ticks = Math.max(0, this.t - c[21]), at = ticks / TICKS, wi = c[19];
    if (wi === 0) an.add('hammer', clamp(at * 5, 0, 1));
    if (wi === 5) an.add('ninja', clamp(at * 2, 0, 1));

    if (wi >= 0 && wi <= 5 && !l.frozen) {
      const w = WEAPONS[wi], s = dx < 0 ? w.f : w.s;
      let wx = x, wy = y + w.oy + (sit ? 3 : 0);
      if (wi === 0 || wi === 5) {
        const rot = dx < 0 ? -PI / 2 - an.at[2] * PI * 2 : -PI / 2 + an.at[2] * PI * 2;
        if (dx < 0) wx -= w.ox;
        if (wi === 5 && at <= 1 / 6) {
          const mx = c[1] - p.p[1], my = c[2] - p.p[2], n = Math.hypot(mx, my), hx = n ? mx / n : 1, hy = n ? my / n : 0;
          const m = MUZZLE[5];
          gl.sprite(assets.game, m.s[Math.floor(this.t) % 3], x - hx * m.ox, y - hy * m.ox, m.d[0], m.d[1], Math.atan2(hy, hx), WHITE, al);
        }
        gl.sprite(assets.game, s, wx, wy, w.d[0], w.d[1], wi === 0 && p.away && at * 5 >= 1 ? (dx < 0 ? 100 : 500) : rot, WHITE, al);
      } else {
        const rec = ticks < 5 ? Math.sin((ticks / 5) * PI) * 10 : 0;
        wx += dx * (w.ox - rec); wy += dy * (w.ox - rec);
        gl.sprite(assets.game, s, wx, wy, w.d[0], w.d[1], ang, WHITE, al);
        const m = MUZZLE[wi];
        if (m && c[21] > 0 && ticks < 5) {
          const oy = dx < 0 ? 6 : -6, q = m.s[Math.floor(this.t) % 3];
          gl.sprite(assets.game, dx < 0 ? flip(q) : q, wx + dx * m.ox - dy * oy, wy + dy * m.ox + dx * oy, m.d[0], m.d[1], ang, WHITE, al);
        }
        const h = HAND[wi];
        if (h) this.hand(l, wx, wy, dx, dy, h[0], h[1], h[2], al);
      }
    }
    this.tee(l, an, c[20], dx, dy, x, y, al, !(c[7] & 2));
    if (l.frozen && Math.random() < 0.08 && this.emit)
      this.spawn({ s: SNOW, tex: 'extras', x: x + rnd(-16, 16), y: y + rnd(-20, 12), span: 1.5, s0: rnd(8, 24), s1: 8, spin: PI, g: rnd(0, 250), fr: 0.9, fade: true, ghost: true, a: al });
    this.emote(p, al);
  }

  tee(l, an, emote, dx, dy, x, y, a, jump) {
    const gl = this.gl, T = PI * 2, bx = x + an.b[0], by = y + an.b[1], br = an.b[2] * T, dim = jump ? l.feet : l.feet.map((v) => v / 2);
    const foot = (s, f, c) => gl.sprite(l.tex, s, x + f[0], y + f[1], 64, 32, f[2] * T, c, a);
    foot(TEE.footO, an.bf, l.feet);
    gl.sprite(l.tex, TEE.bodyO, bx, by, 64, 64, br, l.body, a);
    foot(TEE.footO, an.ff, l.feet);
    foot(TEE.foot, an.bf, dim);
    gl.sprite(l.tex, TEE.body, bx, by, 64, 64, br, l.body, a);
    const e = TEE.eyes[emote] || TEE.eyes[0], h = emote === 5 ? 9.6 : 25.6, sep = (0.075 - 0.01 * Math.abs(dx)) * 64, ex = bx + dx * 8, ey = by - 3.2 + dy * 6.4;
    gl.sprite(l.tex, e, ex - sep, ey, 25.6, h, br, l.body, a);
    gl.sprite(l.tex, e, ex + sep, ey, -25.6, h, br, l.body, a);
    foot(TEE.foot, an.ff, dim);
  }

  emote(p, a) {
    const E = (i) => [(i % 4) / 4, (i >> 2) / 4, ((i % 4) + 1) / 4, ((i >> 2) + 1) / 4], tex = this.assets.emoticons;
    if (p.afk) this.gl.sprite(tex, E(12), p.x + 24, p.y - 40, 64, 64, 0, WHITE, a);
    else if (p.c[15] & 4) this.gl.sprite(tex, E(4), p.x + 24, p.y - 40, 64, 64, 0, WHITE, a);
    const L = this.demo.emotes;
    for (let i = lastBefore(L, this.t); i >= 0 && this.t - L[i].tick < 100; i--) if (L[i].cid === p.id) {
      const s = this.t - L[i].tick, end = 100 - s, h = Math.min(1, s / 5), w = s < 10 ? s / 10 : 0;
      if (L[i].emoticon >= 0 && L[i].emoticon < 16) this.gl.sprite(tex, E(L[i].emoticon), p.x, p.y - 23 - 32 * h, 64, 64 * h, (PI / 6) * Math.sin(2 * PI * w), WHITE, a * Math.min(1, end / 10));
      break;
    }
  }

  /** Name plates on the 2D overlay. */
  drawNames(ctx, W, H) {
    const { cam } = this, s = W / cam.w;
    ctx.clearRect(0, 0, W, H);
    if (!this.names) return;
    const px = clamp(20 * s, 9, 34);
    ctx.font = `600 ${px}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = px / 5;
    ctx.strokeStyle = 'rgba(0,0,0,.55)';
    ctx.fillStyle = '#fff';
    for (const p of this.players.values()) {
      const x = (p.x - cam.x + cam.w / 2) * s, y = (p.y - cam.y + cam.h / 2 - 42) * s, n = this.clients.get(p.id)?.name;
      if (!n || x < -100 || x > W + 100 || y < 0 || y > H + 50) continue;
      ctx.globalAlpha = this.alpha(p.id) * (p.id === this.target ? 0.6 : 1);
      ctx.strokeText(n, x, y); ctx.fillText(n, x, y);
    }
    ctx.globalAlpha = 1;
  }
}
