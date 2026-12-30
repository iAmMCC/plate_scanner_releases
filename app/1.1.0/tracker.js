// 把逐格的結果串成穩定的框，並決定下一格要看哪裡；與 App 的 plate_tracker.dart 相同。
import { center, clamp, isFullyVisible, length, minus, mix, shift } from './geometry.js';
import { plateKey } from './plates.js';

export const FULL = { w: 224, h: 384 }; // 整個畫面
export const QUICK = { w: 160, h: 288 }; // 快速掃描，會漏掉遠處的小車牌
export const NEAR = { w: 160, h: 160 }; // 只看已知車牌的附近

/** 不到這個寬度的車牌很難讀，讀到也容易錯。 */
export const SMALL_PLATE = 50;

export const scaleOf = (area, shape) => Math.min(shape.w / area.w, shape.h / area.h);

const MIN_HITS = 2; // 看到幾次才顯示
const MIN_READS = 2; // 同一號碼讀到幾次才算確認
const RECENT = 10000; // 相似的號碼在多久內互相比較次數（毫秒，以下同）
const MAX_GAP = 700;
const MAX_UNSEEN = 2000; // 掃描剛好都沒看到它所在的地方時，最多保留多久
const WIDE_SCAN_EVERY = 400;
const REREAD_EVERY = 300;
const MAX_LEAD = 80; // 最多往前推算多久

class Track {
  constructor(box, now) {
    this.box = this.shown = this.seen = box; // 平滑後、畫在畫面上、最後偵測到
    this.motion = this.velocity = { x: 0, y: 0 };
    this.trail = [{ at: center(box), time: now }]; // 新的在前
    this.hits = 1;
    this.missed = 0;
    this.lastSeen = now;
    this.lastRead = 0;
    this.plate = '';
    this.confirmed = false;
  }

  /** 這一格偵測到的位置；這一格漏看時為 null。 */
  get seenNow() {
    return this.missed ? null : this.seen;
  }

  update(box, now, lead) {
    this.hits++;
    this.missed = 0;
    this.lastSeen = now;
    const since = now - this.trail[0].time;
    this.velocity = this.steadyVelocity(box, now);
    this.motion = minus(center(box), center(this.seen));
    this.seen = box;
    this.trail.unshift({ at: center(box), time: now });
    if (this.trail.length > 3) this.trail.pop();
    // 移動幅度大時直接跟上；否則先移到依速度該在的位置，剩下的差距當作抖動平滑掉。
    const moved = length(minus(center(box), center(this.box)));
    this.box = moved > this.box.h * 0.5
      ? box
      : mix(shift(this.box, this.velocity, Math.max(0, since)), box, 0.6);
    this.shown = shift(this.box, this.velocity, lead);
  }

  /** 取「與上一格相比」和「最近幾格平均」中較慢的；方向相反就當作停住。 */
  steadyVelocity(box, now) {
    const last = this.trail[0], first = this.trail.at(-1), zero = { x: 0, y: 0 };
    const sinceLast = now - last.time;
    if (sinceLast <= 0) return zero;
    const moved = minus(center(box), first.at);
    // 偵測本身就有些微抖動，移動夠明顯才算數，否則靜止時框會晃。
    const noise = (box.w * 0.03) / Math.max(length(moved), 0.001);
    if (noise >= 1) return zero;
    const a = minus(center(box), last.at);
    const pick = (k) => {
      const p = a[k] / sinceLast, q = moved[k] / (now - first.time);
      return p * q <= 0 ? 0 : Math.abs(p) < Math.abs(q) ? p : q;
    };
    return { x: pick('x') * (1 - noise * noise), y: pick('y') * (1 - noise * noise) };
  }
}

export class PlateTracker {
  tracks = [];
  reads = new Map(); // 最近讀到的每個號碼與時間；跟丟後重新找到時仍有效
  lastWideScan = -Infinity;
  turn = 0;
  scan = null;

  get visible() {
    return this.tracks.filter((t) => t.hits >= MIN_HITS || t.confirmed);
  }

  clear() {
    this.tracks = [];
    this.reads.clear();
  }

  /** 下一格要看哪裡：跟住車牌時只看附近，並定時找新的車。 */
  nextScan(size, now) {
    const near = now - this.lastWideScan < WIDE_SCAN_EVERY ? this.areaOfAll(size) : null;
    if (near) return (this.scan = { area: near, shape: NEAR, near: true });
    this.lastWideScan = now;
    const { area, shape } = this.wideScan(size);
    // 手機橫拿時，模型的輸入也轉成橫的。
    const turned = size.w > size.h ? { w: shape.h, h: shape.w } : shape;
    return (this.scan = { area, shape: turned, whole: area.w === size.w });
  }

  /** 輪流掃描整個畫面，和放大看其中四分之一；遠處的車多半在中央，所以中央看得最勤。 */
  wideScan({ w, h }) {
    const turn = this.turn++;
    if (turn % 2 === 0) {
      const quick = !this.tracks.length && turn % 4 === 0;
      return { area: { x: 0, y: 0, w, h }, shape: quick ? QUICK : FULL };
    }
    const corner = (turn >> 2) % 4;
    const [x, y] = turn % 4 === 1 ? [0.5, 0.5] : [corner % 2, corner >> 1];
    return { area: { x: (w / 2) * x, y: (h / 2) * y, w: w / 2, h: h / 2 }, shape: FULL };
  }

  /** 剛才的掃描看不看得到 t；看不到就不能當作它消失了。 */
  couldSee(t) {
    const s = this.scan;
    if (!s || s.near) return true;
    return (s.whole || isFullyVisible(t.seen, s.area)) &&
      t.seen.w * scaleOf(s.area, s.shape) >= 20;
  }

  /** 涵蓋所有追蹤中車牌的區域；null 表示該掃描整個畫面。 */
  areaOfAll(size) {
    // 剛跟丟時車牌可能在任何地方；小車牌偶爾會漏看，先在原地多找兩次。
    if (!this.tracks.length ||
        this.tracks.some((t) => t.missed > (t.seen.w < 100 ? 2 : 0))) return null;
    const next = this.tracks.map((t) => shift(t.seen, t.motion));
    const x1 = Math.min(...next.map((b) => b.x)), y1 = Math.min(...next.map((b) => b.y));
    const x2 = Math.max(...next.map((b) => b.x + b.w)), y2 = Math.max(...next.map((b) => b.y + b.h));
    const widths = this.tracks.map((t) => t.seen.w), extent = Math.max(x2 - x1, y2 - y1);
    // 前後左右各留兩面車牌寬，移動再快也不會跑出去。
    const side = Math.min(Math.max(320, extent + 4 * Math.max(...widths)), size.w, size.h);
    // 車牌分散或大小懸殊時，縮小後會看不清楚，不如掃描整個畫面。
    if (extent > side || side > 8 * Math.max(40, Math.min(...widths))) return null;
    return {
      x: clamp((x1 + x2 - side) / 2, 0, size.w - side),
      y: clamp((y1 + y2 - side) / 2, 0, size.h - side),
      w: side,
      h: side,
    };
  }

  /** 號碼已確認的車牌不必每格重讀，隔一下核對是否換了車即可。 */
  needsReading(box, now) {
    const t = nearest(this.tracks, { box, plate: '' }, 0);
    return !t || !t.confirmed || now - t.lastRead >= REREAD_EVERY;
  }

  /** detections 是 [{box, plate}]；lead 是影格到畫面顯示經過幾毫秒，框會往前推算這段時間。 */
  update(detections, now, lead = 0) {
    // 只補八成：寧可稍微落後，也不要在急停時衝過頭。
    const ahead = Math.min(lead, MAX_LEAD) * 0.8;
    for (const t of this.tracks) if (this.couldSee(t)) t.missed++;
    this.tracks = this.tracks.filter((t) => {
      const gap = now - t.lastSeen;
      return !((!this.couldSee(t) && gap > MAX_UNSEEN) || (t.missed > 2 && gap > MAX_GAP));
    });
    for (const [plate, times] of this.reads) {
      const left = times.filter((at) => now - at <= RECENT);
      if (left.length) this.reads.set(plate, left);
      else this.reads.delete(plate);
    }
    const free = new Set(this.tracks), pending = [];
    // 號碼相同者優先配對，避免相鄰車輛互相搶框。
    for (const d of detections) {
      const t = d.plate && [...free].find((t) => t.plate === d.plate);
      if (!t) {
        pending.push(d);
        continue;
      }
      free.delete(t);
      t.update(d.box, now, ahead);
      this.read(t, d.plate, now);
    }
    for (const d of pending) {
      let t = nearest(free, d, 1);
      if (t) {
        free.delete(t);
        t.update(d.box, now, ahead);
      } else {
        this.tracks.push((t = new Track(d.box, now)));
      }
      this.read(t, d.plate, now);
    }
  }

  /** t 這一格讀到 plate：重新決定它是哪個號碼，次數少的當成誤讀。 */
  read(t, plate, now) {
    if (!plate) return;
    t.lastRead = now;
    this.reads.set(plate, [...(this.reads.get(plate) ?? []), now]);
    // 旁邊那輛車真的就是這個號碼時，兩輛都是對的，不能互相當成誤讀。
    const others = new Set(
      this.tracks.filter((o) => o !== t && o.missed <= 1).map((o) => o.plate));
    const count = (p) => this.reads.get(p)?.length ?? 0;
    let best = t.plate || plate;
    for (const p of this.reads.keys()) {
      if (count(p) > count(best) && !others.has(p) && similar(p, plate) && similar(p, t.plate)) {
        best = p;
      }
    }
    const enough = count(best) >= MIN_READS;
    // 已確認的號碼，要等另一個也讀到夠多次才會換掉。
    if (t.confirmed && !enough) return;
    t.plate = best;
    t.confirmed = enough;
  }
}

/** 與 d 是同一面的車牌：位置重疊，或上一格才看過、大小相近，只是移動太快。 */
function nearest(tracks, d, justSeen) {
  let best = null, closest = Infinity;
  for (const t of tracks) {
    const jump = minus(center(d.box), center(t.seen));
    const off = Math.min(length(jump), length(minus(jump, t.motion)));
    const same = overlaps(t.seen, d.box) ||
      (t.missed <= justSeen && off < t.seen.w && Math.abs(d.box.w / t.seen.w - 1) < 0.4);
    if (same && off < closest && similar(t.plate, d.plate)) {
      best = t;
      closest = off;
    }
  }
  return best;
}

function overlaps(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return false;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h) > 0.2;
}

/** 同一面車牌的誤讀通常只差一兩個字；差更多就當成另一輛車。 */
function similar(a, b) {
  if (!a || !b) return true;
  const x = plateKey(a), y = plateKey(b);
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++) {
      row.push(Math.min(prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1), prev[j] + 1, row[j - 1] + 1));
    }
    prev = row;
  }
  return prev.at(-1) <= 2;
}
