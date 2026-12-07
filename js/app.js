import * as P from './protocol.js';
import { MidiHub, sleep, portMatch } from './midi.js';
import * as PT from './patterns.js';

import { $, h, opt, clamp, download, pickFile, banner, tip, lab, hint } from './ui.js';
import { initMs1 } from './ms1.js';
import { buildOverview } from './overview.js';

const hub = new MidiHub();
const engine = new PT.Engine(() => hub.patOut);

// ---------------- 狀態 ----------------
const defaultCfg = () => ({
  mode: 7, trs: 'exp',
  buttons: Array.from({ length: 4 }, (_, i) => ({ enabled: i < 2, latch: false, kind: 'cc', cc: 80 + i, sys: 1 })),
});
let cfg = load('choc.cfg') || defaultCfg();
let patterns = load('choc.patterns') || [Object.assign(PT.newPattern('範例：Arp + 濾波器 sweep'), {
  length: 16, loop: 2, bpm: 110,
  events: [...PT.genArp({ ch: 1, notes: [60, 64, 67, 72], vel: 100, step: 1, count: 16, len: 0.8 }),
    ...PT.genRamp({ ch: 1, cc: 74, from: 20, to: 120, start: 0, steps: 16, every: 1 })],
})];
let curId = patterns[0]?.id;
function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
const save = () => { localStorage.setItem('choc.cfg', JSON.stringify(cfg)); localStorage.setItem('choc.patterns', JSON.stringify(patterns)); };

// ---------------- 日誌 ----------------
const logs = [];
function log(cls, text) {
  logs.push({ cls, text, t: new Date() });
  if (logs.length > 500) logs.shift();
  const box = $('#logbox');
  if (box) {
    box.append(h('div', { class: cls }, `${logs.at(-1).t.toLocaleTimeString()} ${text}`));
    if (box.children.length > 500) box.firstChild.remove();
    box.scrollTop = box.scrollHeight;
  }
}
const short = (b) => (b.length > 40 ? `${P.toHex(b.slice(0, 20))} … ${P.toHex(b.slice(-8))} (${b.length}B)` : P.toHex(b));
hub.addEventListener('tx', (e) => log('tx', `→ ${short(e.detail)}`));
hub.addEventListener('rx', (e) => {
  const b = e.detail;
  if (b[0] === 0xfe) return; // active sensing
  log('rx', `← ${short(b)}`);
});

// ---------------- 分頁 ----------------
function goTab(id) {
  document.querySelectorAll('#tabs button,.tab').forEach((x) => x.classList.remove('on'));
  document.querySelector(`#tabs button[data-tab=${id}]`)?.classList.add('on'); $('#tab-' + id).classList.add('on');
  if (id === 'patterns') drawTimeline();
  window.scrollTo(0, 0);
}
for (const b of document.querySelectorAll('#tabs button')) b.onclick = () => goTab(b.dataset.tab);
async function enableMidi() {
  try { await hub.init(); autoPick(); buildDevice(); buildPatterns(); refreshAll(); }
  catch (e) { log('err', 'MIDI 權限失敗：' + e.message); alert('無法取得 MIDI 權限：' + e.message); }
}
let ms1;
const refreshAll = () => { buildOverview({ hub, goTab, enableMidi }); ms1?.render(); };
const setStatus = () => {
  const on = !!(hub.devOut && hub.devIn);
  const s = $('#status'); s.className = 'pill ' + (on ? 'on' : 'off');
  s.textContent = on ? `已選擇：${hub.devOut.name}` : '未連線';
};

// =====================================================================
// 裝置分頁
// =====================================================================
function buildDevice() {
  const root = $('#tab-device'); root.innerHTML = '';
  root.append(banner('device', 'Chocolate Plus — 按鈕與模式', '把踏板的工作模式、每個按鈕送出的訊息設定好，再一次寫入裝置。設定存在這個網頁，按「寫入」才會送到踏板。', ['步驟 1：用 USB 線連接並啟用 Web MIDI（或到「總覽」）。', '步驟 2：選好模式；若選 Custom mode，再設定各按鈕。', '步驟 3：按「寫入全部設定」，看到「裝置全數回覆 OK」就完成。']));
  const portSel = (id, ports, cur) => h('select', { id }, opt('', '（無）'), ports.map((p) => opt(p.id, p.name, p.id === cur)));

  // --- 連線 ---
  const conn = h('div', { class: 'card' }, h('h2', {}, '1. 連線'));
  if (!hub.supported) conn.append(h('p', { class: 'warn' }, '此瀏覽器不支援 Web MIDI，請使用桌面版 Chrome / Edge，並以 https 或 localhost 開啟。'));
  else if (!hub.access) {
    conn.append(h('p', { class: 'note' }, '需要允許 SysEx 權限。請用 USB 線連接 Chocolate Plus（藍牙 MIDI 目前無法寫入設定）。'),
      h('button', { class: 'b p', onclick: enableMidi }, '啟用 Web MIDI'));
  } else {
    conn.append(
      h('div', { class: 'row' },
        h('label', {}, '輸入埠', portSel('devIn', hub.inputs, hub.devIn?.id)),
        h('label', {}, '輸出埠', portSel('devOut', hub.outputs, hub.devOut?.id)),
        h('button', { class: 'b', onclick: () => { autoPick(); buildDevice(); } }, '自動偵測')),
      h('div', { class: 'row' },
        h('button', { class: 'b p', onclick: handshake }, '連線握手（探測 + 讀取）'),
        h('button', { class: 'b', onclick: async () => { if (!need()) return; hub.send(P.DISCOVERY); await sleep(300); } }, '只送探測 (Discovery)')),
      h('p', { class: 'note' }, '官方 App 在寫入前會先送一串握手請求；部分韌體只在握手後才接受設定。握手回應內容可在「SysEx 主控台」查看。'));
    $('#devIn', conn); // noop
    conn.querySelector('#devIn').onchange = conn.querySelector('#devOut').onchange = () => {
      hub.selectDevice(conn.querySelector('#devIn').value, conn.querySelector('#devOut').value); setStatus();
    };
  }
  root.append(conn);

  // --- 模式 ---
  const modeSel = h('select', { onchange: (e) => { cfg.mode = +e.target.value; save(); buildDevice(); } },
    P.MODES.map((m) => opt(m.v, m.name + (m.todo ? '（協議未解）' : ''), m.v === cfg.mode)));
  const trsSel = h('select', { onchange: (e) => { cfg.trs = e.target.value; save(); } },
    opt('exp', 'Expression Pedal', cfg.trs === 'exp'), opt('midi', 'MIDI（TRS MIDI Out）', cfg.trs === 'midi'));
  root.append(h('div', { class: 'card' }, h('h2', {}, '2. 工作模式'),
    h('div', { class: 'row' }, lab('控制器模式', '決定每個按鈕「踩下去」會送出什麼。Custom mode 可自訂 CC；Program Change 系列送音色切換；Keyboard 系列模擬電腦鍵盤。', modeSel), lab('TRS 孔功能', '側邊 3.5mm 孔：接表情踏板（Expression Pedal）或當作 MIDI 輸出線使用。', trsSel)),
    cfg.mode === 9 || cfg.mode === 10 ? h('p', { class: 'warn' }, '此模式的詳細設定封包尚未被逆向，目前僅能切換模式本身。') : null,
    cfg.mode !== 7 ? h('p', { class: 'note' }, '按鈕 CC / 系統訊息 / Latching 只在「Custom mode」下有效，其他模式不會寫入。') : null,
    h('div', { class: 'row' },
      h('button', { class: 'b', onclick: () => sendOne(P.setMode(cfg.mode), '模式') }, '只寫入模式'),
      h('button', { class: 'b', onclick: () => sendOne(P.setTRS(cfg.trs === 'midi'), 'TRS') }, '只寫入 TRS'))));

  // --- 按鈕 ---
  const bcard = h('div', { class: 'card' }, h('h2', {}, '3. 按鈕（Custom mode）'));
  const g = h('div', { class: 'grid' });
  cfg.buttons.forEach((b, i) => {
    const n = 'ABCD'[i], ok = i < P.VERIFIED_BUTTONS;
    const kindSel = h('select', { onchange: (e) => { b.kind = e.target.value; save(); buildDevice(); } },
      opt('cc', 'Control Change', b.kind === 'cc'), opt('sys', '系統訊息', b.kind === 'sys'));
    const detail = b.kind === 'cc'
      ? h('label', {}, 'CC 編號 (0–127)', h('input', { type: 'number', min: 0, max: 127, value: b.cc, onchange: (e) => { b.cc = clamp(+e.target.value, 0, 127); e.target.value = b.cc; save(); } }))
      : h('label', {}, '訊息', h('select', { onchange: (e) => { b.sys = +e.target.value; save(); } }, P.SYS_MSGS.map((s) => opt(s.v, s.name, s.v === b.sys))));
    g.append(h('div', { class: 'btnbox' + (b.enabled ? '' : ' dis') },
      h('div', { class: 'row' }, h('b', {}, `按鈕 ${n}`), h('span', { class: 'tag' + (ok ? ' ok' : '') }, ok ? '已驗證' : '推測位址'),
        h('label', { class: 'inl' }, h('input', { type: 'checkbox', checked: b.enabled, onchange: (e) => { b.enabled = e.target.checked; save(); buildDevice(); } }), '寫入')),
      h('div', { class: 'row' }, h('label', {}, '類型', kindSel), detail),
      h('label', { class: 'inl' }, h('input', { type: 'checkbox', checked: b.latch, onchange: (e) => { b.latch = e.target.checked; save(); } }), 'Latching（Visual Behavior On）', tip('Momentary：按住才有效、放開就停。Latching：按一下鎖住開、再按一下關（像開關）。')),
      h('div', { class: 'row' }, h('button', { class: 'b sm', disabled: !b.enabled, onclick: () => sendButton(i) }, '只寫入此按鈕'))));
  });
  bcard.append(g, h('p', { class: 'note' }, '按鈕 C、D 與 Expression Pedal 的封包在原始紀錄中尚未收錄，這裡依位址規律（A=02/03、B=04/05…）推測，請自行在裝置上驗證。Aftertouch/Start/Stop 等系統訊息的 checksum 為由紀錄推得。'));
  root.append(bcard);

  // --- 套用 ---
  const prog = h('div', { class: 'prog' }, h('i'));
  root.append(h('div', { class: 'card' }, h('h2', {}, '4. 套用到裝置'),
    h('div', { class: 'row' },
      h('button', { class: 'b p', onclick: () => applyAll(prog) }, '寫入全部設定'),
      h('button', { class: 'b', onclick: () => download('chocolate-config.json', JSON.stringify(cfg, null, 2)) }, '匯出設定 JSON'),
      h('button', { class: 'b', onclick: () => pickFile('.json', (t) => { try { cfg = Object.assign(defaultCfg(), JSON.parse(t)); save(); buildDevice(); } catch (e) { alert('檔案無效'); } }) }, '匯入設定 JSON'),
      h('button', { class: 'b', onclick: () => { cfg = defaultCfg(); save(); buildDevice(); } }, '重設')),
    prog,
    h('details', {}, h('summary', {}, '預覽將送出的封包'),
      h('pre', {}, P.configToMessages(cfg).map((m) => `${m.label.padEnd(24)} ${P.toHex(m.data)}`).join('\n')))));
}
function need() { if (!hub.devOut) { alert('請先啟用 Web MIDI 並選擇裝置的輸出埠'); return false; } return true; }
function autoPick() {
  const i = hub.inputs.find(portMatch) || null, o = hub.outputs.find(portMatch) || null;
  hub.selectDevice(i?.id, o?.id); setStatus();
  log('inf', o ? `自動偵測到：${o.name}` : '未偵測到 Chocolate，請手動選擇連接埠');
}
async function handshake() {
  if (!need()) return;
  log('inf', '開始握手…');
  hub.send(P.DISCOVERY); await sleep(250);
  for (const m of P.HANDSHAKE) { hub.send(m); await sleep(80); }
  log('inf', '握手送出完成（回應見上方紀錄）');
}
async function sendOne(data, label) {
  if (!need()) return;
  const ok = await hub.sendAndWait(data);
  log(ok ? 'inf' : 'err', `${label}：${ok ? '裝置回覆 OK' : '未收到 OK（可能需要先握手，或此韌體不回覆）'}`);
}
const sendButton = (i) => {
  const b = cfg.buttons[i];
  if (cfg.mode !== 7) log('inf', '提醒：目前所選模式不是 Custom mode，設定可能不生效');
  sendOne(P.setLatch(i, b.latch), `按鈕 ${'ABCD'[i]} latch`)
    .then(() => sendOne(b.kind === 'cc' ? P.setCC(i, b.cc) : P.setSys(i, b.sys), `按鈕 ${'ABCD'[i]} 訊息`));
};
async function applyAll(prog) {
  if (!need()) return;
  const msgs = P.configToMessages(cfg); let fail = 0;
  for (let i = 0; i < msgs.length; i++) {
    const ok = await hub.sendAndWait(msgs[i].data);
    if (!ok) { fail++; log('err', `${msgs[i].label}：未收到 OK`); }
    prog.firstChild.style.width = ((i + 1) / msgs.length * 100) + '%';
    await sleep(30);
  }
  log(fail ? 'err' : 'inf', fail ? `寫入完成，但有 ${fail} 筆未收到 OK` : `已寫入 ${msgs.length} 筆設定，裝置全數回覆 OK`);
}

// =====================================================================
// Pattern 分頁
// =====================================================================
const cur = () => patterns.find((p) => p.id === curId);
let tlGeom = null;

function buildPatterns() {
  const root = $('#tab-patterns'); root.innerHTML = '';
  root.append(banner('patterns', 'Pattern — 踩一下，送出一整串', '把踏板按鈕變成「觸發器」：踩下去，網頁就依你編排的時間表送出音符、CC、SysEx。適合琶音、濾波器掃頻、換音色組合。', ['步驟 1：新增 Pattern，按「學習」再踩踏板按鈕，指定觸發來源。', '步驟 2：在時間軸點一下加音符，或用「進階產生器」一鍵生成。', '步驟 3：選好 Pattern 輸出埠，按「試播」；滿意後踩踏板即可。']));
  const p = cur();
  root.append(h('div', { class: 'card' },
    h('p', { class: 'note' }, '「Pattern」是由網頁在電腦端執行的進階序列：踩下 Chocolate 按鈕 → 網頁收到按鈕送出的 MIDI → 依 Pattern 在指定輸出埠送出一連串音符／CC／SysEx。裝置本身的 Advanced custom mode 封包尚未被逆向，因此不寫入裝置。'),
    h('div', { class: 'row' },
      h('label', {}, '觸發來源（輸入埠）', h('select', { onchange: (e) => bindTriggerIn(e.target.value) },
        opt('', '（使用「裝置設定」選擇的輸入埠）'), hub.inputs.map((x) => opt(x.id, x.name, x.id === trigInId)))),
      h('label', {}, 'Pattern 輸出埠', h('select', { onchange: (e) => hub.selectPatternOut(e.target.value) },
        opt('', '（無）'), hub.outputs.map((x) => opt(x.id, x.name, x.id === hub.patOut?.id)))),
      h('button', { class: 'b', onclick: () => engine.stopAll() }, '■ 全部停止'))));

  const list = h('div', { class: 'plist' });
  const refreshList = () => { list.innerHTML = ''; patterns.forEach((x) => list.append(h('button', { class: (x.id === curId ? 'on ' : '') + (engine.isRunning(x.id) ? 'run' : ''), onclick: () => { curId = x.id; buildPatterns(); } }, x.name))); };
  refreshList(); engine.onchange = refreshList;
  list.append(h('button', { class: 'b', onclick: () => { const n = PT.newPattern(); patterns.push(n); curId = n.id; save(); buildPatterns(); } }, '＋ 新增'),
    h('button', { class: 'b', onclick: () => pickFile('.json', (t) => { try { const a = [].concat(JSON.parse(t)); a.forEach((x) => { x.id = PT.uid(); patterns.push(x); }); curId = a[0].id; save(); buildPatterns(); } catch { alert('檔案無效'); } }) }, '匯入 JSON'),
    h('button', { class: 'b', onclick: () => download('chocolate-patterns.json', JSON.stringify(patterns, null, 2)) }, '匯出全部'));
  const ed = h('div', {});
  root.append(h('div', { class: 'split' }, list, ed));
  if (!p) { ed.append(h('p', { class: 'note' }, '尚無 Pattern，請新增。')); return; }

  const upd = (fn) => (e) => { fn(e.target); save(); drawTimeline(); refreshList(); };
  const num = (obj, key, min, max, step = 1, w) => h('input', { type: 'number', min, max, step, value: obj[key], style: w ? `width:${w}px` : null, onchange: upd((t) => { obj[key] = clamp(+t.value, min, max); t.value = obj[key]; }) });
  const trig = p.trigger;
  ed.append(h('div', { class: 'card' }, h('h2', {}, 'Pattern 設定'),
    h('div', { class: 'row' },
      h('label', {}, '名稱', h('input', { value: p.name, onchange: upd((t) => { p.name = t.value; }) })),
      h('label', {}, 'BPM', num(p, 'bpm', 20, 300)),
      h('label', {}, '長度（16 分音符）', num(p, 'length', 1, 256)),
      h('label', {}, '循環次數（0=無限）', num(p, 'loop', 0, 999)),
      lab('再次觸發', '播放中又踩一次時：重新開始／再踩就停止（適合循環）／忽略。', h('select', { onchange: upd((t) => { p.retrigger = t.value; }) },
        opt('restart', '重新開始', p.retrigger === 'restart'), opt('toggle', '切換（再踩停止）', p.retrigger === 'toggle'), opt('ignore', '播放中忽略', p.retrigger === 'ignore'))),
    h('div', { class: 'row' },
      lab('觸發訊息', '什麼訊息到達時要啟動這個 Pattern。踏板按鈕通常送 CC，可用右邊「學習」自動填入。', h('select', { onchange: upd((t) => { trig.type = t.value; }) }, Object.entries(PT.TRIGGER_TYPES).map(([k, v]) => opt(k, v, k === trig.type))))),
      h('label', {}, '頻道 (0=任意)', num(trig, 'ch', 0, 16)),
      h('label', {}, '編號 (CC/Note/PC)', num(trig, 'num', 0, 127)),
      h('button', { class: 'b', onclick: () => { learning = p.id; log('inf', '請踩下 Chocolate 按鈕以學習觸發訊息…'); $('#learn').textContent = '等待按鈕訊息…'; }, id: 'learn' }, '學習（踩按鈕）')),
    h('div', { class: 'row' },
      h('button', { class: 'b p', onclick: () => { if (!hub.patOut) { alert('請先選擇 Pattern 輸出埠'); return; } engine.start(p); refreshList(); } }, '▶ 試播'),
      h('button', { class: 'b', onclick: () => engine.stop(p.id) }, '■ 停止'),
      h('button', { class: 'b', onclick: () => download(p.name + '.mid', PT.toMidiFile(p), 'audio/midi') }, '匯出 .mid'),
      h('button', { class: 'b', onclick: () => download(p.name + '.json', JSON.stringify(p, null, 2)) }, '匯出 JSON'),
      h('button', { class: 'b', onclick: () => { const c = JSON.parse(JSON.stringify(p)); c.id = PT.uid(); c.name += ' 複製'; patterns.push(c); curId = c.id; save(); buildPatterns(); } }, '複製'),
      h('button', { class: 'b', onclick: () => { if (confirm('刪除此 Pattern？')) { engine.stop(p.id); patterns = patterns.filter((x) => x !== p); curId = patterns[0]?.id; save(); buildPatterns(); } } }, '刪除'))));

  ed.append(h('div', { class: 'card' }, h('h2', {}, '時間軸'), h('canvas', { id: 'tl', width: 1000, height: 170 }),
    h('p', { class: 'note' }, '點空白處新增音符（Y 軸=音高）；點選事件刪除；播放中會顯示游標。')));

  // 產生器
  const gv = { ch: 1, cc: 74, from: 0, to: 127, start: 0, steps: 16, every: 1, note: 36, vel: 100, pulses: 5, esteps: 16, rotate: 0, len: 0.5, notes: '60 64 67 72', step: 1, count: 16 };
  const gi = (k, w = 64, step = 1) => h('input', { type: 'number', step, style: `width:${w}px`, value: gv[k], onchange: (e) => { gv[k] = +e.target.value; } });
  const addEv = (evs, replace) => { if (replace) p.events = p.events.filter((e) => e.type !== evs[0]?.type); p.events.push(...evs); p.length = Math.max(p.length, Math.ceil(Math.max(...evs.map((e) => e.t + (e.len || 1))))); save(); buildPatterns(); };
  ed.append(h('div', { class: 'card' }, h('h2', {}, '進階產生器'),
    h('div', { class: 'row' }, h('b', {}, 'CC 漸變'), '頻道', gi('ch', 50), 'CC', gi('cc', 56), '從', gi('from', 56), '到', gi('to', 56), '起點', gi('start', 56), '點數', gi('steps', 56), '間隔', gi('every', 56, 0.25),
      h('button', { class: 'b sm', onclick: () => addEv(PT.genRamp(gv)) }, '加入')),
    h('div', { class: 'row' }, h('b', {}, '歐幾里得節奏'), '頻道', gi('ch', 50), '音符', gi('note', 56), '力度', gi('vel', 56), '脈衝', gi('pulses', 50), '步數', gi('esteps', 50), '旋轉', gi('rotate', 50), '音長', gi('len', 56, 0.25),
      h('button', { class: 'b sm', onclick: () => addEv(PT.genEuclid({ ...gv, steps: gv.esteps })) }, '加入')),
    h('div', { class: 'row' }, h('b', {}, '琶音'), '頻道', gi('ch', 50), '音符', h('input', { value: gv.notes, style: 'width:130px', onchange: (e) => { gv.notes = e.target.value; } }), '力度', gi('vel', 56), '步距', gi('step', 56, 0.25), '個數', gi('count', 56), '音長', gi('len', 56, 0.25),
      h('button', { class: 'b sm', onclick: () => addEv(PT.genArp({ ...gv, notes: gv.notes.split(/[\s,]+/).map(Number).filter((n) => n >= 0 && n < 128) })) }, '加入'))));

  // 事件表
  const tb = h('tbody');
  p.events.forEach((e, i) => {
    const f = (k, min, max, step = 1) => h('td', {}, h('input', { type: 'number', min, max, step, value: e[k], onchange: upd((t) => { e[k] = clamp(+t.value, min, max); t.value = e[k]; }) }));
    const isNote = e.type === 'note', isSx = e.type === 'sysex';
    tb.append(h('tr', {},
      f('t', 0, 9999, 0.25),
      h('td', {}, h('select', { onchange: (ev) => { e.type = ev.target.value; save(); buildPatterns(); } }, Object.entries(PT.EVENT_TYPES).map(([k, v]) => opt(k, v, k === e.type)))),
      isSx ? h('td', { colspan: 4 }, h('input', { value: e.hex, onchange: upd((t) => { e.hex = t.value; }) })) : [
        f('ch', 1, 16),
        f('a', 0, e.type === 'pb' ? 16383 : e.type === 'rt' ? 3 : 127),
        ['pc', 'at', 'pb', 'rt'].includes(e.type) ? h('td') : f('b', 0, 127),
        isNote ? f('len', 0.05, 256, 0.25) : h('td')],
      h('td', {}, h('button', { class: 'b sm', onclick: () => { p.events.splice(i, 1); save(); buildPatterns(); } }, '✕'))));
  });
  ed.append(h('div', { class: 'card' }, h('h2', {}, `事件（${p.events.length}）`),
    h('div', { class: 'tblwrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['時間', '類型', '頻道', '數值1 (音高/CC/PC)', '數值2 (力度/值)', '音長', ''].map((x) => h('th', {}, x)))), tb)),
    h('div', { class: 'row' },
      h('button', { class: 'b', onclick: () => { const last = p.events.at(-1); p.events.push({ ...PT.newEvent('note', last ? last.t + 1 : 0) }); save(); buildPatterns(); } }, '＋ 新增事件'),
      h('button', { class: 'b', onclick: () => { p.events = []; save(); buildPatterns(); } }, '清空'),
      h('button', { class: 'b', onclick: () => { p.events.sort((a, b) => a.t - b.t); save(); buildPatterns(); } }, '依時間排序'))));
  drawTimeline();
}

let trigInId = '', learning = null;
function bindTriggerIn(id) {
  trigInId = id;
  hub.access.inputs.forEach((i) => { if (i !== hub.devIn) i.onmidimessage = null; });
  if (id) hub.access.inputs.get(id).onmidimessage = (e) => handleTrigger(Array.from(e.data));
}
hub.addEventListener('rx', (e) => handleTrigger(e.detail));
function handleTrigger(d) {
  if (d[0] === 0xf0 || d[0] === 0xfe || d[0] === 0xf8) return;
  if (learning) {
    const p = patterns.find((x) => x.id === learning); learning = null;
    const s = d[0], k = s & 0xf0;
    const t = s >= 0xf8 ? { 0xfa: 'start', 0xfb: 'cont', 0xfc: 'stop', 0xff: 'reset' }[s]
      : { 0xb0: 'cc', 0x90: 'note', 0xc0: 'pc', 0xd0: 'at' }[k];
    if (p && t) { p.trigger = { type: t, ch: (s & 15) + 1, num: d[1] ?? 0 }; save(); buildPatterns(); log('inf', `已學習觸發：${PT.TRIGGER_TYPES[t]} ch${p.trigger.ch} #${p.trigger.num}`); }
    return;
  }
  for (const p of patterns) if (PT.matchTrigger(p.trigger, d) && hub.patOut) engine.start(p);
}

function drawTimeline() {
  const c = $('#tl'), p = cur();
  if (!c || !p || !c.offsetParent) return;
  const ctx = c.getContext('2d'), W = c.width, H = c.height;
  const notes = p.events.filter((e) => e.type === 'note');
  let lo = Math.min(48, ...notes.map((e) => e.a)) - 1, hi = Math.max(72, ...notes.map((e) => e.a)) + 1;
  const px = (t) => 30 + (t / p.length) * (W - 40), py = (n) => H - 16 - ((n - lo) / (hi - lo)) * (H - 40);
  tlGeom = { p, lo, hi, W, H, px };
  ctx.clearRect(0, 0, W, H);
  ctx.font = '11px sans-serif'; ctx.fillStyle = '#a8927f';
  for (let t = 0; t <= p.length; t++) {
    ctx.strokeStyle = t % 4 === 0 ? '#46362b' : '#2a1f19'; ctx.beginPath(); ctx.moveTo(px(t), 6); ctx.lineTo(px(t), H - 16); ctx.stroke();
    if (t % 4 === 0 && t < p.length) ctx.fillText(t / 4 + 1, px(t) + 3, H - 3);
  }
  for (const e of p.events) {
    const x = px(e.t);
    if (e.type === 'note') { ctx.fillStyle = '#e0914a'; ctx.fillRect(x, py(e.a) - 4, Math.max(3, px(e.t + e.len) - x), 8); }
    else { ctx.fillStyle = e.type === 'cc' ? '#7fb7e6' : e.type === 'sysex' ? '#c78fe6' : '#6fbf73'; ctx.fillRect(x - 1, 8, 3, 18); ctx.fillStyle = ctx.fillStyle; }
  }
  const pos = engine.position(p.id);
  if (pos != null) { ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.moveTo(px(pos), 0); ctx.lineTo(px(pos), H); ctx.stroke(); }
}
document.addEventListener('click', (ev) => {
  if (ev.target.id !== 'tl' || !tlGeom) return;
  const c = ev.target, r = c.getBoundingClientRect(), { p, lo, hi, W, H, px } = tlGeom;
  const x = (ev.clientX - r.left) * W / r.width, y = (ev.clientY - r.top) * H / r.height;
  const t = Math.round(((x - 30) / (W - 40)) * p.length * 4) / 4;
  const note = Math.round(lo + ((H - 16 - y) / (H - 40)) * (hi - lo));
  const hit = p.events.findIndex((e) => Math.abs(px(e.t) - x) < 6 && (e.type !== 'note' || Math.abs(note - e.a) <= 1) && (e.type === 'note' || y < 30));
  if (hit >= 0) p.events.splice(hit, 1);
  else if (t >= 0 && t < p.length && y > 30) p.events.push({ ...PT.newEvent('note', t), a: clamp(note, 0, 127), len: 1 });
  save(); buildPatterns();
});
(function loop() { if ($('#tab-patterns').classList.contains('on') && engine.runs.size) drawTimeline(); requestAnimationFrame(loop); })();
engine.addEventListener('change', () => { buildPatternListOnly(); });
function buildPatternListOnly() { if (engine.onchange) engine.onchange(); }
engine.addEventListener('sent', (e) => log('tx', `♪ ${P.toHex(e.detail)}`));

// =====================================================================
// 主控台
// =====================================================================
function buildConsole() {
  const root = $('#tab-console'); root.innerHTML = '';
  const raw = h('textarea', { rows: 3, placeholder: '貼上十六進位，例如 F0 00 32 45 00 00 00 40 7F F7' });
  raw.value = P.toHex(P.DISCOVERY);
  const a = { addr: '0', val: '0', sys: false };
  const out = h('pre', {}, '');
  const refresh = () => { try { const v = P.buildWrite(parseInt(a.addr, 0), +a.val & 127, a.sys); out.textContent = P.toHex(v); return v; } catch { return null; } };
  root.append(
    h('div', { class: 'card' }, h('h2', {}, '原始 SysEx 傳送'), raw,
      h('div', { class: 'row' }, h('button', { class: 'b p', onclick: () => { if (need()) { try { hub.send(P.parseHex(raw.value)); } catch (e) { log('err', e.message); } } } }, '送出'),
        h('button', { class: 'b', onclick: () => raw.value = P.toHex(P.DISCOVERY) }, '填入 Discovery'))),
    h('div', { class: 'card' }, h('h2', {}, '位址寫入（逆向探索用）'),
      h('p', { class: 'note' }, '以已驗證的封包格式與 checksum 寫入任意位址／值，可用來探索 C、D 按鈕、Expression Pedal 等尚未解開的欄位。請小心使用。'),
      h('div', { class: 'row' },
        h('label', {}, '位址（可輸入 0x0C）', h('input', { value: a.addr, onchange: (e) => { a.addr = e.target.value; refresh(); } })),
        h('label', {}, '值 0–127', h('input', { value: a.val, onchange: (e) => { a.val = e.target.value; refresh(); } })),
        h('label', { class: 'inl' }, h('input', { type: 'checkbox', onchange: (e) => { a.sys = e.target.checked; refresh(); } }), '系統訊息 checksum'),
        h('button', { class: 'b', onclick: () => { const v = refresh(); if (v && need()) sendOne(v, '位址寫入'); } }, '送出')), out),
    h('div', { class: 'card' }, h('h2', {}, 'MIDI 紀錄'),
      h('div', { id: 'logbox', class: 'log' }),
      h('div', { class: 'row' }, h('button', { class: 'b', onclick: () => { logs.length = 0; $('#logbox').innerHTML = ''; } }, '清除'),
        h('button', { class: 'b', onclick: () => download('midi-log.txt', logs.map((l) => `${l.t.toISOString()} ${l.text}`).join('\n'), 'text/plain') }, '匯出紀錄'))));
  refresh();
  logs.forEach((l) => $('#logbox').append(h('div', { class: l.cls }, `${l.t.toLocaleTimeString()} ${l.text}`)));
}

// =====================================================================
// 協議說明
// =====================================================================
function buildAbout() {
  $('#tab-about').append(h('div', { class: 'card', html: `
<h2>協議說明</h2>
<p>本工具依據社群逆向工程的紀錄（<a style="color:var(--acc)" href="https://github.com/cbix/mvave-chocolate-sysex" target="_blank" rel="noopener">cbix/mvave-chocolate-sysex</a>）製作，非 M-Vave 官方產品。</p>
<h3>寫入封包（已驗證 47/47 筆）</h3>
<pre>F0 00 32 | 09 49 | 00 00 00 02 | a0 a1 00 00 | 10 00 00 00 | value | lo hi | F7
addr = a0 | a1&lt;&lt;7
checksum16 = 500 − 2·(a0 + value) − a1       → lo = c &amp; 7F, hi = c &gt;&gt; 7
系統訊息（Aftertouch/Start/Stop/Continue/Active Sensing/Reset）再減 255</pre>
<h3>位址表</h3>
<pre>0x00  模式（0 PC-A, 1 PC-B, 11 PC-C, 2 Touch, 3 KB-A, 4 KB-B, 5 MultiMedia, 6 Manufacturer, 7 Custom, 8 Video, 9 Advanced custom, 10 Custom keyboard）
0x02  按鈕 A：CC 編號 (0–127)，或系統訊息 0–5      0x03  按鈕 A：0 Momentary / 1 Latching
0x04  按鈕 B：同上                                 0x05  按鈕 B：Latching
0x06~0x09 按鈕 C/D（推測）                          0x0C  TRS：0 Expression / 1 MIDI</pre>
<h3>已知限制</h3>
<ul>
<li>藍牙 MIDI 無法寫入設定，請用 USB；部分韌體需先「連線握手」。</li>
<li>Advanced custom / Custom keyboard 模式、按鈕 C/D、Expression Pedal 的設定封包尚未被逆向；握手時裝置回傳的完整設定傾印也尚未解析（可在主控台看到原始資料）。</li>
<li>Pattern 在瀏覽器端執行，需要頁面保持開啟，且 Chocolate 需處於會送出 MIDI 的模式（如 Custom mode）。</li>
</ul>` }));
}

buildDevice(); buildPatterns(); buildConsole(); buildAbout();
ms1 = initMs1({ hub, log, goTab });
buildOverview({ hub, goTab, enableMidi });
hub.addEventListener('ports', () => { buildDevice(); buildPatterns(); refreshAll(); });
hub.addEventListener('device', setStatus);
