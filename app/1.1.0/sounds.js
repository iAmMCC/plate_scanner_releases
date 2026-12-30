// 選擇提醒音效：內建的，或自己的檔案。
import { BUILT_IN_SOUNDS } from './backup.js';
import { dialog, h, icon, iconButton } from './dom.js';
import { isOwn } from './store.js';

const MAX_FILE = 20 * 1024 * 1024;

/** 音效的名稱；自己的檔案用檔名。 */
async function titleOf(app, sound) {
  if (!isOwn(sound)) return app.s.soundNames[sound.slice(4)];
  return (await app.store.ownSound(sound).catch(() => null))?.title ?? app.s.soundNames.marimba;
}

/** 一列：目前的音效、試聽，點了可以換。sound 是函式；fallback 為「使用預設音效」時的那一個。 */
export function soundRow(app, title, sound, onchange, fallback) {
  const name = h('small');
  const show = async () => {
    name.textContent = !sound() && fallback ? app.s.useDefaultSound : await titleOf(app, sound());
  };
  show();
  const play = () => app.alerts.play(sound() ?? fallback()).catch(() => {});
  return h('div', { className: 'sound' },
    h('button', { type: 'button', className: 'row', onclick: async () => {
      await choose(app, title, sound, onchange, fallback);
      show();
    } }, h('span', {}, title, name)),
    iconButton('play_arrow', app.s.playSound, play));
}

/** 點一下就選取並試聽，可以一個一個聽過再關掉。 */
async function choose(app, title, sound, onchange, fallback) {
  const { s, store, alerts } = app;
  const list = h('div', { className: 'menu', role: 'radiogroup' });
  const error = h('small', { className: 'error', role: 'alert' });
  const select = async (value) => {
    error.textContent = '';
    await onchange(value);
    await draw();
    alerts.play(value ?? fallback()).catch(() => {});
  };
  const pick = () => {
    const input = h('input', { type: 'file', accept: 'audio/*', onchange: async () => {
      const file = input.files[0];
      try {
        if (file.size > MAX_FILE) throw new Error('size');
        const data = await file.arrayBuffer();
        await alerts.decode(data.slice(0)); // 不能播的檔案現在就說
        await select(await store.addSound(file.name.replace(/\.[^.]*$/, ''), data));
      } catch {
        error.textContent = s.cannotUseSound;
      }
    } });
    input.click();
  };
  const row = (text, selected, onclick, note) =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(selected), onclick },
      icon(selected ? 'radio_button_checked' : 'radio_button_unchecked'), h('span', {}, text, note && h('small', {}, note)));
  const draw = async () => {
    const now = sound(), own = isOwn(now);
    const [ownTitle, defaultTitle] = [own && await titleOf(app, now), fallback && await titleOf(app, fallback())];
    list.replaceChildren(
      ...(fallback ? [row(s.useDefaultSound, !now, () => select(null), defaultTitle)] : []),
      ...BUILT_IN_SOUNDS.map((b) => row(s.soundNames[b.slice(4)], b === now, () => select(b))),
      row(s.soundFromFile, own, pick, ownTitle));
  };
  await draw();
  await dialog(title, [h('small', {}, s.soundNote), list, error], [[s.close, true, true]]);
}
