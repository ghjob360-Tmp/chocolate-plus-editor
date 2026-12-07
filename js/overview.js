import { h, $ } from './ui.js';
import { isChoc, isMs1 } from './ms1.js';

const li = (t) => h('li', {}, t);

export function buildOverview({ hub, goTab, enableMidi }) {
  const root = $('#tab-overview'); root.replaceChildren();
  const ports = [...hub.inputs, ...hub.outputs];
  const check = (ok, title, fix, action) => h('div', { class: 'check ' + (ok ? 'ok' : '') },
    h('span', { class: 'mark' }, ok ? '✔' : '○'), h('div', {}, h('b', {}, title), ok ? null : h('div', { class: 'note' }, fix, action ? [' ', action] : null)));

  root.append(h('div', { class: 'hero' },
    h('h2', {}, '歡迎！這個網頁幫你設定 Chocolate Plus 並強化 M-VAVE 無線 MIDI 轉接器'),
    h('p', {}, '不用看說明書：下面把兩個產品「基礎能做什麼」「進階能做什麼」「目前做不到什麼」一次講清楚。每個功能頁頂端也有步驟提示，欄位旁的 ⓘ 可以看白話說明。')));

  root.append(h('div', { class: 'card' }, h('h2', {}, '開始前檢查（即時更新）'),
    check(hub.supported, '瀏覽器支援 Web MIDI', '請改用 Chrome / Edge（電腦或 Android 手機/平板皆可）。iPhone / iPad 的 Safari 與 Firefox 不支援 Web MIDI；網頁需用 https 開啟。'),
    check(!!hub.access, '已允許 MIDI 與 SysEx 權限', '按下按鈕後，瀏覽器會詢問權限，請選「允許」。',
      hub.supported ? h('button', { class: 'b sm p', onclick: enableMidi }, '啟用 Web MIDI') : null),
    check(ports.some(isChoc), '偵測到 Chocolate Plus', '用 USB 線接上 Chocolate Plus（藍牙無法寫入設定）；接好後頁面會自動更新。'),
    check(ports.some(isMs1), '偵測到 M-VAVE 無線轉接器（MS1）', '把 MS1 插上電腦（藍牙版請先到系統完成配對）。沒偵測到也可到診斷頁手動選擇連接埠。')));

  const product = (cls, title, sub, go, basic, adv, limit) => h('div', { class: 'card product ' + cls },
    h('h2', {}, title), h('p', { class: 'note' }, sub),
    h('h3', {}, '🟢 基礎（打開就能用）'), h('ul', {}, basic.map(li)),
    h('h3', {}, '🟠 進階（複雜功能）'), h('ul', {}, adv.map(li)),
    h('h3', {}, '⚪ 目前做不到'), h('ul', { class: 'mut' }, limit.map(li)),
    h('div', { class: 'row' }, go.map(([t, id]) => h('button', { class: 'b p', onclick: () => goTab(id) }, t))));

  root.append(h('div', { class: 'grid2' },
    product('choc', '🍫 Chocolate Plus 踏板', '4 鍵無線 MIDI 腳踏控制器。透過 USB 以 SysEx 寫入設定。',
      [['去設定按鈕與模式', 'device'], ['去編輯 Pattern', 'patterns']],
      ['切換 12 種工作模式（Program Change、鍵盤、多媒體、Custom…）', '設定按鈕 A/B 要送出哪個 CC 編號，或 Start / Stop 等系統訊息',
        'Momentary（按住才有效）或 Latching（按一下開、再按關）', 'TRS 孔當踏板輸入或 MIDI 輸出', '一鍵寫入並確認裝置回覆 OK、匯出/匯入設定備份'],
      ['Pattern 序列：踩一下就送出一整串音符／CC 漸變／琶音／歐幾里得節奏，可循環或再踩停止', '「學習」功能：踩哪個鍵就用哪個鍵觸發，不用查 CC 編號', '匯出 .mid 檔、SysEx 主控台、位址寫入探索（逆向研究）',
        '搭配「路由與轉換」頁，把踏板訊號再加工後送去別處'],
      ['Advanced custom / Custom keyboard 模式的細項（協議尚未被解開）', '按鈕 C、D 與 Expression Pedal 為推測位址，需自行驗證', '藍牙連線無法寫入設定；Pattern 需頁面保持開啟']),
    product('ms1', '📡 M-VAVE 無線 MIDI 轉接器（MS1）', '隨插即用的迷你無線 MIDI 傳輸。官方沒有公開設定協議，所以這裡是「診斷 + 增強」而非改寫內部設定。',
      [['去連線與診斷', 'ms1diag'], ['去路由與轉換', 'ms1route']],
      ['看它有沒有被電腦偵測到、即時監看收到的 MIDI（自動翻成白話）', '詢問裝置身分（廠商/韌體）', '🛑 Panic：一鍵解除卡音'],
      ['無線品質測試：量測延遲、抖動、掉包率、亂序，附圖表與白話結論，可匯出 CSV', '路由與轉換：濾波、移調、改頻道、力度縮放、CC 重新對應、CC 節流', '快速範本：無線友善、鍵盤分割、八度疊層、全轉頻道；多條路由可同時疊層/合併'],
      ['無法改寫 MS1 內部設定（配對、頻道、燈號等，原廠未公開）', '路由器在網頁內執行：頁面需保持開啟，且會增加約 1–3ms 延遲', '部分裝置不支援 Identity 查詢']))
  );

  root.append(h('div', { class: 'card' }, h('h2', {}, '我想要… → 該去哪裡？'),
    h('div', { class: 'goals' }, [
      ['換掉踏板按鈕送出的 CC 編號', 'device', '裝置設定 → 按鈕'],
      ['踩一下就自動送出一串琶音／濾波器掃頻', 'patterns', 'Pattern 編輯'],
      ['踏板當開關（按一下開、再按關）', 'device', 'Latching'],
      ['檢查無線有沒有延遲或掉包', 'ms1diag', '無線品質測試'],
      ['一直響不停（卡音）', 'ms1diag', 'Panic'],
      ['減少無線頻寬、避免旋鈕洪水', 'ms1route', '無線友善 / CC 節流'],
      ['把鍵盤分成左右手、疊高八度', 'ms1route', '快速範本'],
      ['研究踏板還沒公開的設定', 'console', 'SysEx 主控台'],
    ].map(([t, id, where]) => h('button', { class: 'goal', onclick: () => goTab(id) }, h('b', {}, t), h('span', { class: 'note' }, '→ ' + where))))));

  root.append(h('details', { class: 'card' }, h('summary', {}, '📖 名詞小辭典（點開）'),
    h('dl', {}, [
      ['MIDI', '樂器之間傳「彈了哪個音、多大力」這類指令的標準，不是聲音本身。'],
      ['CC（Control Change）', '0–127 的旋鈕/開關訊息，如 CC7 音量、CC64 延音踏板。'],
      ['PC（Program Change）', '切換音色或預設的指令。'],
      ['SysEx', '廠商專用的長訊息，用來改裝置內部設定。Chocolate 的設定就是靠它寫入。'],
      ['Momentary / Latching', 'Momentary：按住才有效；Latching：按一下鎖住開、再按一下關。'],
      ['延遲 / 抖動 / 掉包', '延遲：從按下到收到的時間；抖動：延遲忽大忽小；掉包：訊息沒到。無線 MIDI 最在意這三項。'],
      ['Panic', '把所有卡住不放的音強制關掉。'],
    ].map(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]))));
}
