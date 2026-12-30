// 一格影像 → 找車牌 → 讀號碼。
import { clamp, isFullyVisible } from './geometry.js';
import { detectorInput, parseDetections, parseReading, placeOf, READER, readerInput } from './models.js';
import { SMALL_PLATE } from './tracker.js';

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
// 影像留在 GPU 縮小，只把模型需要的一小塊讀回來。
const inkOf = (c) => c.getContext('2d', { willReadFrequently: false, alpha: false });

export class Recognizer {
  #frame = canvas(1, 1);
  #pads = new Map();

  constructor(engine) {
    this.engine = engine;
  }

  /** 留下 video 目前這一格的中央 1/zoom；找車牌與讀號碼要用同一格，車在動時才對得上。 */
  grab(video, zoom = 1) {
    const w = Math.round(video.videoWidth / zoom), h = Math.round(video.videoHeight / zoom);
    if (this.#frame.width !== w || this.#frame.height !== h) this.#frame = canvas(w, h);
    inkOf(this.#frame).drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - h) / 2, w, h, 0, 0, w, h);
    return { w, h };
  }

  /** 回傳 [{box, plate}]，由呼叫端交給 tracker。 */
  async recognize(size, tracker, now) {
    const scan = tracker.nextScan(size, now), { area, shape } = scan;
    const image = this.#pixels(area, shape, placeOf(area, shape));
    const boxes = parseDetections(await this.engine.detect(detectorInput(image), shape), area, shape);
    const found = [];
    for (const box of boxes) {
      const complete = isFullyVisible(box, area);
      // 放大看局部時，被邊緣切到的車牌位置不準，留給別次掃描。
      if (!complete && !scan.near && !scan.whole) continue;
      found.push({ box, plate: complete && tracker.needsReading(box, now) ? await this.#read(box) : '' });
    }
    return found;
  }

  /** 剛才那一格裡車牌的照片（PNG），四周多留一點邊。 */
  photo(box) {
    const m = box.h * 0.08, f = this.#frame;
    const x = Math.max(0, box.x - m), y = Math.max(0, box.y - m);
    const w = Math.min(f.width, box.x + box.w + m) - x, h = Math.min(f.height, box.y + box.h + m) - y;
    const out = canvas(clamp(Math.round((96 * w) / h), 48, 384), 96);
    inkOf(out).drawImage(f, x, y, w, h, 0, 0, out.width, out.height);
    return new Promise((resolve) => out.toBlob(resolve, 'image/png'));
  }

  async #read(box) {
    const image = this.#pixels(box, READER, { x: 0, y: 0, ...READER });
    return parseReading(await this.engine.read(readerInput(image)), box.w < SMALL_PLATE ? 0.9 : 0.5);
  }

  #pixels(area, { w, h }, place) {
    const key = `${w}x${h}`;
    if (!this.#pads.has(key)) this.#pads.set(key, canvas(w, h));
    const ink = inkOf(this.#pads.get(key));
    ink.fillStyle = 'rgb(114,114,114)';
    ink.fillRect(0, 0, w, h);
    ink.drawImage(this.#frame, area.x, area.y, area.w, area.h, place.x, place.y, place.w, place.h);
    return ink.getImageData(0, 0, w, h).data;
  }
}
