// 建立畫面元件的小工具。文字一律用 textContent，名單內容不會被當成 HTML。
export function h(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in e && k !== 'list') e[k] = v;
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...children.flat().filter((c) => c != null && c !== false));
  return e;
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

export const iconButton = (name, label, onclick, props = {}) =>
  h('button', { type: 'button', className: 'icon', 'aria-label': label, title: label, onclick, ...props }, icon(name));

let toastTimer;
export function toast(text) {
  const e = document.getElementById('toast');
  e.textContent = text;
  e.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { e.hidden = true; }, 4000);
}

/** 對話框。actions 是 [文字, 回傳值或動作, 是否為主要按鈕]；動作回傳 undefined 時不關閉。取消時為 undefined。 */
export function dialog(title, body, actions) {
  return new Promise((resolve) => {
    let result;
    const buttons = [];
    const act = async (value) => {
      if (typeof value === 'function') {
        for (const b of buttons) b.disabled = true;
        const answer = await value();
        for (const b of buttons) b.disabled = false;
        if (answer === undefined) return;
        value = answer;
      }
      result = value;
      box.close();
    };
    for (const [text, value, main] of actions) {
      buttons.push(h('button', { type: main ? 'submit' : 'button', className: main ? 'main' : 'text',
        onclick: main ? null : () => act(value) }, text));
    }
    const main = actions.find((a) => a[2]);
    const box = h('dialog', { 'aria-label': title },
      h('form', { onsubmit: (e) => { e.preventDefault(); if (main) act(main[1]); } },
        h('h2', {}, title), h('div', { className: 'body' }, body), h('div', { className: 'actions' }, buttons)));
    box.addEventListener('close', () => { box.remove(); resolve(result); });
    document.body.append(box);
    box.showModal();
  });
}

export function field(label, input, note) {
  return h('label', { className: 'field' }, h('span', {}, label), input, note && h('small', {}, note));
}

export function passwordField(label, note, showLabel, props = {}) {
  const input = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, ...props });
  const eye = iconButton('visibility', showLabel, () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.replaceChildren(icon(show ? 'visibility_off' : 'visibility'));
  });
  return { input, element: field(label, h('span', { className: 'password' }, input, eye), note) };
}
