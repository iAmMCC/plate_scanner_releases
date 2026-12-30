// 台灣車牌格式判斷；規則與 App 的 plate_parser.dart 相同。
const TO_DIGIT = { O: '0', D: '0', Q: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', T: '7', B: '8' };
const TO_LETTER = { 2: 'Z', 5: 'S', 6: 'G', 8: 'B' };
const DIGIT = /^[0-9]+$/, LETTER = /^[A-Z]+$/;

/** 把 OCR 或手動輸入的文字變成標準寫法（如 ABC-1234）；不像車牌則回傳 null。 */
export function parsePlate(raw) {
  // 車牌都是大寫；容許把一個字誤判成小寫。
  if ((raw.match(/[a-z]/g) ?? []).length > 1) return null;
  const groups = raw.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  if (groups.length === 2) return parseGroups(...groups);
  if (groups.length !== 1) return null;
  const g = groups[0];
  if (g.length === 7) return parseGroups(g.slice(0, 3), g.slice(3));
  if (g.length !== 6) return null;
  // 六碼有多種切法，只接受不需修正就吻合的，避免切錯位置。
  for (const cut of [3, 2, 4]) {
    const plain = `${g.slice(0, cut)}-${g.slice(cut)}`;
    if (parseGroups(g.slice(0, cut), g.slice(cut)) === plain) return plain;
  }
  return null;
}

function parseGroups(a, b) {
  const size = `${a.length},${b.length}`;
  if (size === '3,3' && DIGIT.test(a) && LETTER.test(b)) return `${a}-${b}`;
  let left = a, right = b;
  if (size === '3,3' || size === '3,4') {
    left = fix(a, LETTER, TO_LETTER);
    right = fix(b, DIGIT, TO_DIGIT);
  } else if ((size === '2,3' || size === '2,4') && /[A-Z]/.test(a)) {
    right = fix(b, DIGIT, TO_DIGIT);
  } else if ((size === '3,2' || size === '4,2') && /[A-Z]/.test(b)) {
    left = fix(a, DIGIT, TO_DIGIT);
  } else {
    return null;
  }
  return left && right ? `${left}-${right}` : null;
}

/** 修正易混淆的字；至少要有兩個字原本就正確，避免把一般單字變成車牌。 */
function fix(s, ok, map) {
  let correct = 0, out = '';
  for (const c of s) {
    if (ok.test(c)) correct++;
    else if (!map[c]) return null;
    out += ok.test(c) ? c : map[c];
  }
  return correct >= 2 ? out : null;
}

/** 全形英數與符號轉半形、轉大寫、去除前後空白。 */
export const cleanPlateInput = (s) =>
  s.replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ').trim().toUpperCase();

/** 比對用的鍵：只保留英數字。 */
export const plateKey = (plate) => cleanPlateInput(plate).replace(/[^A-Z0-9]/g, '');
