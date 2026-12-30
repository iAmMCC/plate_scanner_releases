// 掃描時持續定位，遇到車的當下才有準確位置。
const FRESH = 20000; // 這段時間內的位置算是現在的（毫秒）
const RECENT = 120000;
const WAIT = 20000;

export class Places {
  #watch = null;
  #tracking = false;
  #latest = null;
  #waiting = new Set();

  constructor(geolocation = navigator.geolocation) {
    this.geolocation = geolocation;
  }

  /** 詢問權限；只有明確拒絕時回傳 false，一時收不到訊號不算。 */
  request() {
    if (!this.geolocation) return Promise.resolve(false);
    return new Promise((resolve) => {
      this.geolocation.getCurrentPosition((p) => {
        this.#update(p);
        resolve(true);
      }, (e) => resolve(e.code !== 1), { timeout: 10000, maximumAge: RECENT });
    });
  }

  track(on) {
    this.#tracking = on;
    if (on && this.#watch === null && this.geolocation) {
      this.#watch = this.geolocation.watchPosition((p) => this.#update(p), () => {},
        { enableHighAccuracy: true, maximumAge: 3000 });
    }
    this.#stopIfIdle();
  }

  /** 離開掃描畫面後，還有事件在等位置就先不停。 */
  #stopIfIdle() {
    if (this.#tracking || this.#waiting.size || this.#watch === null) return;
    this.geolocation.clearWatch(this.#watch);
    this.#watch = null;
  }

  #update({ coords, timestamp }) {
    const next = { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy,
      speed: coords.speed || 0, time: Math.min(timestamp, Date.now()) };
    const old = this.#latest;
    // 剛有較準的位置時，不要換成較不準的。
    if (!old || Date.now() - old.time > 10000 || next.accuracy <= old.accuracy) this.#latest = next;
    const now = this.#within(FRESH);
    if (!now) return;
    for (const done of this.#waiting) done(now);
  }

  #within(limit) {
    const p = this.#latest, age = p ? Date.now() - p.time : Infinity;
    if (age > limit) return null;
    // 移動中的誤差會隨時間變大，一併算進去。
    const accuracy = p.accuracy + (limit === FRESH ? 0 : (p.speed * age) / 1000);
    return { latitude: p.latitude, longitude: p.longitude, accuracy };
  }

  /** 兩分鐘內的最後位置，馬上回傳。 */
  last() {
    return this.#within(RECENT);
  }

  /** 現在的位置；沒有就等新的，等不到回傳 null。 */
  locate() {
    const now = this.#within(FRESH);
    if (now || this.#watch === null) return Promise.resolve(now);
    return new Promise((resolve) => {
      const done = (place) => {
        clearTimeout(timer);
        this.#waiting.delete(done);
        this.#stopIfIdle();
        resolve(place);
      };
      const timer = setTimeout(done, WAIT, null);
      this.#waiting.add(done);
    });
  }
}
