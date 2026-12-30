// 框都是 {x, y, w, h}，單位是影像的像素。
export const center = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const minus = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const length = (v) => Math.hypot(v.x, v.y);
export const shift = (b, v, k = 1) => ({ ...b, x: b.x + v.x * k, y: b.y + v.y * k });
export const clamp = (v, low, high) => Math.min(Math.max(v, low), high);

export function mix(a, b, t) {
  const at = (k) => a[k] + (b[k] - a[k]) * t;
  return { x: at('x'), y: at('y'), w: at('w'), h: at('h') };
}

/** 完整在 area 內；貼著邊緣的可能被切掉，讀出來會是不完整的號碼。 */
export function isFullyVisible(b, area) {
  const m = Math.min(area.w, area.h) * 0.005;
  return b.x >= area.x + m && b.y >= area.y + m &&
    b.x + b.w < area.x + area.w - m && b.y + b.h < area.y + area.h - m;
}
