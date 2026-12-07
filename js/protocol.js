// M-Vave Chocolate (Plus) SysEx 協議層
// 來源：https://github.com/cbix/mvave-chocolate-sysex 的封包紀錄（逆向工程），
// 寫入封包格式與 checksum 公式已用該紀錄中全部 47 筆寫入封包驗證（見 tests/verify.mjs）。
//
// 寫入封包 (21 bytes)：
//   F0 00 32 | 09 49 | 00 00 00 02 | a0 a1 00 00 | 10 00 00 00 | value | lo hi | F7
//   位址 addr = a0 | a1<<7
//   checksum16 = 500 - 2*(a0 + value) - a1   （[lo, hi] = 7-bit 拆成兩個 byte，低位在前）
//   「系統訊息」類（Aftertouch/Start/Stop/...）再多減 255（由紀錄推得）

export const MANUFACTURER = [0x00, 0x32];

export const MODES = [
  { v: 0, name: 'Program Change A' },
  { v: 1, name: 'Program Change B' },
  { v: 11, name: 'Program Change C' },
  { v: 2, name: 'Touch screen (Android)' },
  { v: 3, name: 'Keyboard A' },
  { v: 4, name: 'Keyboard B' },
  { v: 5, name: 'MultiMedia keyboard' },
  { v: 6, name: 'Manufacturer control' },
  { v: 7, name: 'Custom mode' },
  { v: 8, name: 'Video mode' },
  { v: 9, name: 'Advanced custom mode', todo: true },
  { v: 10, name: 'Custom keyboard mode', todo: true },
];

export const SYS_MSGS = [
  { v: 0, name: 'Channel Aftertouch' },
  { v: 1, name: 'Start' },
  { v: 2, name: 'Stop' },
  { v: 3, name: 'Continue' },
  { v: 4, name: 'Active Sensing' },
  { v: 5, name: 'Reset' },
];

export const ADDR = {
  MODE: 0x00,
  TRS: 0x0c,
  // 按鈕 i (0=A,1=B,2=C,3=D)：CC/系統訊息位址 = 2+2i，Latching 位址 = 3+2i
  // A、B 已由紀錄證實；C、D 為依位址規律推測
  btnMsg: (i) => 2 + 2 * i,
  btnLatch: (i) => 3 + 2 * i,
};
export const VERIFIED_BUTTONS = 2; // A, B

export function checksum16(a0, a1, value, system = false) {
  let c = 500 - 2 * (a0 + value) - a1 - (system ? 255 : 0);
  return ((c % 16384) + 16384) % 16384;
}

export function buildWrite(addr, value, system = false) {
  const a0 = addr & 0x7f, a1 = (addr >> 7) & 0x7f;
  const c = checksum16(a0, a1, value & 0x7f, system);
  return [0xf0, 0x00, 0x32, 0x09, 0x49, 0, 0, 0, 0x02, a0, a1, 0, 0, 0x10, 0, 0, 0,
    value & 0x7f, c & 0x7f, (c >> 7) & 0x7f, 0xf7];
}

export const setMode = (v) => buildWrite(ADDR.MODE, v);
export const setTRS = (midi) => buildWrite(ADDR.TRS, midi ? 1 : 0);
export const setLatch = (btn, on) => buildWrite(ADDR.btnLatch(btn), on ? 1 : 0);
export const setCC = (btn, cc) => buildWrite(ADDR.btnMsg(btn), cc);
export const setSys = (btn, idx) => buildWrite(ADDR.btnMsg(btn), idx, true);

export const DISCOVERY = [0xf0, 0x00, 0x32, 0x45, 0x00, 0x00, 0x00, 0x40, 0x7f, 0xf7];
export const OK_RESPONSE = '00 32 01 08 00 00 00 00 7F 01';

// 官方 App 連線時送出的請求序列（逐字取自紀錄）
export const HANDSHAKE = [
  'F0 00 32 0D 41 00 00 00 02 00 00 00 00 10 7E 00 00 07 00 F7',
  'F0 00 32 0D 41 00 00 00 02 71 07 00 00 10 6A 00 00 33 01 F7',
  'F0 00 32 09 49 00 00 00 02 02 00 00 00 10 00 00 00 20 30 03 F7',
  'F0 00 32 09 49 00 00 00 02 04 00 00 00 10 00 00 00 21 2A 03 F7',
  'F0 00 32 09 49 00 00 00 02 06 00 00 00 10 00 00 00 22 24 03 F7',
  'F0 00 32 09 49 00 00 00 02 08 00 00 00 10 00 00 00 03 5E 03 F7',
  'F0 00 32 09 49 00 00 00 02 0A 00 00 00 10 00 00 00 2C 08 03 F7',
  'F0 00 32 09 49 00 00 00 02 32 0E 00 00 10 00 00 00 07 74 02 F7',
  'F0 00 32 09 49 00 00 00 02 36 0E 00 00 10 00 00 00 09 68 02 F7',
  'F0 00 32 09 49 00 00 00 02 3A 0E 00 00 10 00 00 00 0A 5E 02 F7',
  'F0 00 32 09 49 00 00 00 02 3E 0E 00 00 10 00 00 00 0B 54 02 F7',
].map(parseHex);

export function parseHex(s) {
  const t = s.replace(/0x/gi, ' ').replace(/[^0-9a-fA-F]+/g, ' ').trim();
  if (!t) return [];
  return t.split(' ').flatMap((x) => (x.length > 2 ? x.match(/.{1,2}/g) : [x])).map((x) => parseInt(x, 16) & 0xff);
}
export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');

// 把一組裝置設定轉成寫入封包序列
export function configToMessages(cfg) {
  const out = [];
  out.push({ label: `模式：${MODES.find((m) => m.v === cfg.mode)?.name}`, data: setMode(cfg.mode) });
  out.push({ label: `TRS：${cfg.trs === 'midi' ? 'MIDI' : 'Expression Pedal'}`, data: setTRS(cfg.trs === 'midi') });
  if (cfg.mode === 7) {
    cfg.buttons.forEach((b, i) => {
      if (!b.enabled) return;
      const n = 'ABCD'[i];
      out.push({ label: `按鈕 ${n}：${b.latch ? 'Latching' : 'Momentary'}`, data: setLatch(i, b.latch) });
      if (b.kind === 'cc') out.push({ label: `按鈕 ${n}：CC ${b.cc}`, data: setCC(i, b.cc) });
      else out.push({ label: `按鈕 ${n}：${SYS_MSGS[b.sys].name}`, data: setSys(i, b.sys) });
    });
  }
  return out;
}
