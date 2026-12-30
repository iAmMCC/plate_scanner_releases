// 備份檔：與 App 的 backup.dart 同一種格式，兩邊可以互相還原。
import { plateKey } from './plates.js';

export class BadBackup extends Error {}
export class NeedsPassword extends Error {}

const ROUNDS = 210000;
const MAX_ROUNDS = 2000000; // 檔案可能被動過手腳，次數太大會算到天荒地老

export const BUILT_IN_SOUNDS = ['ding_dong', 'sparkle', 'marimba', 'bubble', 'toot_toot',
  'radar', 'coin', 'whistle', 'shutter', 'fanfare'].map((s) => `app:${s}`);

const utf8 = new TextEncoder();

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function keyOf(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** 把名單與事件記錄（[{event, photo}]，photo 是 Blob）變成備份檔的文字。 */
export async function encodeBackup(vehicles, events = [], password = '', created = Date.now()) {
  const head = { app: 'platewho', format: 1 };
  const content = {
    created,
    vehicles: vehicles.map(({ plate, name, note, alert, log, sound }) =>
      ({ plate, name, note, alert, log,
        // 自己的音效檔只有這個瀏覽器讀得到，不放進備份。
        ...(BUILT_IN_SOUNDS.includes(sound) && { sound }) })),
    sightings: await Promise.all(events.map(async ({ event: e, photo }) => ({
      time: e.time, plate: e.plate, name: e.name, note: e.note, onlyDigits: e.onlyDigits,
      ...(e.place && { place: [e.place.latitude, e.place.longitude, e.place.accuracy] }),
      ...(photo && { photo: toBase64(new Uint8Array(await photo.arrayBuffer())) }),
    }))),
  };
  if (!password) return JSON.stringify({ ...head, ...content });
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(password, salt, ROUNDS),
    utf8.encode(JSON.stringify(content)));
  return JSON.stringify({
    ...head,
    locked: { rounds: ROUNDS, salt: toBase64(salt), nonce: toBase64(iv), data: toBase64(new Uint8Array(data)) },
  });
}

/** 讀備份檔；有密碼但沒給或不對時丟出 NeedsPassword，內容不對時丟出 BadBackup。 */
export async function decodeBackup(text, password = '') {
  let json = parse(text);
  if (json?.app !== 'platewho' || json.format !== 1) throw new BadBackup();
  if (json.locked) {
    if (!password) throw new NeedsPassword();
    const { rounds, salt, nonce, data } = json.locked;
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > MAX_ROUNDS) throw new BadBackup();
    let bytes, key;
    try {
      bytes = fromBase64(data);
      key = await keyOf(password, fromBase64(salt), rounds);
    } catch {
      throw new BadBackup();
    }
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(nonce) }, key, bytes);
    } catch {
      throw new NeedsPassword();
    }
    json = parse(new TextDecoder().decode(plain));
  }
  const is = (v, type) => typeof v === type;
  if (!is(json.created, 'number') || !Array.isArray(json.vehicles) || !Array.isArray(json.sightings)) throw new BadBackup();
  const vehicles = json.vehicles.map((v) => {
    if (!is(v?.plate, 'string') || !is(v.name, 'string') || !is(v.note, 'string') ||
        !is(v.alert, 'boolean') || !is(v.log, 'boolean')) throw new BadBackup();
    const { plate, name, note, alert, log } = v;
    return { plate, name, note, alert, log, sound: BUILT_IN_SOUNDS.includes(v.sound) ? v.sound : null };
  });
  const events = json.sightings.map((e) => {
    if (!is(e?.time, 'number') || !is(e.plate, 'string') || !is(e.name, 'string') ||
        !is(e.note, 'string') || !is(e.onlyDigits, 'boolean')) throw new BadBackup();
    const [latitude, longitude, accuracy] = Array.isArray(e.place) ? e.place : [];
    const { time, plate, name, note, onlyDigits } = e;
    let photo = null;
    try {
      if (e.photo) photo = new Blob([fromBase64(e.photo)], { type: 'image/png' });
    } catch {
      throw new BadBackup();
    }
    return { photo, event: { time, plate, name, note, onlyDigits,
      place: is(accuracy, 'number') ? { latitude, longitude, accuracy } : null } };
  });
  return { created: json.created, vehicles: vehicles.filter((v) => plateKey(v.plate)), events };
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new BadBackup();
  }
}
