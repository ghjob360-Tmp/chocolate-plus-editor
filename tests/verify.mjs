import { readFileSync } from 'node:fs';
import { buildWrite, toHex, HANDSHAKE, parseHex, setMode, setCC, setSys, setLatch, setTRS } from '../js/protocol.js';

const vectors = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url)));
let bad = 0;
for (const v of vectors) {
  const b = parseHex(v);
  const addr = b[9] | (b[10] << 7), val = b[17];
  // 系統訊息：位址為按鈕 CC 位址，且 tail 為 01 且 checksum 不符合一般公式
  const normal = toHex(buildWrite(addr, val, false));
  const sys = toHex(buildWrite(addr, val, true));
  if (v !== normal && v !== sys) { bad++; console.log('MISMATCH', v, '\n  normal', normal, '\n  sys   ', sys); }
}
const eq = (a, b, m) => { if (toHex(a) !== b) { bad++; console.log('FAIL', m, toHex(a)); } };
eq(setMode(11), 'F0 00 32 09 49 00 00 00 02 00 00 00 00 10 00 00 00 0B 5E 03 F7', 'PC C');
eq(setMode(6), 'F0 00 32 09 49 00 00 00 02 00 00 00 00 10 00 00 00 06 68 03 F7', 'mfr');
eq(setTRS(true), 'F0 00 32 09 49 00 00 00 02 0C 00 00 00 10 00 00 00 01 5A 03 F7', 'TRS midi');
eq(setLatch(0, true), 'F0 00 32 09 49 00 00 00 02 03 00 00 00 10 00 00 00 01 6C 03 F7', 'latch A');
eq(setCC(1, 127), 'F0 00 32 09 49 00 00 00 02 04 00 00 00 10 00 00 00 7F 6E 01 F7', 'CC B 127');
eq(setSys(0, 0), 'F0 00 32 09 49 00 00 00 02 02 00 00 00 10 00 00 00 00 71 01 F7', 'aftertouch');
eq(setSys(0, 5), 'F0 00 32 09 49 00 00 00 02 02 00 00 00 10 00 00 00 05 67 01 F7', 'reset');
for (const h of HANDSHAKE) if (h.length < 10) { bad++; console.log('bad handshake'); }
// 逐字比對：是否每筆 README 向量都被 builder 重現（排除 CC/系統訊息重複的 7D~7F 筆）
console.log(`${vectors.length} vectors checked, ${bad} failures`);
process.exit(bad ? 1 : 0);
