// 播放音效、震動與通知。
import { STANDARD_SOUND } from './settings.js';

const LONGEST = 10; // 秒；選了整首歌也不會一直播

const dataUrl = (blob) => new Promise((ok, fail) => {
  const reader = new FileReader();
  reader.onload = () => ok(reader.result);
  reader.onerror = () => fail(reader.error);
  reader.readAsDataURL(blob);
});

export class Alerts {
  #audio = null;
  #playing = null;
  #decoded = new Map();

  constructor(store, strings) {
    this.store = store;
    this.strings = strings; // () => 目前語言的文字
  }

  canVibrate = 'vibrate' in navigator;
  canNotify = 'Notification' in globalThis && 'serviceWorker' in navigator;

  /** 瀏覽器要等使用者碰過畫面才准發出聲音；碰到時呼叫。不准時不會一直等。 */
  async unlock() {
    this.#audio ??= new AudioContext();
    if (this.audible) return;
    await Promise.race([this.#audio.resume().catch(() => {}), new Promise((ok) => setTimeout(ok, 500))]);
  }

  get audible() {
    return this.#audio?.state === 'running';
  }

  async alert(on, { event, photo, sound }) {
    if (on.has('vibrate')) this.vibrate();
    // 聲音放不出來時，通知還是要送。
    const jobs = [on.has('sound') && this.play(sound), on.has('notify') && this.notify(event, photo)];
    const failed = (await Promise.allSettled(jobs)).find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  vibrate() {
    navigator.vibrate?.([250, 120, 250]);
  }

  /** 播放內建音效或自己的檔案；檔案已經不在時改播木琴。 */
  async play(sound) {
    const [buffer] = await Promise.all([
      this.#load(sound).catch(() => this.#load(STANDARD_SOUND)), this.unlock()]);
    if (!this.audible) return; // 不要等解鎖後才突然補播
    this.#playing?.stop(); // 連續遇到兩台時重新播放
    const source = this.#audio.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#audio.destination);
    source.onended = () => { if (this.#playing === source) this.#playing = null; };
    source.start(0, 0, LONGEST);
    this.#playing = source;
  }

  async #load(sound) {
    if (this.#decoded.has(sound)) return this.#decoded.get(sound);
    let file;
    if (sound.startsWith('app:')) {
      const response = await fetch(new URL(`${sound.slice(4)}.wav`, import.meta.url));
      if (!response.ok) throw new Error(sound);
      file = await response.arrayBuffer();
    } else {
      file = (await this.store.ownSound(sound)).data.slice(0); // 解碼會把原本的清空
    }
    const buffer = await this.decode(file);
    this.#decoded.set(sound, buffer);
    return buffer;
  }

  decode(file) {
    this.#audio ??= new AudioContext();
    return this.#audio.decodeAudioData(file);
  }

  async requestNotifications() {
    return this.canNotify && (await Notification.requestPermission()) === 'granted';
  }

  /** 聲音與震動另外控制，所以通知本身是安靜的；同一面車牌只留最新一則。 */
  async notify(event, photo) {
    if (!this.canNotify || Notification.permission !== 'granted') return;
    const s = this.strings(), registration = await navigator.serviceWorker.ready;
    await registration.showNotification(event.plate, {
      body: `${s.clock(event.time)} - ${s.notice(event)}`,
      icon: new URL('icon-192.png', import.meta.url).href,
      ...(photo && { image: await dataUrl(photo) }),
      tag: event.plate,
      silent: true,
      lang: s.tag,
    });
  }
}
