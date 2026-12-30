// 事件記錄：什麼時候、在哪裡遇到名單上的車。
import { dialog, h, icon, iconButton } from './dom.js';

function openMap({ latitude, longitude }) {
  const point = `${latitude},${longitude}`, agent = navigator.userAgent;
  // 手機用地圖 App 開；電腦沒有就開網頁地圖。
  if (/Android/.test(agent)) location.href = `geo:${point}?q=${point}`;
  else if (/iPhone|iPad/.test(agent)) location.href = `https://maps.apple.com/?q=${point}`;
  else window.open(`https://www.google.com/maps?q=${point}`, '_blank', 'noopener');
}

/** 捲到看得見時才讀照片。 */
const lazy = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    lazy.unobserve(e.target);
    e.target.load();
  }
});

function photo(store, e) {
  const image = h('img', { alt: e.plate });
  image.load = async () => {
    const blob = await store.photo(e.id).catch(() => null);
    if (!blob) return;
    image.onload = () => URL.revokeObjectURL(image.src);
    image.src = URL.createObjectURL(blob);
  };
  lazy.observe(image);
  return image;
}

export async function drawLog(app, bar, page) {
  const { s, store, settings } = app;
  const events = await store.events();
  const clear = async () => {
    if (await dialog(s.clearLogQuestion, s.cannotUndo, [[s.cancel, null], [s.delete, true, true]])) await store.clearEvents();
  };
  const show = async (e) => {
    const lines = [s.moment(e.time), `${s.plateNumber}${s.colon}${e.plate}`, e.name && `${s.nickname}${s.colon}${e.name}`,
      e.note && `${s.note}${s.colon}${e.note}`, !e.place && s.noLocation].filter(Boolean).join('\n');
    const answer = await dialog(s.eventTitle(e), [e.hasPhoto && h('p', { className: 'photo' }, photo(store, e)), h('p', {}, lines)],
      [[s.delete, 'delete'], ...(e.place ? [[s.openMap, 'map']] : []), [s.close, null, true]]);
    if (answer === 'delete') await store.deleteEvent(e.id);
    if (answer === 'map') openMap(e.place);
  };
  const scrolled = page.querySelector('.rows')?.scrollTop ?? 0;
  const rows = h('div', { className: 'rows' },
    events.length ? events.map((e) => h('div', { className: 'event' },
      h('button', { type: 'button', className: 'row', onclick: () => show(e) },
        h('i', {}, e.hasPhoto && photo(store, e)),
        h('span', {}, s.eventTitle(e), h('small', {}, [`${s.moment(e.time)}　${e.plate}`, e.name && e.note, !e.place && s.noLocation].filter(Boolean).join('\n')))),
      e.place && iconButton('map', s.openMap, () => openMap(e.place)))) : h('p', { className: 'empty' }, s.emptyLog));
  page.replaceChildren(
    bar(s.eventLogTitle(events.length), h('button', { type: 'button', className: 'text', disabled: !events.length, onclick: clear }, s.clearLog)),
    ...(settings.options.has('log') ? [] : [h('p', { className: 'info' }, icon('info'), s.logOff)]), rows);
  rows.scrollTop = scrolled;
}
