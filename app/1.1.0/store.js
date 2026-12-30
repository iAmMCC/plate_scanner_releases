// 名單：存在瀏覽器的 IndexedDB，同時在記憶體保留一份，每一格影像都能馬上查。
import { plateKey } from './plates.js';

export class DuplicatePlate extends Error {}

const done = (request) => new Promise((ok, fail) => {
  request.onsuccess = () => ok(request.result);
  request.onerror = () => fail(request.error);
});

/** 用來稱呼這輛車：暱稱；沒填就用備註，再沒有就用車牌。 */
export const labelOf = (v) => v.name || v.note || v.plate;

const FIELDS = ['plate', 'name', 'note', 'alert', 'log', 'sound'];

/** 還原時要寫入的車：手機上沒有的，以及內容不同的。 */
export function compare(own, backup) {
  const numbers = new Set([...own.values()].flatMap((v) => v.plate.split('-')));
  const added = new Map(), changed = new Map();
  for (const v of backup) {
    const key = plateKey(v.plate), mine = own.get(key);
    // 只有尾號的資料，手機上已補成完整車牌就不再加。
    if (!mine) {
      if (!numbers.has(key)) added.set(key, v);
      continue;
    }
    // 備份不含自己的音效檔，還原時保留這裡選的。
    const next = !v.sound && isOwn(mine.sound) ? { ...v, sound: mine.sound } : v;
    if (FIELDS.some((f) => (mine[f] ?? null) !== (next[f] ?? null))) changed.set(key, next);
  }
  return { added: [...added.values()], changed: [...changed.values()] };
}

/** 自己的音效檔（存在 sounds），不是內建的。 */
export const isOwn = (sound) => !!sound?.startsWith('own:');

export class VehicleStore {
  #db;
  byKey = new Map();
  onchange = () => {}; // 名單改變
  onrules = () => {}; // 某台車要不要提醒、記錄改變
  onevents = () => {}; // 事件記錄改變

  static async open(name = 'platewho') {
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      if (oldVersion < 1) db.createObjectStore('vehicles');
      if (oldVersion < 2) {
        db.createObjectStore('events', { autoIncrement: true }).createIndex('time', 'time');
        db.createObjectStore('photos'); // 與事件同一個編號；分開放，列出記錄時不必全部讀進來
        db.createObjectStore('sounds');
      }
    };
    const store = new VehicleStore();
    store.#db = await done(request);
    // 以後的版本要升級資料庫時，不要卡住它。
    store.#db.onversionchange = () => store.#db.close();
    await store.reload();
    return store;
  }

  /** 別的分頁可能改過，切回來時重讀。 */
  async reload() {
    const table = this.#db.transaction('vehicles').objectStore('vehicles');
    const [keys, values] = await Promise.all([done(table.getAllKeys()), done(table.getAll())]);
    this.byKey = new Map(keys.map((k, i) => [k, values[i]]));
    this.onchange();
  }

  get count() {
    return this.byKey.size;
  }

  get all() {
    return [...this.byKey.values()]; // 資料庫讀出來就依車牌排好了
  }

  lookup(plate) {
    return this.byKey.get(plateKey(plate));
  }

  /** 名單裡只記了尾號（如 1234）的車；用完整車牌來找。 */
  lookupByNumber(plate) {
    const number = plate.split('-').find((part) => /^[0-9]{3,4}$/.test(part));
    return number && this.byKey.get(number);
  }

  search(query) {
    const q = query.trim().toLowerCase(), key = plateKey(query);
    return this.all.filter((v) => !q || (key && plateKey(v.plate).includes(key)) ||
      v.name.toLowerCase().includes(q) || v.note.toLowerCase().includes(q));
  }

  async save(v, replacing) {
    const key = plateKey(v.plate), old = replacing && plateKey(replacing.plate);
    if (key !== old && this.byKey.has(key)) throw new DuplicatePlate();
    await this.#write((table) => {
      if (old && old !== key) table.delete(old);
      table.put(v, key);
    });
    if (replacing && (replacing.alert !== v.alert || replacing.log !== v.log)) this.onrules();
  }

  delete(v) {
    return this.#write((table) => table.delete(plateKey(v.plate)));
  }

  /** 備份裡這裡還沒有的事件；同一時間同一車牌算同一筆。 */
  async newEvents(events) {
    const id = (e) => `${e.time} ${e.plate}`;
    const known = new Set((await this.events()).map(id));
    return events.filter(({ event }) => !known.has(id(event)) && known.add(id(event)));
  }

  /** 從備份還原：寫入 vehicles，並加入還沒有的事件；全部成功才算數。回傳新增幾筆事件。 */
  async restore(vehicles, events) {
    const fresh = await this.newEvents(events);
    const photos = await Promise.all(fresh.map(({ photo }) => photo?.arrayBuffer()));
    await this.#transaction(['vehicles', 'events', 'photos'], (cars, table, pictures) => {
      for (const v of vehicles) cars.put(v, plateKey(v.plate));
      fresh.forEach(({ event }, i) => {
        table.add({ ...event, hasPhoto: !!photos[i] }).onsuccess = (e) => {
          if (photos[i]) pictures.put(photos[i], e.target.result);
        };
      });
    });
    await this.reload();
    this.onrules();
    if (fresh.length) this.onevents();
    return fresh.length;
  }

  // ---- 事件記錄 ----

  /** 新的在前；照片用 photo() 一張一張讀。 */
  async events() {
    const table = this.#db.transaction('events').objectStore('events');
    const [ids, all] = await Promise.all([done(table.getAllKeys()), done(table.getAll())]);
    return all.map((e, i) => ({ ...e, id: ids[i] })).sort((a, b) => b.time - a.time || b.id - a.id);
  }

  async photo(id) {
    const data = await done(this.#db.transaction('photos').objectStore('photos').get(id));
    return data ? new Blob([data], { type: 'image/png' }) : null;
  }

  async addEvent(event, photo) {
    const data = await photo?.arrayBuffer();
    let id;
    await this.#transaction(['events', 'photos'], (table, pictures) => {
      table.add({ ...event, hasPhoto: !!data }).onsuccess = (e) => {
        id = e.target.result;
        if (data) pictures.put(data, id);
      };
    });
    this.onevents();
    return id;
  }

  async setPlace(id, place) {
    await this.#transaction(['events'], (table) => {
      table.get(id).onsuccess = (e) => {
        if (e.target.result) table.put({ ...e.target.result, place }, id); // 可能已經被刪了
      };
    });
    this.onevents();
  }

  async deleteEvent(id) {
    await this.#transaction(['events', 'photos'], (table, pictures) => {
      table.delete(id);
      pictures.delete(id);
    });
    this.onevents();
  }

  async clearEvents() {
    await this.#transaction(['events', 'photos'], (table, pictures) => {
      table.clear();
      pictures.clear();
    });
    this.onevents();
  }

  // ---- 自己的音效檔 ----

  /** 存下音效檔，回傳它的名稱（own:…）。 */
  async addSound(title, data) {
    const name = `own:${crypto.randomUUID()}`;
    await this.#transaction(['sounds'], (table) => table.put({ title, data }, name));
    return name;
  }

  async ownSound(name) {
    const sound = await done(this.#db.transaction('sounds').objectStore('sounds').get(name));
    if (!sound) throw new Error(name);
    return sound;
  }

  /** 刪掉沒有任何車在用、也不是預設（keep）的音效檔。 */
  async cleanSounds(keep) {
    const used = new Set([keep, ...this.all.map((v) => v.sound)]);
    const names = await done(this.#db.transaction('sounds').objectStore('sounds').getAllKeys());
    const unused = names.filter((n) => !used.has(n));
    if (unused.length) await this.#transaction(['sounds'], (table) => unused.forEach((n) => table.delete(n)));
  }

  async #write(action) {
    await this.#transaction(['vehicles'], action);
    await this.reload();
  }

  /** 真的寫進去（transaction 完成）才算成功。 */
  #transaction(names, action) {
    const tx = this.#db.transaction(names, 'readwrite');
    return new Promise((ok, fail) => {
      tx.oncomplete = () => ok();
      tx.onabort = tx.onerror = () => fail(tx.error);
      action(...names.map((n) => tx.objectStore(n)));
    });
  }
}
