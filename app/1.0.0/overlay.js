// 黃框與漫畫式對話泡泡；外觀與 App 的 plate_overlay.dart 相同。
import { clamp } from './geometry.js';
import { labelOf } from './store.js';
import { SMALL_PLATE } from './tracker.js';

const FONT = 'system-ui, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
const MAIN = { font: `400 24px ${FONT}`, height: 30, color: '#fff' };
const SMALL = { font: `800 15px ${FONT}`, height: 19 };
const TAIL = 15, GAP = 4, MARGIN = 9, MAX_WIDTH = 240, MAX_LINES = 3;

/** 還沒讀到號碼時，太大或太小的框都不顯示：多半是誤認，或根本讀不出來。 */
const worthShowing = (t, size) =>
  t.confirmed || (t.shown.w >= SMALL_PLATE && t.shown.w < size.w * 0.4);

/** 泡泡裡的文字：灰色小字是車牌，白色大字是暱稱，綠色小字是備註。 */
export function bubbleText(plate, store, s) {
  const exact = store.lookup(plate), v = exact ?? store.lookupByNumber(plate);
  if (!v) return [{ text: plate, ...MAIN }];
  const label = { text: exact ? labelOf(v) : s.maybe(labelOf(v)), ...MAIN };
  if (!v.name) return [label]; // 沒填暱稱就只顯示備註
  return [
    { text: plate, ...SMALL, color: '#d5d3d6' },
    label,
    ...(v.note ? [{ text: v.note.replace(/\s+/g, ' '), ...SMALL, color: '#7be88a' }] : []),
  ];
}

/** 太長的換行，超過三行以「…」結尾。 */
function wrap(ink, parts) {
  const lines = [];
  for (const part of parts) {
    ink.font = part.font;
    let line = '';
    for (const c of part.text) {
      if (line && ink.measureText(line + c).width > MAX_WIDTH) {
        lines.push({ ...part, text: line });
        line = '';
      }
      line += c;
    }
    lines.push({ ...part, text: line });
  }
  if (lines.length > MAX_LINES) {
    lines.length = MAX_LINES;
    lines[MAX_LINES - 1].text = `${lines[MAX_LINES - 1].text.slice(0, -1)}…`;
  }
  for (const l of lines) {
    ink.font = l.font;
    l.width = ink.measureText(l.text).width;
  }
  return lines;
}

/** 手繪感的方框：四邊微彎、四角不一，彎彎的尾巴指向車牌。 */
function bubbleShape(r, target, above) {
  const left = r.x, right = r.x + r.w, mid = r.x + r.w / 2, half = r.y + r.h / 2;
  // 泡泡在車牌下方時上下翻轉，尾巴朝上。
  const y = (v) => (above ? v : 2 * r.y + r.h - v);
  const top = r.y, bottom = r.y + r.h;
  const x = clamp(target, left + 24, right - 36), tip = clamp(target, left + 8, right - 8);
  const p = new Path2D(), curve = (a, b, c, d) => p.quadraticCurveTo(a, y(b), c, y(d));
  p.moveTo(left + 10, y(top + 2));
  curve(mid, top - 5, right - 9, top + 1);
  curve(right + 2, top + 2, right, top + 12);
  curve(right + 5, half, right - 1, bottom - 11);
  curve(right - 2, bottom, right - 12, bottom);
  p.lineTo(x + 16, y(bottom + 1));
  curve(x + 12, bottom + 9, tip, bottom + TAIL);
  curve(x + 1, bottom + 8, x - 4, bottom + 1);
  p.lineTo(left + 10, y(bottom - 1));
  curve(left - 1, bottom - 2, left + 1, bottom - 13);
  curve(left - 5, half, left, top + 12);
  curve(left + 1, top + 2, left + 10, top + 2);
  p.closePath();
  return p;
}

function stroke(ink, path, width, color) {
  ink.lineWidth = width;
  ink.strokeStyle = color;
  ink.stroke(path);
}

function drawFrame(ink, b) {
  const arm = Math.min(b.w, b.h) / 5, r = Math.min(6, arm / 2), p = new Path2D();
  for (const [x, y, dx, dy] of [[b.x, b.y, 1, 1], [b.x + b.w, b.y, -1, 1],
    [b.x + b.w, b.y + b.h, -1, -1], [b.x, b.y + b.h, 1, -1]]) {
    p.moveTo(x, y + arm * dy);
    p.lineTo(x, y + r * dy);
    p.quadraticCurveTo(x, y, x + r * dx, y);
    p.lineTo(x + arm * dx, y);
  }
  stroke(ink, p, 2, '#00000061'); // 襯一點暗邊，在白色車身上也看得到
  stroke(ink, p, 1, '#ffd600');
}

function drawBubble(ink, lines, box, screen) {
  const w = Math.max(Math.max(...lines.map((l) => l.width)) + 30, 96);
  const h = lines.reduce((sum, l) => sum + l.height, 0) + 18;
  // 預設放在框上方；空間不足時放下方，再不行就貼著畫面邊緣。
  const middle = box.x + box.w / 2;
  const x = clamp(middle - w / 2, MARGIN, Math.max(MARGIN, screen.w - w - MARGIN));
  const above = box.y - GAP - TAIL - h >= 0;
  const y = above ? box.y - GAP - TAIL - h : Math.min(box.y + box.h + GAP + TAIL, Math.max(0, screen.h - h));
  const rect = { x, y, w, h }, path = bubbleShape(rect, middle, above);
  // 影子只畫在外側，才不會弄髒半透明的泡泡。
  ink.save();
  const outside = new Path2D();
  outside.rect(0, 0, screen.w, screen.h);
  outside.addPath(path);
  ink.clip(outside, 'evenodd');
  ink.translate(7, 7);
  ink.fillStyle = '#000000cc';
  ink.fill(path);
  ink.restore();
  ink.fillStyle = '#00000080';
  ink.fill(path);
  stroke(ink, path, 5.5, '#000');
  stroke(ink, path, 2.4, '#fff');
  let at = y + 9;
  for (const l of lines) {
    ink.font = l.font;
    ink.fillStyle = l.color;
    ink.fillText(l.text, x + (w - l.width) / 2, at + l.height / 2);
    at += l.height;
  }
  return rect;
}

/** 重畫所有黃框與泡泡；回傳可以點的區域 [{plate, areas}]。 */
export function drawPlates(canvas, tracks, size, store, s) {
  const ratio = Math.min(devicePixelRatio, 3);
  const screen = { w: canvas.clientWidth, h: canvas.clientHeight };
  const w = Math.round(screen.w * ratio), h = Math.round(screen.h * ratio);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ink = canvas.getContext('2d'), k = screen.w / size.w;
  ink.setTransform(ratio, 0, 0, ratio, 0, 0);
  ink.clearRect(0, 0, screen.w, screen.h);
  ink.lineCap = ink.lineJoin = 'round';
  ink.textBaseline = 'middle';
  const items = tracks.filter((t) => worthShowing(t, size)).map((t) => ({
    t, box: { x: t.shown.x * k, y: t.shown.y * k, w: t.shown.w * k, h: t.shown.h * k },
  }));
  for (const i of items) drawFrame(ink, i.box);
  return items.filter((i) => i.t.confirmed).map(({ t, box }) => ({
    plate: t.plate,
    areas: [
      // 小框也要好點，往外放寬觸控範圍；點泡泡也可以。
      { x: box.x - 20, y: box.y - 20, w: box.w + 40, h: box.h + 40 },
      drawBubble(ink, wrap(ink, bubbleText(t.plate, store, s)), box, screen),
    ],
  }));
}
