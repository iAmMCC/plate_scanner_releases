// 後鏡頭與它的變焦、焦距、手電筒。瀏覽器支援的項目不一，不支援的由畫面隱藏。
import { clamp } from './geometry.js';

const MAX_ZOOM = 8, MAX_DIGITAL_ZOOM = 4;

export class Camera {
  #track;
  #sending = false;
  #dirty = false;
  zoom = 1;
  torch = false;
  /** 固定的對焦位置，0 最遠、1 最近；null 為自動對焦。 */
  focus = null;
  onfailed = () => {}; // 收到不能用的項目：'torch' 或 'focus'

  constructor(video) {
    this.video = video;
  }

  get running() {
    return this.#track?.readyState === 'live';
  }

  async open() {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotSupportedError');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    this.#track = stream.getVideoTracks()[0];
    this.video.srcObject = stream;
    await this.video.play();
    const can = this.#track.getCapabilities?.() ?? {};
    // 鏡頭不能變焦時改用裁切放大。
    this.digital = !(can.zoom?.max > can.zoom?.min);
    this.minZoom = this.digital ? 1 : can.zoom.min;
    this.maxZoom = this.digital ? MAX_DIGITAL_ZOOM : Math.min(can.zoom.max, MAX_ZOOM);
    this.zoom = clamp(1, this.minZoom, this.maxZoom);
    this.hasTorch = !!can.torch;
    this.torch = false;
    const near = can.focusDistance?.min;
    this.hasFocus = !!can.focusMode?.includes('manual') && can.focusDistance.max > near;
    if (this.hasFocus) this.#range = { nearest: 1 / Math.max(near, 0.05), farthest: can.focusDistance.max };
    else this.focus = null;
    // 自動也要明確設定，以免鏡頭留著上次的位置。
    this.#apply();
  }

  #range;

  close() {
    this.#track?.stop();
    this.#track = null;
    this.video.srcObject = null;
  }

  /** 辨識時要自己裁切的倍率；鏡頭能變焦時影像本來就放大了。 */
  get crop() {
    return this.digital ? this.zoom : 1;
  }

  setZoom(value) {
    this.zoom = clamp(value, this.minZoom, this.maxZoom);
    if (!this.digital) this.#apply();
  }

  setTorch(on) {
    this.torch = on;
    this.#apply();
  }

  setFocus(position) {
    this.focus = position;
    this.#apply();
  }

  /** 對焦位置換算成公尺；最遠時為 Infinity。 */
  metersAt(position) {
    // 車輛多在 1 公尺以外，三次方讓這段距離佔滑桿的大半，比較好微調。
    const d = this.#range.nearest * position ** 3;
    return d < 0.02 || 1 / d >= this.#range.farthest ? Infinity : 1 / d;
  }

  /** 滑動時變化很快；一次只送一個給鏡頭，送完再送最新的，才不會越積越慢。 */
  async #apply() {
    this.#dirty = true;
    if (this.#sending) return;
    this.#sending = true;
    try {
      while (this.#dirty && this.running) {
        this.#dirty = false;
        await this.#send();
      }
    } finally {
      this.#sending = false;
    }
  }

  async #send() {
    // 每次都要送完整的設定，沒送到的項目會被恢復成預設。
    const all = [];
    if (!this.digital) all.push({ zoom: this.zoom });
    if (this.hasFocus) {
      all.push(this.focus === null
        ? { focusMode: 'continuous' }
        : { focusMode: 'manual', focusDistance: Math.min(this.metersAt(this.focus), this.#range.farthest) });
    }
    if (this.hasTorch) all.push({ torch: this.torch });
    if (!all.length) return;
    try {
      await this.#track.applyConstraints({ advanced: all });
    } catch {
      if (!this.running) return;
      // 多半是手動對焦或手電筒不能用，關掉後再送一次。
      const failed = this.focus !== null ? 'focus' : this.torch ? 'torch' : null;
      if (!failed) return;
      if (failed === 'focus') this.focus = null;
      else this.torch = false;
      this.#dirty = true;
      this.onfailed(failed);
    }
  }
}
