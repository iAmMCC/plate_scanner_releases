// 遇到名單上的車時要做什麼；都預設關閉，由使用者自己開。
export const OPTIONS = ['sound', 'vibrate', 'notify', 'log'];
export const STANDARD_SOUND = 'app:marimba';
const KEY = 'platewho-alerts';

export class Settings {
  onchange = () => {};

  constructor(storage = localStorage) {
    this.storage = storage;
    let saved = {};
    try {
      saved = JSON.parse(storage.getItem(KEY)) ?? {};
    } catch {
      // 壞掉就當作沒設定過
    }
    this.options = new Set(OPTIONS.filter((o) => saved.options?.includes(o)));
    this.sound = saved.sound ?? STANDARD_SOUND;
  }

  set(option, on) {
    if (on) this.options.add(option);
    else this.options.delete(option);
    this.#save();
    this.onchange();
  }

  setSound(sound) {
    this.sound = sound ?? STANDARD_SOUND;
    this.#save();
  }

  #save() {
    this.storage.setItem(KEY, JSON.stringify({ options: [...this.options], sound: this.sound }));
  }
}
