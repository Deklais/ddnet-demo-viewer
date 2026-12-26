// Minimal WebGL2 layer: textured quad batching and tile layers drawn by a single shader pass.
// All textures and colours use premultiplied alpha.

const BATCH = 4096;

const VS = `#version 300 es
layout(location=0) in vec2 p; layout(location=1) in vec2 t; layout(location=2) in vec4 c;
uniform vec4 view; out vec2 vt; out vec4 vc;
void main(){ vt=t; vc=c; gl_Position=vec4((p.x-view.x)/view.z*2.-1., 1.-(p.y-view.y)/view.w*2., 0, 1); }`;
const FS = `#version 300 es
precision mediump float; in highp vec2 vt; in vec4 vc; uniform sampler2D tex; out vec4 o;
void main(){ o=texture(tex,vt)*vec4(vc.rgb*vc.a,vc.a); }`;
const TVS = `#version 300 es
layout(location=0) in vec2 p; uniform vec4 view; uniform vec4 rect; out highp vec2 vp;
void main(){ vec2 w=rect.xy+p*rect.zw; vp=w/32.; gl_Position=vec4((w.x-view.x)/view.z*2.-1., 1.-(w.y-view.y)/view.w*2., 0, 1); }`;
const TFS = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D; precision mediump sampler2DArray;
in highp vec2 vp; uniform usampler2D cells; uniform sampler2DArray tiles; uniform ivec2 size; uniform vec4 color; uniform bool textured;
out vec4 o;
void main(){
  vec2 dx=dFdx(vp), dy=dFdy(vp), f=floor(vp);
  ivec2 t=clamp(ivec2(f),ivec2(0),size-1);
  int i=t.y*size.x+t.x;
  uvec2 c=texelFetch(cells,ivec2(i&2047,i>>11),0).rg;
  if(c.r==0u) discard;
  vec2 q=vp-f, uv=(c.g&8u)!=0u?vec2(q.y,1.-q.x):q;
  if((c.g&1u)!=0u) uv.x=1.-uv.x;
  if((c.g&2u)!=0u) uv.y=1.-uv.y;
  vec4 s=textured?textureGrad(tiles,vec3(uv,float(c.r)),dx,dy):vec4(1);
  o=s*vec4(color.rgb*color.a,color.a);
}`;

export class GL {
  constructor(canvas) {
    const gl = (this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' }));
    if (!gl) throw new Error('webgl');
    this.canvas = canvas;
    this.prog = this.program(VS, FS, ['view', 'tex']);
    this.tprog = this.program(TVS, TFS, ['view', 'rect', 'cells', 'tiles', 'size', 'color', 'textured']);
    this.v = new Float32Array(BATCH * 32);
    this.n = 0;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.v.byteLength, gl.DYNAMIC_DRAW);
    [[2, 0], [2, 8], [4, 16]].forEach(([n, o], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 32, o); });
    const idx = new Uint16Array(BATCH * 6);
    for (let i = 0; i < BATCH; i++) idx.set([0, 1, 2, 0, 2, 3].map((k) => k + i * 4), i * 6);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    this.tvao = gl.createVertexArray();
    gl.bindVertexArray(this.tvao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.white = this.texture({ w: 1, h: 1, data: new Uint8Array([255, 255, 255, 255]) });
    this.view = [0, 0, 1, 1];
    this.cur = this.white;
  }

  program(vs, fs, uniforms) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t);
      gl.shaderSource(sh, s); gl.compileShader(sh); gl.attachShader(p, sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(sh));
    }
    gl.linkProgram(p);
    const r = { p };
    for (const u of uniforms) r[u] = gl.getUniformLocation(p, u);
    return r;
  }

  /** img: {w, h, data: straight RGBA}. */
  texture(img, { repeat = false, maxLod = 1000 } = {}) {
    const gl = this.gl, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, img.w, img.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, premultiply(img));
    gl.generateMipmap(gl.TEXTURE_2D);
    this.params(gl.TEXTURE_2D, repeat);
    gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_MAX_LOD, maxLod);
    this.bound = null;
    return t;
  }

  params(target, repeat) {
    const gl = this.gl, w = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, w);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, w);
  }

  /** Splits a 16x16 tileset into a texture array, so tiles never bleed into each other. */
  tileset(img) {
    const gl = this.gl;
    let { w, h, data } = img;
    if (w % 16 || h % 16 || !w || !h) ({ w, h, data } = resize(img, Math.max(16, Math.round(w / 16) * 16), Math.max(16, Math.round(h / 16) * 16)));
    const px = premultiply({ w, h, data }), tw = w / 16, th = h / 16, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(Math.max(tw, th))) + 1, gl.RGBA8, tw, th, 256);
    const all = new Uint8Array(w * h * 4); // tile after tile instead of row after row
    for (let i = 0, o = 0; i < 256; i++) for (let y = 0; y < th; y++, o += tw * 4) {
      const from = (((i >> 4) * th + y) * w + (i % 16) * tw) * 4;
      all.set(px.subarray(from, from + tw * 4), o);
    }
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, tw, th, 256, gl.RGBA, gl.UNSIGNED_BYTE, all);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    this.params(gl.TEXTURE_2D_ARRAY, false);
    return t;
  }

  cells(layer) {
    const gl = this.gl, rows = Math.ceil((layer.w * layer.h) / 2048), px = new Uint8Array(rows * 4096), t = gl.createTexture();
    px.set(layer.cells);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8UI, 2048, rows, 0, gl.RG_INTEGER, gl.UNSIGNED_BYTE, px);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.bound = null;
    return t;
  }

  setView(x, y, w, h) { this.flush(); this.view = [x, y, w, h]; }

  clear(r, g, b) {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(r, g, b, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Clip to a world rectangle; false when nothing would be visible. */
  clip(r) {
    const gl = this.gl;
    this.flush();
    if (!r) { gl.disable(gl.SCISSOR_TEST); return true; }
    const [x, y, w, h] = this.view, W = this.canvas.width, H = this.canvas.height;
    const x0 = Math.max(0, Math.round(((r[0] - x) / w) * W)), x1 = Math.min(W, Math.round(((r[0] + r[2] - x) / w) * W));
    const y0 = Math.max(0, Math.round(((r[1] - y) / h) * H)), y1 = Math.min(H, Math.round(((r[1] + r[3] - y) / h) * H));
    if (x1 <= x0 || y1 <= y0) return false;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x0, H - y1, x1 - x0, y1 - y0);
    return true;
  }

  flush() {
    if (!this.n) return;
    const gl = this.gl;
    gl.useProgram(this.prog.p);
    gl.uniform4fv(this.prog.view, this.view);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.cur);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.v, 0, this.n * 32);
    gl.drawElements(gl.TRIANGLES, this.n * 6, gl.UNSIGNED_SHORT, 0);
    this.n = 0;
  }

  use(tex) { if (tex !== this.cur) { this.flush(); this.cur = tex; } if (this.n === BATCH) this.flush(); }

  /** Raw quad, corners in order: top-left, top-right, bottom-right, bottom-left. */
  quad(tex, x0, y0, x1, y1, x2, y2, x3, y3, u0, v0, u1, v1, r, g, b, a) {
    this.use(tex);
    const v = this.v;
    let o = this.n++ * 32;
    v[o++] = x0; v[o++] = y0; v[o++] = u0; v[o++] = v0; v[o++] = r; v[o++] = g; v[o++] = b; v[o++] = a;
    v[o++] = x1; v[o++] = y1; v[o++] = u1; v[o++] = v0; v[o++] = r; v[o++] = g; v[o++] = b; v[o++] = a;
    v[o++] = x2; v[o++] = y2; v[o++] = u1; v[o++] = v1; v[o++] = r; v[o++] = g; v[o++] = b; v[o++] = a;
    v[o++] = x3; v[o++] = y3; v[o++] = u0; v[o++] = v1; v[o++] = r; v[o++] = g; v[o++] = b; v[o++] = a;
  }

  /** Sprite centred on (x, y). s = [u0, v0, u1, v1]; negative sizes mirror. */
  sprite(tex, s, x, y, w, h, rot = 0, c = WHITE, a = 1) {
    const cs = Math.cos(rot) / 2, sn = Math.sin(rot) / 2;
    const ax = w * cs, ay = w * sn, bx = -h * sn, by = h * cs;
    this.quad(tex, x - ax - bx, y - ay - by, x + ax - bx, y + ay - by, x + ax + bx, y + ay + by, x - ax + bx, y - ay + by,
      s[0], s[1], s[2], s[3], c[0], c[1], c[2], a);
  }

  tiles(cells, tileset, w, h, rect, color) {
    const gl = this.gl, p = this.tprog;
    this.flush();
    gl.useProgram(p.p);
    gl.uniform4fv(p.view, this.view);
    gl.uniform4fv(p.rect, rect);
    gl.uniform2i(p.size, w, h);
    gl.uniform4fv(p.color, color);
    gl.uniform1i(p.textured, tileset ? 1 : 0);
    gl.uniform1i(p.cells, 0);
    gl.uniform1i(p.tiles, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tileset);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, cells);
    gl.bindVertexArray(this.tvao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  free(kind, t) { if (t) this.gl.deleteTexture(t); }
}

export const WHITE = [1, 1, 1];

function premultiply({ w, h, data }) {
  const o = new Uint8Array(w * h * 4);
  for (let i = 0; i < o.length; i += 4) {
    const a = data[i + 3];
    o[i] = (data[i] * a) / 255; o[i + 1] = (data[i + 1] * a) / 255; o[i + 2] = (data[i + 2] * a) / 255; o[i + 3] = a;
  }
  return o;
}

function ctx2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c.getContext('2d', { willReadFrequently: true });
}

function resize({ w, h, data }, nw, nh) {
  const a = ctx2d(Math.max(1, w), Math.max(1, h)), b = ctx2d(nw, nh);
  if (w && h) a.putImageData(new ImageData(new Uint8ClampedArray(data.slice(0, w * h * 4)), w, h), 0, 0);
  b.drawImage(a.canvas, 0, 0, nw, nh);
  return { w: nw, h: nh, data: b.getImageData(0, 0, nw, nh).data };
}

/** Loads an image into straight RGBA pixels. */
export function loadImage(url) {
  return new Promise((ok, fail) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      const w = im.naturalWidth, h = im.naturalHeight, c = ctx2d(w, h);
      c.drawImage(im, 0, 0);
      ok({ w, h, data: c.getImageData(0, 0, w, h).data });
    };
    im.onerror = () => fail(new Error('image ' + url));
    im.src = url;
  });
}
