import { h, $, opt, clamp, tip, lab, banner, hint, describe, download } from './ui.js';
import { Router, newRoute, transform, MSG_TYPES } from './router.js';
import { sleep } from './midi.js';
import { toHex, parseHex } from './protocol.js';

const MS1_RE = /ms-?1|wireless|mini|xvive|m-?vave/i, CHOC_RE = /sinco|footctrl|chocolate/i;
export const isChoc = (p) => CHOC_RE.test(p.name || '');
export const isMs1 = (p) => MS1_RE.test(p.name || '') && !isChoc(p);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };

export function initMs1({ hub, log, goTab }) {
  const sel = load('choc.ms1', { out: '', in: '' });
  const rsel = load('choc.rsel', { src: '', dst: '' });
  const router = new Router(() => hub.access);
  router.routes = load('choc.routes', []);
  const saveSel = () => { localStorage.setItem('choc.ms1', JSON.stringify(sel)); localStorage.setItem('choc.rsel', JSON.stringify(rsel)); };
  const saveRoutes = () => { localStorage.setItem('choc.routes', JSON.stringify(router.routes)); router.sync(); };
  const ports = (k) => (hub.access ? (k === 'in' ? hub.inputs : hub.outputs) : []);
  const portSel = (kind, cur, onchange, empty = '（請選擇）') => h('select', { onchange: (e) => onchange(e.target.value) },
    opt('', empty), ports(kind).map((p) => opt(p.id, p.name + (isMs1(p) ? '  ★MS1' : isChoc(p) ? '  ★Chocolate' : ''), p.id === cur)));
  const needMidi = () => (hub.access ? null : hint('warn', '尚未啟用 Web MIDI。請先到「總覽」按「啟用 Web MIDI」。 ',
    h('button', { class: 'b sm', onclick: () => goTab('overview') }, '前往總覽')));

  // ---------- 即時監看（全域掛一次） ----------
  const monHooked = new Set();
  const mon = { paused: false, hideNoise: true, count: 0 };
  function hookMonitor() {
    if (!hub.access) return;
    for (const inp of hub.inputs) {
      if (monHooked.has(inp.id)) continue;
      monHooked.add(inp.id);
      inp.addEventListener('midimessage', (e) => {
        const d = Array.from(e.data);
        mon.count++;
        if (mon.paused || (mon.hideNoise && (d[0] === 0xf8 || d[0] === 0xfe))) return;
        const box = $('#monbox'); if (!box) return;
        box.append(h('div', {}, `${new Date().toLocaleTimeString()}  [${inp.name}]  ${describe(d)}`));
        while (box.children.length > 200) box.firstChild.remove();
        box.scrollTop = box.scrollHeight;
      });
      try { inp.open && inp.open(); } catch { /* 忽略 */ }
    }
  }

  // ---------- 基本操作 ----------
  async function identity(out, inp, box) {
    box.textContent = '查詢中…';
    const o = hub.access.outputs.get(out), i = hub.access.inputs.get(inp);
    if (!o) { box.textContent = '請先選擇輸出埠'; return; }
    let got = null;
    const fn = (e) => { const d = Array.from(e.data); if (d[0] === 0xf0 && d[1] === 0x7e && d[3] === 0x06 && d[4] === 0x02) got = d; };
    i?.addEventListener('midimessage', fn);
    o.send([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]);
    log('tx', '→ F0 7E 7F 06 01 F7 (Identity Request)');
    await sleep(900);
    i?.removeEventListener('midimessage', fn);
    if (!got) { box.replaceChildren(hint('info', '沒有收到回應。這很常見：許多 MIDI 配件不支援身分查詢，不代表壞掉。若要確認連線是否正常，請改用下方「無線品質測試」。')); return; }
    const m = got[5] === 0 ? got.slice(5, 8) : got.slice(5, 6), r = got.slice(5 + m.length);
    box.replaceChildren(h('pre', {}, `廠商 ID：${toHex(m)}\n家族：${toHex(r.slice(0, 2))}  型號：${toHex(r.slice(2, 4))}\n韌體版本：${toHex(r.slice(4, 8))}\n原始：${toHex(got)}`));
  }
  function panic(outId) {
    const o = hub.access?.outputs.get(outId);
    if (!o) { alert('請先選擇輸出埠'); return; }
    for (let c = 0; c < 16; c++) for (const cc of [123, 120, 64]) o.send([0xb0 | c, cc, 0]);
    log('tx', '→ Panic：全頻道 All Notes Off / All Sound Off / Sustain Off');
  }

  // ---------- 品質測試 ----------
  async function runTest(o, ui) {
    const out = hub.access.outputs.get(sel.out), inp = hub.access.inputs.get(sel.in);
    const tx = new Map(), rx = new Map(); let dup = 0, ooo = 0, maxSeq = -1;
    const fn = (e) => {
      const d = e.data; let seq;
      if (d[0] === 0xe0 && d.length === 3) seq = d[1] | (d[2] << 7);
      else if (d[0] === 0xf0 && d[1] === 0x7d && d[2] === 0x43) seq = d[3] | (d[4] << 7);
      else return;
      const t = e.timeStamp > 0 ? e.timeStamp : performance.now();
      if (rx.has(seq)) { dup++; return; }
      rx.set(seq, t); if (seq < maxSeq) ooo++; maxSeq = Math.max(maxSeq, seq);
    };
    inp.addEventListener('midimessage', fn); try { inp.open && inp.open(); } catch { /* */ }
    for (let i = 0; i < o.count; i++) {
      const long = o.kind === 'sysex' || (o.kind === 'mixed' && i % 2);
      const m = long ? [0xf0, 0x7d, 0x43, i & 127, (i >> 7) & 127, ...Array.from({ length: 58 }, (_, k) => (k + i) & 127), 0xf7]
        : [0xe0, i & 127, (i >> 7) & 127];
      tx.set(i, performance.now()); out.send(m);
      ui.progress.style.width = ((i + 1) / o.count * 100) + '%';
      await sleep(o.interval);
    }
    await sleep(1500);
    inp.removeEventListener('midimessage', fn);
    const lat = [], lost = [];
    for (let i = 0; i < o.count; i++) rx.has(i) ? lat.push(Math.max(0, rx.get(i) - tx.get(i))) : lost.push(i);
    const s = [...lat].sort((a, b) => a - b), avg = lat.reduce((a, b) => a + b, 0) / (lat.length || 1);
    const sd = Math.sqrt(lat.reduce((a, b) => a + (b - avg) ** 2, 0) / (lat.length || 1));
    return { count: o.count, got: lat.length, lost, dup, ooo, lat, min: s[0], med: s[s.length >> 1], p95: s[Math.floor(s.length * 0.95)], max: s.at(-1), avg, sd };
  }
  function showResult(r, box) {
    const f = (n) => (n == null ? '—' : n.toFixed(1) + ' ms');
    let verdict;
    if (!r.got) verdict = hint('bad', '完全沒有收到任何訊息。請確認：①輸出埠與輸入埠選對了；②兩個裝置都配對/連線成功；③若只有一個裝置，需用 MIDI 線把它的 OUT 接回 IN。');
    else {
      const parts = [];
      parts.push(r.lost.length ? `掉包 ${r.lost.length}/${r.count}（${(r.lost.length / r.count * 100).toFixed(1)}%）：可能是距離太遠、2.4GHz/藍牙干擾或供電不足。` : '沒有掉包。');
      parts.push(r.p95 < 10 ? '延遲極低，演奏時幾乎感覺不到。' : r.p95 < 30 ? '延遲在可演奏範圍內。' : '延遲偏高（>30ms），打擊類或快速演奏會明顯感覺落後。');
      if (r.sd > 8) parts.push('抖動偏大（時間忽快忽慢），節奏會感覺不穩。');
      if (r.ooo) parts.push(`有 ${r.ooo} 筆順序錯亂。`);
      verdict = hint(!r.lost.length && r.p95 < 30 ? 'good' : 'warn', parts.join(' '));
    }
    const cv = h('canvas', { width: 1000, height: 160 });
    box.replaceChildren(verdict, h('table', {}, h('tbody', {},
      [['送出 / 收到', `${r.count} / ${r.got}`], ['最小 / 中位 / 95% / 最大', `${f(r.min)} / ${f(r.med)} / ${f(r.p95)} / ${f(r.max)}`],
        ['平均 ± 抖動(σ)', `${f(r.avg)} ± ${r.sd.toFixed(1)} ms`], ['重複 / 亂序', `${r.dup} / ${r.ooo}`]].map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b))))), cv,
    h('div', { class: 'row' }, h('button', { class: 'b sm', onclick: () => download('latency.csv', 'seq,latency_ms\n' + r.lat.map((v, i) => `${i},${v.toFixed(3)}`).join('\n'), 'text/csv') }, '匯出 CSV')));
    const c = cv.getContext('2d'), W = 1000, H = 160, mx = Math.max(5, r.max || 5) * 1.1;
    c.fillStyle = '#a8927f'; c.font = '11px sans-serif'; c.fillText(`${mx.toFixed(0)} ms`, 4, 12); c.fillText('0', 4, H - 4);
    for (const i of r.lost) { c.fillStyle = '#e5645a'; c.fillRect(30 + i / r.count * (W - 40), 0, 2, H); }
    c.fillStyle = '#e0914a';
    let k = 0; for (let i = 0; i < r.count; i++) { if (r.lost.includes(i)) continue; c.fillRect(30 + i / r.count * (W - 40), H - 6 - (r.lat[k++] / mx) * (H - 20), 3, 3); }
  }

  // ===================== 頁面 1：連線與診斷 =====================
  function renderDiag() {
    const root = $('#tab-ms1diag'); if (!root) return; root.replaceChildren();
    root.append(banner('ms1diag', 'M-VAVE 無線 MIDI 轉接器（MS1）— 連線與診斷',
      '這款屬於隨插即用的無線 MIDI 傳輸系統：插上就能用，沒有公開的設定協議，因此本頁不會「改寫」它內部的設定，而是幫你確認它是否健康、並找出無線問題。',
      ['步驟 1：把 MS1（發射端/接收端）接上電腦或樂器，並到「總覽」啟用 Web MIDI。', '步驟 2：在下方選擇它的輸出埠／輸入埠（★MS1 標記表示自動認出）。',
        '步驟 3：用「即時監看」確認有收到訊息；卡音就按 Panic；想知道穩不穩就跑「無線品質測試」。']));
    const nm = needMidi(); if (nm) { root.append(nm); return; }
    hookMonitor();

    const out = h('div', {}); const idBox = h('div', {});
    root.append(h('div', { class: 'card' }, h('h2', {}, '① 選擇連接埠 ', tip('輸出埠＝電腦送出 MIDI 的出口（接 MS1 發射端）；輸入埠＝電腦接收 MIDI 的入口（接 MS1 接收端）。')),
      h('div', { class: 'row' },
        lab('輸出埠（送往 MS1）', '若只有一個 MS1 裝置，就選它；測試會從這裡送出訊息。', portSel('out', sel.out, (v) => { sel.out = v; saveSel(); renderDiag(); })),
        lab('輸入埠（從 MS1 收到）', '測試時會在這裡接收並計算延遲。', portSel('in', sel.in, (v) => { sel.in = v; saveSel(); renderDiag(); })),
        h('button', { class: 'b', onclick: () => { const o = hub.outputs.find(isMs1), i = hub.inputs.find(isMs1); sel.out = o?.id || ''; sel.in = i?.id || ''; saveSel(); renderDiag(); log('inf', o || i ? '已自動選擇 MS1 連接埠' : '沒有偵測到名稱像 MS1 的連接埠，請手動選擇'); } }, '自動偵測')),
      h('p', { class: 'note' }, `目前偵測到：輸出 ${hub.outputs.length} 個、輸入 ${hub.inputs.length} 個。藍牙版請先在系統（macOS 藍牙 MIDI 設定／Windows 藍牙）完成配對，瀏覽器才看得到。`)));

    root.append(h('div', { class: 'card' }, h('h2', {}, '② 基本操作'),
      h('div', { class: 'row' },
        h('button', { class: 'b', onclick: () => identity(sel.out, sel.in, idBox) }, '詢問裝置身分 ', tip('送出標準的 MIDI Identity Request。有支援的裝置會回報廠商與韌體版本，沒回應不代表壞掉。')),
        h('button', { class: 'b p', onclick: () => panic(sel.out) }, '🛑 Panic 解除卡音 ', tip('一直響不停的「卡音」：對 16 個頻道送出 All Notes Off、All Sound Off、Sustain Off。'))),
      idBox));

    const monBox = h('div', { id: 'monbox', class: 'log', style: 'height:180px' });
    root.append(h('div', { class: 'card' }, h('h2', {}, '③ 即時監看 ', tip('顯示所有輸入埠收到的 MIDI，並翻譯成白話。彈一下鍵盤/踩一下踏板，確認訊號有到。')),
      monBox, h('div', { class: 'row' },
        h('label', { class: 'inl' }, h('input', { type: 'checkbox', checked: mon.hideNoise, onchange: (e) => { mon.hideNoise = e.target.checked; } }), '隱藏 Clock / Active Sensing（很吵）'),
        h('button', { class: 'b sm', onclick: (e) => { mon.paused = !mon.paused; e.target.textContent = mon.paused ? '繼續' : '暫停'; } }, mon.paused ? '繼續' : '暫停'),
        h('button', { class: 'b sm', onclick: () => monBox.replaceChildren() }, '清除'))));

    const ui = { progress: h('i') }; const resBox = h('div', {});
    const p = { kind: 'single', count: 100, interval: 20 };
    const same = sel.out && sel.in && hub.access.outputs.get(sel.out)?.name === hub.access.inputs.get(sel.in)?.name;
    const run = h('button', { class: 'b p', onclick: async (e) => {
      if (!sel.out || !sel.in) { alert('請先在 ① 選擇輸出埠與輸入埠'); return; }
      e.target.disabled = true; resBox.replaceChildren(h('p', { class: 'note' }, '測試中，請勿移動裝置…'));
      try { showResult(await runTest(p, ui), resBox); } catch (err) { resBox.replaceChildren(hint('bad', '測試失敗：' + err.message)); }
      e.target.disabled = false;
    } }, '▶ 開始測試');
    root.append(h('div', { class: 'card' }, h('h2', {}, '④ 無線品質測試（延遲 / 抖動 / 掉包）'),
      hint('info', same ? '偵測到輸入與輸出是同一個裝置：將量測「送出→回接→收到」的來回延遲（需用 MIDI 線或裝置回送）。'
        : '最準確的接法：發射端與接收端兩個都插在同一台電腦上，這樣測得的是「單向」無線延遲。只有單一裝置時，需把它的 OUT 用 MIDI 線接回 IN。'),
      h('div', { class: 'row' },
        lab('訊息類型', '單一短訊息：Pitch Bend（3 位元組）；長 SysEx：64 位元組，測試封包是否被切片；混合：兩種交替。', h('select', { onchange: (e) => { p.kind = e.target.value; } },
          opt('single', '短訊息（Pitch Bend）', true), opt('sysex', '長 SysEx（64 位元組）'), opt('mixed', '混合'))),
        lab('數量', '建議 100–500。', h('input', { type: 'number', min: 10, max: 2000, value: p.count, onchange: (e) => { p.count = clamp(+e.target.value, 10, 2000); e.target.value = p.count; } })),
        lab('間隔 ms', '兩筆之間的間隔，瀏覽器最短約 4ms。調小＝壓力測試。', h('input', { type: 'number', min: 1, max: 500, value: p.interval, onchange: (e) => { p.interval = clamp(+e.target.value, 1, 500); e.target.value = p.interval; } })),
        run),
      h('div', { class: 'prog' }, ui.progress), resBox));
  }

  // ===================== 頁面 2：路由與轉換 =====================
  const SAMPLES = [[0x90, 60, 100], [0xb0, 80, 64], [0xf8]];
  function renderRoute() {
    const root = $('#tab-ms1route'); if (!root) return; root.replaceChildren();
    root.append(banner('ms1route', 'MIDI 路由與轉換 — 讓簡單的無線轉接器變聰明',
      'MS1 本身只負責「原樣」傳送。這裡在網頁中加一層處理：把某個輸入的訊息過濾、移調、改頻道、改 CC 編號、節流後，再轉送到指定輸出（例如 MS1 發射端）。可串接 Chocolate Plus 的按鈕、鍵盤或任何 MIDI 裝置。',
      ['步驟 1：選「來源」（送訊號進來的裝置）和「目的」（要接收處理後訊號的裝置）。', '步驟 2：按一個「快速範本」，或新增空白路由自己調。', '步驟 3：看每條路由下方的「預覽」確認轉換結果；頁面保持開啟，路由就會即時運作。']));
    const nm = needMidi(); if (nm) { root.append(nm); return; }
    router.sync();

    const nOn = router.routes.filter((r) => r.enabled).length;
    root.append(h('div', { class: 'card' }, h('h2', {}, '① 來源與目的'),
      h('div', { class: 'row' },
        lab('來源（輸入埠）', '例如 Chocolate Plus 或 MS1 接收端。', portSel('in', rsel.src, (v) => { rsel.src = v; saveSel(); })),
        lab('目的（輸出埠）', '例如 MS1 發射端，或你的音源/軟體。', portSel('out', rsel.dst, (v) => { rsel.dst = v; saveSel(); }))),
      h('h3', {}, '快速範本（套用上方選的來源／目的）'),
      h('div', { class: 'row' }, PRESETS.map((ps) => h('button', { class: 'b', title: ps.desc, onclick: () => {
        if (!rsel.src || !rsel.dst) { alert('請先選擇來源與目的'); return; }
        router.routes.push(...ps.make(rsel.src, rsel.dst)); saveRoutes(); renderRoute();
      } }, ps.name))),
      h('p', { class: 'note' }, PRESETS.map((ps) => `${ps.name}：${ps.desc}`).join('　｜　')),
      h('div', { class: 'row' },
        h('button', { class: 'b', onclick: () => { router.routes.push(newRoute({ src: rsel.src, dst: rsel.dst })); saveRoutes(); renderRoute(); } }, '＋ 空白路由'),
        h('button', { class: 'b', onclick: () => { router.routes.forEach((r) => { r.enabled = false; }); saveRoutes(); renderRoute(); } }, '全部停用'),
        h('button', { class: 'b', onclick: () => download('routes.json', JSON.stringify(router.routes, null, 2)) }, '匯出'),
        h('button', { class: 'b', onclick: () => { const i = h('input', { type: 'file', accept: '.json', onchange: async () => { try { router.routes.push(...JSON.parse(await i.files[0].text()).map((r) => newRoute(r))); saveRoutes(); renderRoute(); } catch { alert('檔案無效'); } } }); i.click(); } }, '匯入')),
      h('p', { class: nOn ? 'note' : 'note warn' }, nOn ? `✅ 路由器運作中：${nOn} 條路由啟用（請保持此頁面開啟）` : '目前沒有啟用的路由。')));

    if (!router.routes.length) root.append(hint('info', '還沒有任何路由。選好來源/目的後，按一個快速範本開始；「無線友善」最適合第一次嘗試。'));
    router.routes.forEach((r) => root.append(routeCard(r)));
  }

  const PRESETS = [
    { name: '無線友善（瘦身）', desc: '濾掉 Clock 與 Active Sensing，CC 每 10ms 最多送一次，減輕無線頻寬', make: (s, d) => [newRoute({ name: '無線友善', src: s, dst: d, ccThrottle: 10, types: { ...newRoute().types, clock: false, sense: false } })] },
    { name: '鍵盤分割', desc: 'C4 以下走頻道 1、C4 以上走頻道 2', make: (s, d) => [newRoute({ name: '左手（<C4）', src: s, dst: d, noteHi: 59, chOut: 1 }), newRoute({ name: '右手（≥C4）', src: s, dst: d, noteLo: 60, chOut: 2 })] },
    { name: '八度疊層', desc: '原音 + 高八度（力度 70%）同時發聲', make: (s, d) => [newRoute({ name: '原音', src: s, dst: d }), newRoute({ name: '高八度', src: s, dst: d, transpose: 12, velScale: 70 })] },
    { name: '全部轉頻道 1', desc: '不論輸入是哪個頻道，一律送到頻道 1', make: (s, d) => [newRoute({ name: '轉頻道 1', src: s, dst: d, chOut: 1 })] },
  ];

  function routeCard(r) {
    const upd = (fn) => (e) => { fn(e.target); saveRoutes(); renderRoute(); };
    const num = (k, min, max, w = 64) => h('input', { type: 'number', min, max, value: r[k], style: `width:${w}px`, onchange: upd((t) => { r[k] = clamp(Math.round(+t.value), min, max); }) });
    const st = router.stat(r.id);
    const sn = (n) => h('select', { onchange: upd((t) => { r[n.k] = t.value; }) }, opt('', '（請選擇）'),
      ports(n.kind).map((p) => opt(p.id, p.name, p.id === r[n.k])));
    const sIn = ports('in').find((p) => p.id === r.src), sOut = ports('out').find((p) => p.id === r.dst);
    const loop = sIn && sOut && sIn.name === sOut.name;
    const prev = h('table', {}, h('tbody', {}, SAMPLES.map((m) => {
      const o = transform(r, m);
      return h('tr', {}, h('td', {}, describe(m)), h('td', {}, '→'), h('td', {}, o.length ? o.map(describe).join(' / ') : h('span', { class: 'mut' }, '（丟棄）')));
    })));
    const statLine = h('span', { class: 'note', 'data-stat': r.id }, `收到 ${st.in} · 送出 ${st.out} · 丟棄/延後 ${st.drop}`);
    return h('div', { class: 'card route' + (r.enabled ? '' : ' dis') },
      h('div', { class: 'row' },
        h('input', { value: r.name, style: 'font-weight:600;width:180px', onchange: upd((t) => { r.name = t.value; }) }),
        h('label', { class: 'inl' }, h('input', { type: 'checkbox', checked: r.enabled, onchange: upd((t) => { r.enabled = t.checked; }) }), '啟用'),
        statLine,
        h('button', { class: 'b sm', onclick: () => { router.routes = router.routes.filter((x) => x !== r); saveRoutes(); renderRoute(); } }, '刪除')),
      h('div', { class: 'row' }, lab('來源', '', sn({ k: 'src', kind: 'in' })), lab('目的', '', sn({ k: 'dst', kind: 'out' }))),
      !r.src || !r.dst ? hint('warn', '請選擇來源與目的，否則此路由不會運作。') : null,
      loop ? hint('warn', '來源與目的是同一個裝置，可能造成訊息回授（無限迴圈）或重複發聲。') : null,
      h('div', { class: 'row' },
        lab('只收頻道', '0＝全部頻道。設 1–16 則只處理該頻道。', num('chIn', 0, 16)),
        lab('改送頻道', '0＝維持原頻道。設 1–16 則全部改送該頻道。', num('chOut', 0, 16)),
        lab('移調（半音）', '音符加減半音，±12＝一個八度。超出 0–127 的音會被丟棄。', num('transpose', -48, 48)),
        lab('力度 %', '音符力度縮放。50＝減半，200＝加倍（上限 127）。', num('velScale', 1, 400)),
        lab('音域 低', '低於此音（0–127）不通過。60＝中央 C。用來做鍵盤分割。', num('noteLo', 0, 127)),
        lab('音域 高', '高於此音不通過。', num('noteHi', 0, 127)),
        lab('CC 節流 ms', '同一個 CC 在此時間內最多送一次（保留最新值）。旋鈕或踏板洪水般的 CC 會塞滿無線頻寬，建議 5–20ms。0＝關閉。', num('ccThrottle', 0, 200))),
      h('div', { class: 'row' }, h('span', { class: 'note' }, '通過的訊息類型：'),
        Object.entries(MSG_TYPES).map(([k, v]) => h('label', { class: 'inl' }, h('input', { type: 'checkbox', checked: r.types[k], onchange: upd((t) => { r.types[k] = t.checked; }) }), v))),
      h('div', { class: 'row' }, h('span', { class: 'note' }, 'CC 重新對應：'),
        r.ccMap.map((m, i) => h('span', { class: 'chip' }, 'CC', h('input', { type: 'number', min: 0, max: 127, value: m.from, style: 'width:56px', onchange: upd((t) => { m.from = clamp(+t.value, 0, 127); }) }), '→',
          h('input', { type: 'number', min: 0, max: 127, value: m.to, style: 'width:56px', onchange: upd((t) => { m.to = clamp(+t.value, 0, 127); }) }),
          h('button', { class: 'b sm', onclick: () => { r.ccMap.splice(i, 1); saveRoutes(); renderRoute(); } }, '✕'))),
        h('button', { class: 'b sm', onclick: () => { r.ccMap.push({ from: 80, to: 7 }); saveRoutes(); renderRoute(); } }, '＋ 新增對應')),
      h('details', { open: true }, h('summary', {}, '預覽：這條路由會把這些訊息變成…'), prev));
  }
  router.addEventListener('stat', () => {
    for (const el of document.querySelectorAll('[data-stat]')) { const s = router.stat(el.dataset.stat); el.textContent = `收到 ${s.in} · 送出 ${s.out} · 丟棄/延後 ${s.drop}`; }
  });

  const render = () => { renderDiag(); renderRoute(); };
  render();
  return { render, router };
}
