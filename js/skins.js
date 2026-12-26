import { loadImage } from './gl.js';

const URL_BASE = 'https://ddnet.org/skins/skin/';

/** HSL packed as 0xHHSSLL, the way players' colours are stored. */
export function hsl(packed, darkest = 0) {
  const h = (((packed >> 16) & 255) / 255) * 6, s = ((packed >> 8) & 255) / 255;
  const l = darkest + ((packed & 255) / 255) * (1 - darkest);
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h % 2) - 1)), m = l - c / 2;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x], [c, 0, 0]][Math.trunc(h)];
  return [r + m, g + m, b + m];
}

/** Greyscale version used with custom colours (same levelling as the client). */
function greyscale({ w, h, data }) {
  const o = new Uint8ClampedArray(data), bw = (w / 8) * 3, bh = (h / 4) * 3, freq = new Uint32Array(256);
  for (let i = 0; i < o.length; i += 4) o[i] = o[i + 1] = o[i + 2] = (o[i] + o[i + 1] + o[i + 2]) / 3;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const i = (y * w + x) * 4; if (o[i + 3] > 128) freq[o[i]]++; }
  let org = 1;
  for (let i = 1; i < 256; i++) if (freq[org] < freq[i]) org = i;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const i = (y * w + x) * 4, v = o[i];
    o[i] = o[i + 1] = o[i + 2] = Math.trunc(v <= org ? (v / org) * 192 : ((v - org) / (255 - org)) * 63 + 192);
  }
  return { w, h, data: o };
}

function blood({ w, h, data }) {
  const s = [0, 0, 0];
  for (let y = 0; y < (h / 4) * 3; y++) for (let x = 0; x < (w / 8) * 3; x++) {
    const i = (y * w + x) * 4;
    if (data[i + 3] > 128) for (let c = 0; c < 3; c++) s[c] += data[i + c];
  }
  const l = Math.hypot(...s) || 1;
  return s.map((v) => v / l);
}

export class Skins {
  constructor(gl) { this.gl = gl; this.map = new Map(); }

  async init() {
    [this.default, this.ninja] = await Promise.all(['data/default.png', 'data/x_ninja.png'].map(async (u) => this.make(await loadImage(u))));
    this.map.set('default', this.default);
    this.map.set('x_ninja', this.ninja);
  }

  make(img) {
    const gl = this.gl;
    return { tex: gl.texture(img, { maxLod: 2 }), blood: blood(img), get grey() { return (this._g ||= gl.texture(greyscale(img), { maxLod: 2 })); } };
  }

  get(name) {
    const s = this.map.get(name);
    if (s) return s;
    this.map.set(name, this.default);
    if (name && !/[\/\\]/.test(name) && !name.startsWith('.'))
      loadImage(`${URL_BASE}community/${encodeURIComponent(name)}.png`).catch(() => loadImage(`${URL_BASE}${encodeURIComponent(name)}.png`)).then((im) => {
        if (im.w >= 8 && im.h >= 4 && im.w % 8 === 0 && im.h % 4 === 0 && im.w === im.h * 2) this.map.set(name, this.make(im));
      }).catch(() => {}); // unknown skin: stays default
    return this.default;
  }
}
