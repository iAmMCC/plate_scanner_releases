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
    if (!mine) numbers.has(key) || added.set(key, v);
    else if (FIELDS.some((f) => (mine[f] ?? null) !== (v[f] ?? null))) changed.set(key, v);
  }
  return { added: [...added.values()], changed: [...changed.values()] };
}

export class VehicleStore {
  #db;
  byKey = new Map();
  onchange = () => {};

  static async open(name = 'platewho') {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('vehicles');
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
  }

  delete(v) {
    return this.#write((table) => table.delete(plateKey(v.plate)));
  }

  putAll(vehicles) {
    return this.#write((table) => {
      for (const v of vehicles) table.put(v, plateKey(v.plate));
    });
  }

  /** 真的寫進去（transaction 完成）才算成功。 */
  async #write(action) {
    const tx = this.#db.transaction('vehicles', 'readwrite');
    await new Promise((ok, fail) => {
      tx.oncomplete = ok;
      tx.onabort = tx.onerror = () => fail(tx.error);
      action(tx.objectStore('vehicles'));
    });
    await this.reload();
  }
}
