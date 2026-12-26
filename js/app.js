import { Demo, OBJ, TICKS, lastBefore } from './demo.js';
import { loadMap } from './map.js';
import { GL, WHITE } from './gl.js';
import { Skins } from './skins.js';
import { MapRenderer } from './maprender.js';
import { Game, loadAssets } from './game.js';
import { Anim } from './anim.js';

const RU = /^(ru|uk|be|kk)/i.test(navigator.language);
const T = RU ? {
  title: 'Демки DDNet в браузере', lead: 'Перетащи сюда файл .demo или выбери его. Клиент не нужен.', pick: 'Выбрать демку',
  local: 'Файл не покидает твой компьютер.', source: 'Исходный код', drop: 'Отпусти, чтобы открыть', loading: 'Открываю демку…', downloading: 'Скачиваю демку…',
  play: 'Играть / пауза (пробел)', speed: 'Скорость (↑ ↓)', ents: 'Показать тайлы (E)', list: 'Игроки (P)', full: 'Во весь экран (F)', open: 'Открыть другую демку', seek: 'Перемотка',
  back: 'Вернуться к игроку', auto: 'Как записано', free: 'Свободная камера',
  'e:not-demo': 'Это не демка DDNet. Нужен файл с расширением .demo.', 'e:version': 'Эта версия формата демок не поддерживается.',
  'e:sixup': 'Демки, записанные на серверах 0.7, пока не поддерживаются.', 'e:empty': 'В этой демке нет ни одного кадра. Возможно, запись оборвалась.',
  'e:webgl': 'Браузер не поддерживает WebGL 2. Обнови его или включи аппаратное ускорение.', 'e:fetch': 'Не удалось скачать демку по ссылке. Скачай файл и открой его здесь.',
  'e:any': 'Не удалось открыть демку. Возможно, файл повреждён.', nomap: 'Карта в этой демке не читается, показываю только игроков.',
} : {
  title: 'DDNet demos in your browser', lead: 'Drop a .demo file here or choose one. No client needed.', pick: 'Choose a demo',
  local: 'The file never leaves your computer.', source: 'Source code', drop: 'Drop to open', loading: 'Opening the demo…', downloading: 'Downloading the demo…',
  play: 'Play / pause (Space)', speed: 'Speed (↑ ↓)', ents: 'Show entities (E)', list: 'Players (P)', full: 'Full screen (F)', open: 'Open another demo', seek: 'Seek',
  back: 'Back to the player', auto: 'As recorded', free: 'Free camera',
  'e:not-demo': 'This is not a DDNet demo. Choose a file ending in .demo.', 'e:version': 'This demo format version is not supported.',
  'e:sixup': 'Demos recorded on 0.7 servers are not supported yet.', 'e:empty': 'This demo has no frames. The recording may have been cut off.',
  'e:webgl': 'Your browser does not support WebGL 2. Update it or turn on hardware acceleration.', 'e:fetch': 'Could not download the demo from the link. Save the file and open it here.',
  'e:any': 'Could not open the demo. The file may be damaged.', nomap: 'The map in this demo cannot be read, showing players only.',
};
const TOUCH = matchMedia('(pointer: coarse)').matches;
if (TOUCH) {
  T.lead = RU ? 'Выбери файл .demo, и он сразу начнёт играть.' : 'Choose a .demo file and it starts playing.';
  T.local = RU ? 'Файл не покидает твой телефон.' : 'The file never leaves your phone.';
}
const $ = (id) => document.getElementById(id), body = document.body;
document.documentElement.lang = RU ? 'ru' : 'en';
for (const e of document.querySelectorAll('[data-t]')) e.textContent = T[e.dataset.t];

const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  play: svg('<path d="M7 4l13 8-13 8z" fill="currentColor"/>'), pause: svg('<path d="M8 5v14M16 5v14" stroke-width="4"/>'),
  ents: svg('<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>'), list: svg('<circle cx="9" cy="8" r="4"/><path d="M2 20c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 010 8M18 14c2.500 1 4 3 4 6"/>'),
  full: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'), open: svg('<path d="M3 19V5h6l2 3h10v11z"/>'),
};
for (const k of ['ents', 'list', 'full', 'open']) $(k).innerHTML = ICON[k];
for (const k of ['play', 'speed', 'ents', 'list', 'full', 'open']) { $(k).title = T[k]; $(k).setAttribute('aria-label', T[k]); }
$('time').setAttribute('aria-label', T.seek);
if (TOUCH) $('file').removeAttribute('accept'); // phone file pickers grey out extensions they do not know
$('full').hidden = !document.documentElement.requestFullscreen; // iPhone

const view = $('view'), names = $('names'), ctx = names.getContext('2d');
const SPEEDS = [0.1, 0.25, 0.5, 1, 1.5, 2, 4, 8];
let gl, skins, assets, ready, mapR = null, game = null, demo = null;
let t = 0, playing = false, speed = 1, entities = false, last = 0, idx = -1, wake = 0, loading = 0, lost = false, current = null, lock = null;
const mouse = { x: 0, y: 0 };

function status(text, bad) { $('status').textContent = text; $('status').className = bad ? 'bad' : ''; }

function setup() {
  gl = new GL(view);
  skins = new Skins(gl);
  ready = Promise.all([skins.init(), loadAssets(gl).then((a) => (assets = a))]);
  ready.catch(() => {});
}

function boot() {
  try { setup(); } catch { status(T['e:webgl'], true); $('pick').hidden = true; return; }
  // Phones drop the graphics context of background tabs: rebuild it and return to the same moment.
  view.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
  view.addEventListener('webglcontextrestored', async () => {
    const at = game && { t, playing, speed, entities, follow: game.follow, zoom: game.cam.zoom };
    mapR = null; // its textures are already gone
    try { setup(); } catch { location.reload(); return; }
    lost = false;
    if (!at) return;
    await open(current.source, current.name);
    if (!game) return;
    seek(at.t); setSpeed(at.speed); setEntities(at.entities); setPlaying(at.playing);
    game.follow = at.follow; game.cam.zoom = at.zoom;
  });
  requestAnimationFrame(frame);
  const url = new URLSearchParams(location.search).get('url');
  if (url && /^https:\/\//i.test(url)) openUrl(url);
}

/* ---------- opening ---------- */
async function openUrl(url) {
  busy(T.downloading);
  let buf;
  try { const r = await fetch(url, { credentials: 'omit' }); if (!r.ok) throw 0; buf = await r.arrayBuffer(); } catch { home(T['e:fetch']); return; }
  let name = url.split('/').pop().split('?')[0];
  try { name = decodeURIComponent(name); } catch { /* keep as is */ }
  open(buf, name);
}

function busy(text) { body.classList.add('home', 'busy'); $('player').hidden = true; playing = false; status(text); }
function home(error) { body.classList.add('home'); body.classList.remove('busy', 'idle'); $('player').hidden = true; status(error || '', !!error); }

async function open(source, name) {
  const id = ++loading;
  close();
  busy(T.loading);
  try {
    const buf = source instanceof ArrayBuffer ? source : await source.arrayBuffer();
    await ready;
    await new Promise((r) => setTimeout(r, 30)); // let the message paint
    const d = new Demo(buf);
    let map = null, mr = null;
    if (d.map) try { map = await loadMap(d.map); mr = new MapRenderer(gl, map); await mr.init(assets.entities); } catch (e) { console.warn('map', e); mr?.dispose(); map = mr = null; }
    d.map = null;
    if (id !== loading) { mr?.dispose(); return; }
    demo = d; mapR = mr; current = { source, name };
    game = new Game(gl, assets, skins, demo, map);
    start(name);
  } catch (e) {
    console.error(e);
    if (id === loading) home(T['e:' + e.message] || T['e:any']);
  }
}

function close() { mapR?.dispose(); mapR = game = demo = null; idx = -1; chatKey = null; $('people').hidden = true; $('list').setAttribute('aria-pressed', false); ctx.clearRect(0, 0, names.width, names.height); }

function start(name) {
  body.classList.remove('home', 'busy');
  $('player').hidden = false;
  document.title = `${demo.mapName} · DDNet Demo Viewer`;
  $('name').textContent = name.replace(/\.demo$/i, '');
  const r = $('time');
  r.max = demo.last - demo.first;
  $('marks').replaceChildren(...demo.markers.map((m) => { const i = document.createElement('i'); i.style.left = `${((m - demo.first) / Math.max(1, demo.last - demo.first)) * 100}%`; return i; }));
  t = demo.first; speed = 1; entities = !!mapR && !mapR.bg.length && !mapR.fg.length;
  setSpeed(1); setEntities(entities); setPlaying(true); stir();
}

/* ---------- controls ---------- */
async function keepAwake() {
  if (playing && !lock && document.visibilityState === 'visible') {
    try { lock = await navigator.wakeLock?.request('screen'); lock?.addEventListener('release', () => { lock = null; }); } catch { lock = null; }
  }
  if (!playing) lock?.release();
}
document.addEventListener('visibilitychange', keepAwake);
const stir = () => { wake = performance.now() + 2500; body.classList.remove('idle'); };
function setPlaying(v) { if (v && t >= demo.last) seek(demo.first); playing = v; $('play').innerHTML = v ? ICON.pause : ICON.play; keepAwake(); stir(); }
function setSpeed(v) { speed = v; $('speed').textContent = `${v}×`; }
function stepSpeed(d) { setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, SPEEDS.indexOf(speed) + d))]); stir(); }
function setEntities(v) { entities = v; $('ents').setAttribute('aria-pressed', v); }
function seek(to) { t = Math.min(demo.last, Math.max(demo.first, to)); idx = -1; game.parts = []; stir(); }
function people() { $('people').hidden = !$('people').hidden; $('list').setAttribute('aria-pressed', !$('people').hidden); peopleKey = null; stir(); }
async function fullscreen() {
  if (document.fullscreenElement) { document.exitFullscreen(); return; }
  try { await document.documentElement.requestFullscreen(); if (TOUCH) await screen.orientation.lock('landscape'); } catch { /* not available here */ }
}
function zoom(f, z = game.cam.zoom * f) { game.cam.zoom = Math.min(8, Math.max(0.2, z)); }

$('play').onclick = () => setPlaying(!playing);
$('speed').onclick = () => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]);
$('ents').onclick = () => setEntities(!entities);
$('list').onclick = people;
$('full').onclick = fullscreen;
$('back').textContent = T.back;
$('back').onclick = () => { game.follow = null; peopleKey = null; };
$('open').onclick = () => $('file').click();
$('time').oninput = (e) => seek(demo.first + +e.target.value);
$('file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) open(f, f.name); };

addEventListener('keydown', (e) => {
  if (!game || e.ctrlKey || e.metaKey || e.altKey) return;
  const onButton = e.target.tagName === 'BUTTON';
  const act = {
    Space: () => !onButton && setPlaying(!playing), KeyK: () => setPlaying(!playing),
    ArrowLeft: () => seek(t - 5 * TICKS), ArrowRight: () => seek(t + 5 * TICKS), ArrowUp: () => stepSpeed(1), ArrowDown: () => stepSpeed(-1),
    Comma: () => { setPlaying(false); seek(t - 1); }, Period: () => { setPlaying(false); seek(t + 1); },
    Home: () => seek(demo.first), End: () => seek(demo.last),
    KeyE: () => setEntities(!entities), KeyP: people, KeyF: fullscreen, KeyN: () => (game.names = !game.names),
    Equal: () => zoom(1 / 1.15), NumpadAdd: () => zoom(1 / 1.15), Minus: () => zoom(1.15), NumpadSubtract: () => zoom(1.15), Digit0: () => zoom(1, 1),
  }[e.code];
  if (!act) return;
  if (!(e.code === 'Space' && onButton)) e.preventDefault();
  act();
});

const pointers = new Map();
let moved = 0, pinch = 0, pinched = false, tapAt = 0, tapSide = 0;
view.addEventListener('pointerdown', (e) => { pointers.set(e.pointerId, [e.clientX, e.clientY]); if (pointers.size === 1) { moved = 0; pinched = false; } else pinched = true; pinch = 0; view.setPointerCapture(e.pointerId); });
view.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p || !game) return;
  const dx = e.clientX - p[0], dy = e.clientY - p[1];
  moved += Math.abs(dx) + Math.abs(dy);
  p[0] = e.clientX; p[1] = e.clientY;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) zoom(pinch / d);
    pinch = d;
  } else if (!pinched && moved > (e.pointerType === 'mouse' ? 6 : 14)) {
    game.follow = -1; peopleKey = null;
    const k = game.cam.w / view.clientWidth;
    game.cam.x -= dx * k; game.cam.y -= dy * k;
  }
});
const release = (e) => {
  if (!pointers.delete(e.pointerId) || !game || e.type === 'pointercancel') return;
  if (pointers.size || pinched) return;
  if (e.pointerType === 'mouse') { if (moved <= 6 && e.button === 0) setPlaying(!playing); return; }
  if (moved <= 14) tap(e);
};
/** Tap shows or hides the controls; double tap seeks at the sides and pauses in the middle. */
function tap(e) {
  const x = e.clientX / innerWidth, side = x < 1 / 3 ? -1 : x > 2 / 3 ? 1 : 0, now = performance.now();
  if (now - tapAt < 320 && side === tapSide) {
    if (side) { seek(t + side * 5 * TICKS); tapAt = now; } else { setPlaying(!playing); tapAt = 0; }
    return;
  }
  tapAt = now; tapSide = side;
  if (body.classList.contains('idle')) stir();
  else if (!$('people').hidden) people();
  else body.classList.add('idle');
}
view.addEventListener('pointerup', release);
view.addEventListener('pointercancel', release);
view.addEventListener('dblclick', () => { if (!TOUCH) fullscreen(); });
view.addEventListener('wheel', (e) => { if (game) { e.preventDefault(); zoom(Math.pow(1.0015, Math.max(-200, Math.min(200, e.deltaY)))); } }, { passive: false });
addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; if (e.pointerType === 'mouse' || e.target !== view) stir(); });

let over = 0;
const hasFile = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (hasFile(e)) { over++; body.classList.add('over'); } });
addEventListener('dragleave', (e) => { if (hasFile(e) && --over <= 0) { over = 0; body.classList.remove('over'); } });
addEventListener('dragover', (e) => { e.preventDefault(); mouse.x = e.clientX; mouse.y = e.clientY; });
addEventListener('drop', (e) => { e.preventDefault(); over = 0; body.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) open(f, f.name); });

/* ---------- hud ---------- */
const mmss = (s) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : m) + `:${String(s % 60).padStart(2, '0')}`; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const text = (e, v) => { if (e.textContent !== v) e.textContent = v; };
let chatKey = null, peopleKey = null;

function hud() {
  $('back').hidden = game.follow !== -1;
  const r = $('time'), at = Math.floor(t - demo.first);
  if (+r.value !== at) r.value = at;
  r.style.setProperty('--p', `${(at / Math.max(1, demo.last - demo.first)) * 100}%`);
  text($('pos'), `${mmss(at / TICKS)} / ${mmss((demo.last - demo.first) / TICKS)}`);
  const gi = game.cur.get(OBJ.GAMEINFO)?.values().next().value;
  text($('clock'), gi ? mmss((gi[1] & 8 && gi[3] < 0 ? t + gi[3] : t - gi[2]) / TICKS) : '');

  const C = demo.chat, end = lastBefore(C, t);
  let from = end + 1;
  while (from > 0 && end - from < 7 && t - C[from - 1].tick < 14 * TICKS) from--;
  const key = `${from}:${end}`;
  if (key !== chatKey) {
    chatKey = key;
    $('chat').replaceChildren(...C.slice(from, end + 1).map((m) => {
      const li = el('li', m.cid < 0 ? 'srv' : m.team ? 'team' : '');
      if (m.cid >= 0) li.append(el('b', '', `${game.clients.get(m.cid)?.name ?? '#' + m.cid}: `));
      li.append(m.text);
      return li;
    }));
  }
  const b = lastBefore(demo.broadcasts, t);
  if (b >= 0 && t - demo.broadcasts[b].tick < 5 * TICKS) text($('cast'), demo.broadcasts[b].text);
  else text($('cast'), !mapR && t - demo.first < 4 * TICKS ? T.nomap : '');

  if (!$('people').hidden) {
    const L = game.list.filter((p) => p.client).sort((a, b) => a.spec - b.spec || a.client.name.localeCompare(b.client.name));
    const k = L.map((p) => `${p.id}${p.spec}${p.client.name}`).join() + game.follow;
    if (k !== peopleKey) {
      peopleKey = k;
      const row = (id, name, off) => {
        const li = el('li'), x = el('button', off ? 'off' : '', name);
        x.setAttribute('aria-pressed', game.follow === id);
        x.onclick = () => { game.follow = id; peopleKey = null; };
        li.append(x);
        return li;
      };
      $('people').firstElementChild.replaceChildren(row(null, T.auto), row(-1, T.free), ...L.map((p) => row(p.id, p.client.name, p.spec)));
    }
  }
}

/* ---------- frame ---------- */
function resize() {
  const d = Math.min(2, devicePixelRatio || 1), w = Math.max(1, Math.round(view.clientWidth * d)), h = Math.max(1, Math.round(view.clientHeight * d));
  if (view.width !== w || view.height !== h) { view.width = names.width = w; view.height = names.height = h; }
  return w / h;
}

function viewSize(aspect, z) { // same field of view as the client
  let w = Math.sqrt(1150000 * aspect), h = w / aspect;
  if (w > 1500) { w = 1500; h = w / aspect; }
  if (h > 1050) { h = 1050; w = h * aspect; }
  return [w * z, h * z];
}

function homeTee() {
  gl.clear(0x17 / 255, 0x19 / 255, 0x1d / 255);
  if (!skins.default) return;
  const w = innerWidth, h = innerHeight, k = Math.min(h * 0.3, w * 0.5, 210) / 64, cy = h * (h <= 460 ? 0.2 : 0.29);
  gl.setView((-w / 2) / k, -cy / k, w / k, h / k);
  const dx = mouse.x - w / 2, dy = mouse.y - cy, d = Math.hypot(dx, dy) || 1, f = Math.min(1, d / 120);
  Game.prototype.tee.call({ gl }, { tex: skins.default.tex, body: WHITE, feet: WHITE }, new Anim().add('idle', 0), body.classList.contains('over') ? 3 : body.classList.contains('busy') ? 2 : 0, (dx / d) * f, (dy / d) * f, 0, 0, 1, true);
  gl.flush();
}

function frame(now) {
  requestAnimationFrame(frame);
  if (lost) return;
  const dt = Math.min(0.1, (now - last) / 1000 || 0);
  last = now;
  const aspect = resize();
  if (!game) { homeTee(); return; }
  if (playing) {
    t += dt * TICKS * speed;
    if (t >= demo.last) { t = demo.last; setPlaying(false); }
    if (now > wake && $('people').hidden) body.classList.add('idle');
  }
  const cam = game.cam;
  [cam.w, cam.h] = viewSize(aspect, cam.zoom);

  const i = demo.indexAt(Math.floor(t));
  if (idx >= 0 && i > idx && i - idx < 60) for (let k = idx + 1; k <= i; k++) { const n = Math.min(k + 1, demo.ticks.length - 1); game.events(demo.snap(n), n > 0 ? demo.snap(n - 1) : null); }
  idx = i;
  game.update(t);
  if (playing) game.tickParticles(dt * speed);

  gl.clear(0.5, 0.5, 0.5);
  const gi = game.cur.get(OBJ.GAMEINFO)?.values().next().value, ms = 1000 / TICKS;
  const time = { tick: t * ms, round: (t - (gi ? gi[2] : 0)) * ms };
  if (mapR) mapR.draw(entities ? mapR.physics : mapR.bg, cam, time);
  gl.setView(cam.x - cam.w / 2, cam.y - cam.h / 2, cam.w, cam.h);
  game.draw();
  gl.flush();
  if (mapR && !entities) mapR.draw(mapR.fg, cam, time);
  gl.setView(cam.x - cam.w / 2, cam.y - cam.h / 2, cam.w, cam.h);
  game.drawParticles(false);
  gl.flush();
  game.drawNames(ctx, names.width, names.height);
  hud();
}

boot();
