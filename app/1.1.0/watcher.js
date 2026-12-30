// 看到名單上的車時提醒並記錄；規則與 App 的 sighting_watcher.dart 相同。

/** 離開畫面超過這段時間再出現，才算另一次。 */
const AGAIN = 5 * 60 * 1000;

export class SightingWatcher {
  #lastSeen = new Map();

  constructor(store, settings, alerts, places) {
    Object.assign(this, { store, settings, alerts, places });
  }

  /** 提醒的設定改變時，眼前的車重新算。 */
  forget() {
    this.#lastSeen.clear();
  }

  /** seen 是目前畫面上已確認的車牌 [{plate, box}]，這一格沒看到時 box 為 null；
   *  photoOf(box) 裁下車牌照片（影格一下子就換掉了，所以立刻呼叫）。 */
  async see(seen, now, photoOf = () => null) {
    const on = this.settings.options;
    if (!on.size) return;
    for (const [plate, t] of this.#lastSeen) if (now - t >= AGAIN) this.#lastSeen.delete(plate);
    const met = [];
    for (const { plate, box } of seen) {
      // 名單外的車也記著，剛加入名單的車才不會馬上響。
      const isNew = !this.#lastSeen.has(plate);
      this.#lastSeen.set(plate, now);
      if (!isNew) continue;
      const exact = this.store.lookup(plate), v = exact ?? this.store.lookupByNumber(plate);
      if (!v) continue;
      const wanted = (v.alert && on.has('notify')) || (v.log && on.has('log'));
      const event = { time: now, plate, name: v.name, note: v.note, onlyDigits: !exact, place: null };
      met.push(this.#handle(event, v, box && wanted ? photoOf(box) : null, new Set(on)));
    }
    await Promise.all(met);
  }

  async #handle(event, v, pending, on) {
    // 沒有照片、提醒失敗，都要照樣做其他的事，也不能影響辨識。
    const attempt = async (what) => {
      try {
        return await what();
      } catch (e) {
        console.warn('提醒與記錄', e);
        return null;
      }
    };
    const photo = await attempt(() => pending);
    if (v.alert && ['sound', 'vibrate', 'notify'].some((o) => on.has(o))) {
      await attempt(() => this.alerts.alert(on, { event, photo, sound: v.sound ?? this.settings.sound }));
    }
    if (v.log && on.has('log')) await attempt(() => this.#log(event, photo));
  }

  async #log(event, photo) {
    // 先記下來，位置稍後補上，中途關掉也不會漏記。
    const id = await this.store.addEvent(event, photo);
    const last = this.places.last();
    if (last) await this.store.setPlace(id, last);
    const place = await this.places.locate(); // 等到更新的位置就換掉
    if (place) await this.store.setPlace(id, place);
  }
}
