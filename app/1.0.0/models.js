// 兩個模型的輸入與輸出格式；與 App 的 plate_models.dart 相同。
import { parsePlate } from './plates.js';
import { scaleOf } from './tracker.js';

export const READER = { w: 128, h: 64 };
const MIN_SCORE = 0.3, MAX_PLATES = 6;
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_';

/** area 等比縮放後放在模型輸入的哪裡；不足處補灰。 */
export function placeOf(area, shape) {
  const s = scaleOf(area, shape);
  return {
    x: Math.round((shape.w - area.w * s) / 2),
    y: Math.round((shape.h - area.h * s) / 2),
    w: Math.round(area.w * s),
    h: Math.round(area.h * s),
  };
}

/** RGBA → 偵測模型的 1×3×高×寬（0～1）。 */
export function detectorInput(rgba) {
  const n = rgba.length / 4, out = new Float32Array(3 * n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    out[i] = rgba[p] / 255;
    out[n + i] = rgba[p + 1] / 255;
    out[2 * n + i] = rgba[p + 2] / 255;
  }
  return out;
}

/** RGBA → 讀號碼模型的 1×64×128×3。 */
export function readerInput(rgba) {
  const out = new Uint8Array((rgba.length / 4) * 3);
  for (let p = 0, o = 0; p < rgba.length; p += 4) {
    out[o++] = rgba[p];
    out[o++] = rgba[p + 1];
    out[o++] = rgba[p + 2];
  }
  return out;
}

/** 輸出每列為 [批次, x1, y1, x2, y2, 類別, 分數]；換算回影像座標，分數高的在前。 */
export function parseDetections(out, area, shape) {
  const s = scaleOf(area, shape), found = [];
  const px = (shape.w - area.w * s) / 2, py = (shape.h - area.h * s) / 2;
  for (let i = 0; i + 7 <= out.length; i += 7) {
    if (out[i + 6] < MIN_SCORE) continue;
    const x = Math.max(area.x, (out[i + 1] - px) / s + area.x);
    const y = Math.max(area.y, (out[i + 2] - py) / s + area.y);
    const w = Math.min(area.x + area.w, (out[i + 3] - px) / s + area.x) - x;
    const h = Math.min(area.y + area.h, (out[i + 4] - py) / s + area.y) - y;
    // 台灣車牌寬約為高的兩倍多，斜拍會變高；太高或太細長的是誤判。
    const ratio = w / h;
    if (w >= 8 && h >= 4 && ratio >= 0.7 && ratio <= 5) found.push({ score: out[i + 6], box: { x, y, w, h } });
  }
  return found.sort((a, b) => b.score - a.score).slice(0, MAX_PLATES).map((f) => f.box);
}

/** 解讀號碼；把握不足時回傳空字串，留給下一格再讀。 */
export function parseReading(out, minScore) {
  let raw = '', worst = 1;
  for (let i = 0; i + ALPHABET.length <= out.length; i += ALPHABET.length) {
    let best = 0;
    for (let k = 1; k < ALPHABET.length; k++) if (out[i + k] > out[i + best]) best = k;
    if (ALPHABET[best] === '_') continue;
    raw += ALPHABET[best];
    worst = Math.min(worst, out[i + best]);
  }
  if (raw.length < 5 || worst < minScore) return '';
  // 不屬於已知格式的車牌（外交、臨時牌等）照原樣顯示，但要求更有把握。
  return parsePlate(raw) ?? (worst >= 0.8 ? raw : '');
}
