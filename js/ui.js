// 共用 UI 小工具
export const $ = (s, r = document) => r.querySelector(s);
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}
export const opt = (v, t, sel) => h('option', { value: v, selected: sel }, t);
export const clamp = (n, a, b) => Math.min(b, Math.max(a, Number.isFinite(n) ? n : a));
export const download = (name, data, type = 'application/json') => {
  const a = h('a', { href: URL.createObjectURL(new Blob([data], { type })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
export const pickFile = (accept, cb) => {
  const i = h('input', { type: 'file', accept, onchange: async () => { if (i.files[0]) cb(await i.files[0].text()); } });
  i.click();
};

// ⓘ 浮動說明（滑過或點擊顯示）
export const tip = (text) => h('span', { class: 'tip', tabindex: 0, 'data-tip': text }, 'ⓘ');

// 帶說明的標籤：label 文字 + ⓘ
export const lab = (text, tipText, control) => h('label', {}, h('span', {}, text, tipText ? tip(tipText) : null), control);

// 每頁頂端的「這一頁能做什麼」橫幅，可收合並記住
export function banner(id, title, lead, steps = []) {
  const key = 'choc.banner.' + id;
  const el = h('details', { class: 'banner', open: localStorage.getItem(key) !== 'closed' },
    h('summary', {}, '💡 ' + title),
    h('p', {}, lead),
    steps.length ? h('ol', {}, steps.map((s) => h('li', {}, s))) : null);
  el.addEventListener('toggle', () => localStorage.setItem(key, el.open ? 'open' : 'closed'));
  return el;
}

// 空狀態 / 提示條
export const hint = (kind, ...kids) => h('div', { class: 'hint ' + kind }, ...kids);

const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (n) => NOTE[n % 12] + (Math.floor(n / 12) - 1);

// 把 MIDI 位元組轉成人看得懂的描述
export function describe(b) {
  const s = b[0];
  if (s === 0xf0) return `SysEx（${b.length} 位元組）`;
  if (s >= 0xf8) return { 0xf8: 'Clock', 0xfa: 'Start', 0xfb: 'Continue', 0xfc: 'Stop', 0xfe: 'Active Sensing', 0xff: 'Reset' }[s] || `即時 ${s.toString(16)}`;
  const ch = (s & 15) + 1;
  switch (s & 0xf0) {
    case 0x90: return b[2] ? `Note On  ch${ch} ${noteName(b[1])} 力度 ${b[2]}` : `Note Off ch${ch} ${noteName(b[1])}`;
    case 0x80: return `Note Off ch${ch} ${noteName(b[1])}`;
    case 0xa0: return `Poly Aftertouch ch${ch} ${noteName(b[1])} ${b[2]}`;
    case 0xb0: return `CC ${b[1]} = ${b[2]}  ch${ch}`;
    case 0xc0: return `Program Change ${b[1]}  ch${ch}`;
    case 0xd0: return `Channel Aftertouch ${b[1]}  ch${ch}`;
    case 0xe0: return `Pitch Bend ${(b[1] | (b[2] << 7)) - 8192}  ch${ch}`;
  }
  return '未知訊息';
}
