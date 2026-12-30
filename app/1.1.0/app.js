// 主畫面：相機預覽、黃框與泡泡、變焦與焦距。
import { Alerts } from './alerts.js';
import { Camera } from './camera.js';
import { dialog, h, icon, toast } from './dom.js';
import { Engine, enginePlan } from './engine.js';
import { drawPlates } from './overlay.js';
import { Pages } from './pages.js';
import { Places } from './places.js';
import { Recognizer } from './recognizer.js';
import { Settings } from './settings.js';
import { VehicleStore } from './store.js';
import { languageOf, languages, strings } from './strings.js';
import { PlateTracker } from './tracker.js';
import { SightingWatcher } from './watcher.js';

const $ = (id) => document.getElementById(id);
const LANGUAGE = 'platewho-language', STARTED = 'platewho-started';
const video = $('video'), view = $('view'), canvas = $('overlay');
const camera = new Camera(video), tracker = new PlateTracker();
const showSpeed = new URLSearchParams(location.search).has('speed'); // 網址加 ?speed 顯示速度

const app = { store: null, s: null, settings: new Settings(), places: new Places(),
  onclose: () => { tracker.clear(); showBell(); wake(); } };
let pages, watcher, engine, recognizer, targets = [], size = { w: 0, h: 0 };

// ---- 文字 ----
function setLanguage(code) {
  app.s = strings[code];
  document.documentElement.lang = app.s.tag;
  document.title = app.s.appName;
  for (const e of document.querySelectorAll('[data-s]')) e.textContent = app.s[e.dataset.s];
  for (const e of document.querySelectorAll('[data-label]')) {
    e.title = app.s[e.dataset.label];
    e.setAttribute('aria-label', e.title);
  }
  if (plan) showDownload();
  showControls();
  pages?.redraw();
}

async function chooseLanguage() {
  const current = Object.keys(strings).find((k) => strings[k] === app.s);
  const list = h('div', { className: 'menu' }, Object.entries(languages).map(([code, name]) =>
    h('button', { type: 'button', 'aria-current': code === current, onclick: (e) => {
      localStorage.setItem(LANGUAGE, code);
      setLanguage(code);
      e.currentTarget.closest('dialog').close();
    } }, name)));
  await dialog(app.s.language, list, [[app.s.cancel, null]]);
}

// ---- 開始 ----
let plan;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const ios = app.ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

function showDownload() {
  const mb = Math.round(plan.bytes / 1e6);
  $('download').textContent = mb ? app.s.introDownload(mb) : '';
}

function fail(text) {
  $('message').textContent = text;
  $('message').className = 'error';
  $('go').hidden = false;
  $('go').textContent = app.s.retry;
  $('welcome').hidden = false;
}

function progress(text) {
  $('message').textContent = text;
  $('message').className = '';
}

const cameraProblem = (e) => ({
  NotAllowedError: app.s.cameraPermission,
  SecurityError: app.s.cameraPermission,
  NotFoundError: app.s.noCamera,
  NotSupportedError: app.s.cameraUnsupported,
})[e.name] ?? app.s.cameraFailed(e.message || e.name);

/** 開相機，並在第一次時準備辨識引擎。先要權限，免得下載完才發現不能用。 */
async function start() {
  $('go').hidden = true;
  progress(app.s.preparing);
  try {
    await openCamera();
  } catch (e) {
    return fail(cameraProblem(e));
  }
  if (!engine) {
    try {
      engine = await Engine.start((done) =>
        progress(done < 1 ? app.s.downloading(Math.floor(done * 100)) : app.s.preparing));
    } catch (e) {
      camera.close();
      plan = await enginePlan();
      return fail(plan.bytes ? app.s.downloadFailed : app.s.engineFailed(e.message));
    }
    recognizer = new Recognizer(engine);
  }
  localStorage.setItem(STARTED, '1');
  $('welcome').hidden = true;
  remindDriver();
  wake();
}

async function openCamera() {
  await camera.open();
  tracker.clear();
  showControls();
  layout();
}

// ---- 辨識 ----
let looping = false;
const active = () => engine && camera.running && !document.hidden && !pages.any;

/** 確保辨識有在跑；不需要時迴圈會自己停。 */
async function wake() {
  if (looping) return;
  looping = true;
  locate();
  if (app.settings.options.has('sound')) app.alerts.unlock();
  try {
    let last = performance.now();
    while (active()) {
      await nextFrame();
      if (!active() || !video.videoWidth) continue;
      const taken = performance.now();
      size = recognizer.grab(video, camera.crop);
      let found;
      try {
        found = await recognizer.recognize(size, tracker, taken);
      } catch (e) {
        if (!active()) continue;
        if (await engine.recover()) continue;
        throw e;
      }
      // 框會停在畫面上直到下次更新，所以推算到這段時間的中間。
      const now = performance.now();
      tracker.update(found, taken, now - taken + (now - last) / 2);
      last = now;
      paint();
      watcher.see(tracker.visible.filter((t) => t.confirmed).map((t) => ({ plate: t.plate, box: t.seenNow })),
        Date.now(), (box) => recognizer.photo(box));
      hint();
      if (showSpeed) measure(now, now - taken);
    }
  } catch (e) {
    camera.close();
    engine.close();
    engine = null;
    fail(app.s.engineFailed(e.message));
  } finally {
    looping = false;
    app.places.track(false); // 沒在掃描就不定位
    if (!active()) clear();
  }
}

const locate = () => app.places.track(active() && app.settings.options.has('log'));

/** 要出聲但瀏覽器還不准時，請使用者點一下畫面。 */
function hint() {
  $('tap').hidden = !app.settings.options.has('sound') || app.alerts.audible;
}

/** 等相機送來新的一格，不重複辨識同一格。 */
const nextFrame = () => new Promise((resolve) => {
  const timer = setTimeout(resolve, 300);
  const go = () => { clearTimeout(timer); resolve(); };
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(go);
  else requestAnimationFrame(go);
});

function paint() {
  targets = drawPlates(canvas, tracker.visible, size, app.store, app.s);
}

function clear() {
  targets = [];
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}

const times = [];
function measure(now, ms) {
  times.push(now);
  while (now - times[0] > 2000) times.shift();
  const rate = ((times.length - 1) * 1000) / (now - times[0] || 1);
  $('speed').textContent = `${rate.toFixed(1)}/s  ${ms.toFixed(0)} ms  ${size.w}×${size.h}  ${Object.values(engine.used).join('+')}`;
}

// ---- 版面與操作 ----
/** 完整顯示相機畫面，黃框才會對準。 */
function layout() {
  const w = video.videoWidth || 9, ht = video.videoHeight || 16, stage = $('stage');
  const k = Math.min(stage.clientWidth / w, stage.clientHeight / ht);
  view.style.width = `${w * k}px`;
  view.style.height = `${ht * k}px`;
}

function showControls() {
  const on = camera.running, { s } = app;
  $('controls').hidden = !on;
  $('torch').hidden = !(on && camera.hasTorch);
  $('torch').setAttribute('aria-pressed', camera.torch);
  $('torch').replaceChildren(icon(camera.torch ? 'flash_on' : 'flash_off'));
  if (!on) return;
  const zoom = $('zoom');
  zoom.min = camera.minZoom;
  zoom.max = camera.maxZoom;
  zoom.value = camera.zoom;
  $('zoom-value').textContent = `${camera.zoom.toFixed(1)}×`;
  video.style.transform = camera.crop > 1 ? `scale(${camera.crop})` : '';
  $('focus-row').hidden = !camera.hasFocus;
  const auto = camera.focus === null;
  $('auto').setAttribute('aria-pressed', auto);
  $('focus').classList.toggle('dim', auto);
  if (!camera.hasFocus) return;
  const m = auto ? null : camera.metersAt(camera.focus);
  $('focus-value').textContent = auto ? '' : m === Infinity ? s.farthest : s.meters(m);
  $('focus').setAttribute('aria-valuetext', $('focus-value').textContent || s.auto);
}

function showBell() {
  $('alerts').replaceChildren(icon(app.settings.options.size ? 'notifications_active' : 'notifications_none'));
}

function setZoom(value) {
  camera.setZoom(value);
  showControls();
}

$('go').onclick = start;
$('language').onclick = chooseLanguage;
$('list').onclick = () => pages.list();
$('log').onclick = () => pages.log();
$('alerts').onclick = () => pages.alerts();
$('torch').onclick = () => { camera.setTorch(!camera.torch); showControls(); };
$('zoom').oninput = (e) => setZoom(Number(e.target.value));
$('focus').oninput = (e) => { camera.setFocus(Number(e.target.value)); showControls(); };
$('auto').onclick = () => { camera.setFocus(null); showControls(); };
camera.onfailed = (what) => {
  toast(what === 'focus' ? app.s.focusUnavailable : app.s.torchUnavailable);
  showControls();
};

canvas.onclick = (e) => {
  const inside = (a) => e.offsetX >= a.x && e.offsetX < a.x + a.w && e.offsetY >= a.y && e.offsetY < a.y + a.h;
  const hit = targets.find((t) => t.areas.some(inside));
  if (hit) pages.tapped(hit.plate);
};

// 兩指縮放
const fingers = new Map();
let pinch = null;
const spread = () => {
  const [a, b] = [...fingers.values()];
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
};
canvas.onpointerdown = (e) => {
  fingers.set(e.pointerId, e);
  if (fingers.size === 2) pinch = { spread: spread(), zoom: camera.zoom };
};
canvas.onpointermove = (e) => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, e);
  if (pinch && fingers.size === 2) setZoom((pinch.zoom * spread()) / pinch.spread);
};
canvas.onpointerup = canvas.onpointercancel = (e) => {
  fingers.delete(e.pointerId);
  pinch = null;
};

let reminder;
function remindDriver() {
  $('reminder').classList.add('show');
  clearTimeout(reminder);
  reminder = setTimeout(() => $('reminder').classList.remove('show'), 8000);
}

video.onresize = layout;
new ResizeObserver(layout).observe($('stage'));

/** 切到別的 App 時關掉相機，回來再開。 */
document.addEventListener('visibilitychange', async () => {
  if (!$('welcome').hidden) return;
  if (document.hidden) {
    camera.focus = null; // 每次回來都從自動對焦開始
    camera.close();
    clear();
    return;
  }
  remindDriver();
  app.store.reload().catch(() => {}); // 別的分頁可能改過名單
  if (camera.running) return wake();
  try {
    await openCamera();
    if (document.hidden) return camera.close();
    keepAwake();
    wake();
  } catch (e) {
    if (!document.hidden) fail(cameraProblem(e));
  }
});

const keepAwake = () => navigator.wakeLock?.request('screen').catch(() => {});

addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  pages.installPrompt = e;
});
addEventListener('appinstalled', () => { pages.installPrompt = null; });

// ---- 啟動 ----
setLanguage(languageOf(localStorage.getItem(LANGUAGE), navigator.language));
if (history.state?.depth) history.replaceState(null, ''); // 重新整理後回到主畫面
$('ios').hidden = !ios || standalone;
$('speed').hidden = !showSpeed;
pages = new Pages(app);
try {
  app.store = await VehicleStore.open();
} catch (e) {
  fail(app.s.failed(e?.message ?? e));
  throw e;
}
app.alerts = new Alerts(app.store, () => app.s);
watcher = new SightingWatcher(app.store, app.settings, app.alerts, app.places);
app.store.onchange = () => pages.redraw();
app.store.onevents = () => pages.redrawLog();
app.store.onrules = app.settings.onchange = () => watcher.forget();
app.store.cleanSounds(app.settings.sound).catch(() => {});
showBell();
for (const type of ['pointerup', 'keydown']) {
  addEventListener(type, () => { if (app.settings.options.has('sound')) app.alerts.unlock(); });
}
navigator.serviceWorker?.register(new URL('../sw.js', import.meta.url)).catch(() => {});
plan = await enginePlan();
showDownload();
$('go').disabled = false;
// 用過而且不必再下載，就直接開始。
if (localStorage.getItem(STARTED) && !plan.bytes) start().then(keepAwake);
else $('go').addEventListener('click', keepAwake, { once: true });
