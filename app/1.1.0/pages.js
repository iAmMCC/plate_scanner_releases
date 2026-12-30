// 名單、編輯、備份與還原。
import { BadBackup, decodeBackup, encodeBackup, NeedsPassword } from './backup.js';
import { dialog, field, h, icon, iconButton, passwordField, toast, toggle } from './dom.js';
import { drawLog } from './log.js';
import { cleanPlateInput, parsePlate, plateKey } from './plates.js';
import { soundRow } from './sounds.js';
import { compare, DuplicatePlate, labelOf } from './store.js';

const BACKED_UP = 'platewho-backed-up'; // 上次備份時的內容摘要

const digest = (store) => JSON.stringify(store.all);

export class Pages {
  #open = []; // 目前疊著的頁面
  installPrompt = null;

  /** app 提供 store、settings、alerts、places、s（目前語言的文字）與 onclose（全部關閉時）。 */
  constructor(app) {
    this.app = app;
    addEventListener('popstate', () => {
      // 手機的返回鍵只關最上面一頁。
      const depth = history.state?.depth ?? 0;
      while (this.#open.length > depth) this.#open.pop().element.remove();
      this.#open.at(-1)?.draw();
      if (!this.#open.length) app.onclose();
    });
  }

  get any() {
    return this.#open.length > 0;
  }

  redraw() {
    for (const p of this.#open) p.draw();
  }

  /** 位置可能稍後才補上。 */
  redrawLog() {
    for (const p of this.#open) if (p.isLog) p.draw();
  }

  #push(draw, isLog = false) {
    const element = h('section', { className: 'page' });
    const page = { element, draw: () => draw(element), isLog };
    this.#open.push(page);
    document.body.append(element);
    history.pushState({ depth: this.#open.length }, '');
    page.draw();
  }

  #back = () => history.back();

  #bar = (title, ...actions) =>
    h('header', {}, iconButton('arrow_back', this.app.s.back, this.#back), h('h1', {}, title), ...actions);

  list() {
    const { store } = this.app;
    const search = h('input', { type: 'search', autocomplete: 'off' });
    const count = h('h1'), rows = h('div', { className: 'rows' });
    const fill = () => {
      const { s } = this.app;
      const found = store.search(search.value);
      count.textContent = s.plateListTitle(store.count);
      const unsafe = store.count > 0 && localStorage.getItem(BACKED_UP) !== digest(store);
      rows.replaceChildren(
        ...(unsafe ? [h('button', { type: 'button', className: 'notice', onclick: () => this.backup() }, s.backUpSoon, h('b', {}, s.backup))] : []),
        ...found.map((v) => h('button', { type: 'button', className: 'row', onclick: () => this.form(v) },
          h('span', {}, h('b', {}, v.name ? `${v.plate}　${v.name}` : v.plate), v.note && h('small', {}, v.note)),
          icon(v.alert ? 'chevron_right' : 'notifications_off'))),
        ...(found.length ? [] : [h('p', { className: 'empty' }, store.count ? s.noMatches : s.emptyList)]));
    };
    search.oninput = fill;
    this.#push((page) => {
      const { s } = this.app;
      search.placeholder = s.searchHint;
      search.setAttribute('aria-label', s.searchHint);
      const header = this.#bar('', iconButton('more_vert', s.more, () => this.#menu()));
      header.querySelector('h1').replaceWith(count);
      page.replaceChildren(header,
        h('label', { className: 'search' }, icon('search'), search), rows,
        h('button', { type: 'button', className: 'main add', onclick: () => this.form() }, icon('add'), s.add));
      fill();
    });
  }

  async #menu() {
    const { s } = this.app;
    const items = [['cloud_upload', s.backup, () => this.backup()],
      ['settings_backup_restore', s.restore, () => this.restore()]];
    if (this.installPrompt) items.push(['install_mobile', s.install, () => this.installPrompt.prompt()]);
    let chosen;
    const list = h('div', { className: 'menu' }, items.map(([name, text, run]) =>
      h('button', { type: 'button', onclick: (e) => {
        chosen = run;
        e.currentTarget.closest('dialog').close();
      } }, icon(name), text)));
    await dialog(s.more, list, [[s.cancel, null]]);
    chosen?.();
  }

  /** 事件記錄。 */
  log() {
    this.#push((page) => drawLog(this.app, this.#bar, page), true);
  }

  /** 遇到名單上的車時要做什麼。 */
  alerts() {
    const { settings, alerts, places } = this.app;
    const change = async (option, on) => {
      const { s } = this.app;
      if (on && option === 'notify' && !(await alerts.requestNotifications())) {
        toast(s.notificationsDenied);
        return this.redraw();
      }
      settings.set(option, on);
      this.redraw();
      // 打開時先試一次，知道是什麼感覺。
      if (on && option === 'sound') alerts.play(settings.sound).catch(() => {});
      if (on && option === 'vibrate') alerts.vibrate();
      // 沒有位置也能記錄，所以只提醒，不擋下來。
      if (on && option === 'log' && !(await places.request())) toast(s.locationDenied);
    };
    this.#push((page) => {
      const { s } = this.app;
      const row = (option, name, title, note) =>
        toggle(title, note, settings.options.has(option), (on) => change(option, on), name);
      page.replaceChildren(this.#bar(s.alertsTitle), h('div', { className: 'rows' },
        h('p', { className: 'info' }, s.alertsNote),
        row('sound', 'volume_up', s.alertSound),
        settings.options.has('sound') &&
          soundRow(this.app, s.defaultSound, () => settings.sound, (sound) => settings.setSound(sound)),
        alerts.canVibrate && row('vibrate', 'vibration', s.alertVibrate),
        alerts.canNotify ? row('notify', 'notifications', s.alertNotify)
          : this.app.ios && h('p', { className: 'info' }, icon('notifications'), `${s.alertNotify}${s.colon}${s.installToNotify}`),
        row('log', 'history', s.eventLog, s.eventLogNote)));
    });
  }

  /** 新增或編輯；plate 是預填的車牌，編輯只有尾號的資料時用來補成完整車牌。 */
  form(existing, plate) {
    const { store } = this.app;
    const input = (props) => h('input', { autocomplete: 'off', ...props });
    const plateInput = input({ value: plate ?? existing?.plate ?? '', maxLength: 12, placeholder: 'ABC-1234',
      autocapitalize: 'characters', spellcheck: false });
    const name = input({ value: existing?.name ?? '' });
    const note = h('textarea', { rows: 3, value: existing?.note ?? '' });
    const error = h('p', { className: 'error', role: 'alert', hidden: true });
    let saved = existing; // 資料庫裡目前的內容
    const draft = { alert: true, log: true, sound: null, ...existing };
    let busy = false;
    const run = async (action) => {
      if (busy) return;
      busy = true;
      try {
        await action();
        this.#back();
      } catch (e) {
        const { s } = this.app;
        error.textContent = e instanceof DuplicatePlate ? s.duplicatePlate : s.saveFailed(e?.message ?? e);
        error.hidden = false;
      } finally {
        busy = false;
      }
    };
    const save = (e) => {
      e.preventDefault();
      const text = cleanPlateInput(plateInput.value), key = plateKey(text);
      if (!key) {
        error.textContent = this.app.s.enterPlateNumber;
        error.hidden = false;
        return plateInput.focus();
      }
      run(async () => {
        await store.save({
          ...draft,
          // 沒打連字號時補上，例如 ABC1234 → ABC-1234；其他輸入照原樣保存。
          plate: key === text ? parsePlate(text) ?? text : text,
          name: name.value.trim(),
          note: note.value.trim(),
        }, saved);
        navigator.storage?.persist?.().catch(() => {}); // 請瀏覽器不要自動清掉
      });
    };
    const remove = async () => {
      const { s } = this.app;
      if (await dialog(s.deleteQuestion(existing.plate), s.cannotUndo, [[s.cancel, null], [s.delete, true, true]])) {
        run(() => store.delete(saved));
      }
    };
    // 選音效時會直接試聽，像是已經設好了，所以名單中的車馬上存起來；其他欄位仍等按下「儲存」。
    const setSound = async (sound) => {
      draft.sound = sound;
      if (!saved) return;
      const next = { ...saved, sound };
      try {
        await store.save(next, saved);
        saved = next;
      } catch (e) {
        toast(this.app.s.saveFailed(e?.message ?? e));
      }
    };
    const switches = h('div', { className: 'switches' });
    const drawSwitches = () => {
      const { s, settings } = this.app, on = settings.options;
      const how = [['sound', s.alertSound], ['vibrate', s.alertVibrate], ['notify', s.alertNotify]]
        .filter(([o]) => on.has(o)).map(([, text]) => text);
      const set = (k) => (value) => { draft[k] = value; drawSwitches(); };
      switches.replaceChildren(...[
        toggle(s.alertThisCar, how.join('・') || s.alertsAllOff, draft.alert, set('alert')),
        draft.alert && on.has('sound') &&
          soundRow(this.app, s.carSound, () => draft.sound, setSound, () => settings.sound),
        toggle(s.logThisCar, on.has('log') ? s.logContents : s.logOff, draft.log, set('log')),
      ].filter(Boolean));
    };
    this.#push((page) => {
      const { s } = this.app;
      drawSwitches();
      page.replaceChildren(
        this.#bar(existing ? s.editPlate : s.newPlate, existing && iconButton('delete', s.delete, remove)),
        h('form', { className: 'edit', onsubmit: save },
          field(s.plateNumber, plateInput), field(s.nickname, name), field(s.note, note), switches, error,
          h('button', { type: 'submit', className: 'main' }, s.save)));
    });
    // 車牌已經帶入時，直接開始填暱稱。
    if (existing ? !existing.name : plate) name.focus();
  }

  /** 掃描時點了泡泡。 */
  async tapped(plate) {
    const { store, s } = this.app;
    const exact = store.lookup(plate), possible = store.lookupByNumber(plate);
    if (exact) return this.form(exact);
    if (!possible) return this.form(undefined, plate);
    const same = await dialog(s.isThisCarOf(plate, labelOf(possible)), s.onlyDigitsKnown(possible.plate),
      [[s.noAddNew, false], [s.yesComplete, true, true]]);
    if (same !== undefined) this.form(same ? possible : undefined, plate);
  }

  async backup() {
    const { store, s } = this.app;
    const fileOf = (text) => new File([text], `${s.backupFileName(Date.now())}.txt`, { type: 'text/plain' });
    const sharing = !!navigator.canShare?.({ files: [fileOf('{}')] });
    const password = passwordField(s.backupPassword, s.backupPasswordNote, s.showPassword, { autocomplete: 'new-password' });
    const events = await store.events();
    const withLog = h('input', { type: 'checkbox' });
    const error = h('p', { className: 'error', role: 'alert' });
    const start = async () => {
      error.textContent = '';
      try {
        const contents = digest(store);
        const chosen = [];
        for (const e of withLog.checked ? events : []) chosen.push({ event: e, photo: e.hasPhoto ? await store.photo(e.id) : null });
        const file = fileOf(await encodeBackup(store.all, chosen, password.input.value));
        let how = 'share';
        try {
          if (!sharing) throw new DOMException('', 'NotAllowedError');
          await navigator.share({ files: [file] });
        } catch (e) {
          if (e.name === 'AbortError') return undefined; // 使用者取消
          how = 'download'; // 不能分享就下載
          const url = URL.createObjectURL(file);
          h('a', { href: url, download: file.name }).click();
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        }
        localStorage.setItem(BACKED_UP, contents);
        return how;
      } catch (e) {
        error.textContent = s.failed(e?.message ?? e);
      }
    };
    const how = await dialog(s.backup,
      [h('p', {}, sharing ? s.backupNoteShare : s.backupNoteDownload),
        events.length > 0 && h('label', { className: 'check' }, withLog, h('span', {}, s.backupLog(events.length), h('small', {}, s.backupLogNote))),
        password.element, error],
      [[s.cancel, null], ...(store.count || events.length ? [[s.backup, start, true]] : [])]);
    if (how === 'download') toast(s.backupDownloaded);
    if (how) this.redraw();
  }

  async restore() {
    const file = await new Promise((resolve) => {
      const input = h('input', { type: 'file', onchange: () => resolve(input.files[0]) });
      input.addEventListener('cancel', () => resolve());
      input.click();
    });
    if (file) await this.restoreFile(file);
  }

  async restoreFile(file) {
    const { store, s } = this.app;
    try {
      if (file.size > 100 * 1024 * 1024) throw new BadBackup();
      const text = await file.text();
      const backup = await decodeBackup(text).catch((e) => {
        if (e instanceof NeedsPassword) return this.#unlock(text);
        throw e;
      });
      if (!backup) return;
      const { added, changed } = compare(store.byKey, backup.vehicles);
      const more = added.length || changed.length || (await store.newEvents(backup.events)).length;
      const replace = h('input', { type: 'checkbox' });
      const lines = [s.backupSummary(backup.created, backup.vehicles.length, backup.events.length),
        added.length ? s.carsToAdd(added.length) : s.nothingToRestore].map((t) => h('p', {}, t));
      if (changed.length) {
        lines.push(h('label', { className: 'check' }, replace,
          h('span', {}, s.useBackupFor(changed.length), h('small', {}, s.useBackupNote))));
      }
      const go = await dialog(s.restore, lines,
        more ? [[s.cancel, null], [s.restore, true, true]] : [[s.cancel, null]]);
      if (!go) return;
      const cars = [...added, ...(replace.checked ? changed : [])];
      const events = await store.restore(cars, backup.events);
      navigator.storage?.persist?.().catch(() => {});
      this.redraw();
      toast(s.restored(cars.length, events));
    } catch (e) {
      toast(e instanceof BadBackup ? s.badBackup : s.failed(e?.message ?? e));
    }
  }

  async #unlock(text) {
    const { s } = this.app;
    const password = passwordField(s.backupPassword.replace(/\s*[（(].*/, ''), null, s.showPassword, { autofocus: true });
    const error = h('p', { className: 'error', role: 'alert' });
    const backup = await dialog(s.enterBackupPassword, [password.element, error], [[s.cancel, null], [s.unlock, async () => {
      error.textContent = '';
      try {
        return await decodeBackup(text, password.input.value);
      } catch (e) {
        error.textContent = e instanceof NeedsPassword ? s.wrongPassword : s.badBackup;
      }
    }, true]]);
    return backup;
  }
}
