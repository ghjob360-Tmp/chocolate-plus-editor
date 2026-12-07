// MIDI 路由 / 轉換引擎（純函式 transform 可在 Node 測試；Router 負責實際收發）

export const MSG_TYPES = {
  note: '音符 Note', cc: 'Control Change', pc: 'Program Change', pb: 'Pitch Bend',
  at: 'Aftertouch', sysex: 'SysEx', clock: 'MIDI Clock', sense: 'Active Sensing', rt: '其他即時/系統訊息',
};

let _n = 1;
export const newRoute = (over = {}) => ({
  id: `r${Date.now().toString(36)}${_n++}`, name: '新路由', enabled: true, src: '', dst: '',
  chIn: 0, chOut: 0, types: Object.fromEntries(Object.keys(MSG_TYPES).map((k) => [k, true])),
  transpose: 0, velScale: 100, noteLo: 0, noteHi: 127, ccMap: [], ccThrottle: 0, ...over,
});

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

// 回傳要送出的訊息陣列（可為空＝丟棄）
export function transform(r, d) {
  const s = d[0], T = r.types;
  if (s === 0xf0) return T.sysex ? [d] : [];
  if (s === 0xf8) return T.clock ? [d] : [];
  if (s === 0xfe) return T.sense ? [d] : [];
  if (s >= 0xf1) return T.rt ? [d] : [];
  const ch = (s & 15) + 1;
  if (r.chIn && ch !== r.chIn) return [];
  const kind = s & 0xf0, och = ((r.chOut || ch) - 1) & 15;
  const out = [...d]; out[0] = kind | och;
  if (kind === 0x80 || kind === 0x90 || kind === 0xa0) {
    if (kind === 0xa0 ? !T.at : !T.note) return [];
    if (d[1] < r.noteLo || d[1] > r.noteHi) return [];
    const n = d[1] + r.transpose;
    if (n < 0 || n > 127) return [];
    out[1] = n;
    if (kind === 0x90 && d[2] > 0) out[2] = clamp(Math.round(d[2] * r.velScale / 100), 1, 127);
    return [out];
  }
  if (kind === 0xb0) {
    if (!T.cc) return [];
    const m = r.ccMap.find((x) => x.from === d[1]);
    if (m) out[1] = m.to;
    return [out];
  }
  if (kind === 0xc0) return T.pc ? [out] : [];
  if (kind === 0xd0) return T.at ? [out] : [];
  if (kind === 0xe0) return T.pb ? [out] : [];
  return [];
}

export class Router extends EventTarget {
  constructor(getAccess) {
    super();
    this.getAccess = getAccess;
    this.routes = [];
    this.stats = new Map(); // id -> {in,out,drop}
    this.hooked = new Set();
    this.last = new Map(); this.pending = new Map();
  }
  stat(id) { if (!this.stats.has(id)) this.stats.set(id, { in: 0, out: 0, drop: 0 }); return this.stats.get(id); }
  // 對所有啟用中的路由，確保來源輸入埠有掛上監聽
  sync() {
    const acc = this.getAccess(); if (!acc) return;
    for (const r of this.routes) {
      if (!r.enabled || !r.src || this.hooked.has(r.src)) continue;
      const inp = acc.inputs.get(r.src); if (!inp) continue;
      inp.addEventListener('midimessage', (e) => this.feed(inp.id, Array.from(e.data)));
      try { inp.open && inp.open(); } catch { /* 忽略 */ }
      this.hooked.add(r.src);
    }
  }
  feed(srcId, d) {
    for (const r of this.routes) if (r.enabled && r.src === srcId) this.handle(r, d);
  }
  handle(r, d) {
    const st = this.stat(r.id); st.in++;
    const outs = transform(r, d);
    if (!outs.length) { st.drop++; this.tick(); return; }
    for (const m of outs) {
      if (r.ccThrottle > 0 && (m[0] & 0xf0) === 0xb0) this.throttled(r, m);
      else this.emit(r, m);
    }
  }
  throttled(r, m) {
    const key = `${r.id}:${m[0]}:${m[1]}`, now = performance.now(), wait = (this.last.get(key) || 0) + r.ccThrottle - now;
    if (wait <= 0) { this.last.set(key, now); this.emit(r, m); return; }
    const had = this.pending.has(key);
    this.pending.set(key, m);
    this.stat(r.id).drop++;
    if (!had) setTimeout(() => { const v = this.pending.get(key); this.pending.delete(key); this.last.set(key, performance.now()); this.stat(r.id).drop--; if (v) this.emit(r, v); }, wait);
  }
  emit(r, m) {
    const out = this.getAccess()?.outputs.get(r.dst);
    if (!out) { this.stat(r.id).drop++; return; }
    out.send(m); this.stat(r.id).out++;
    this.dispatchEvent(new CustomEvent('sent', { detail: { r, m } }));
    this.tick();
  }
  tick() { clearTimeout(this._t); this._t = setTimeout(() => this.dispatchEvent(new Event('stat')), 100); }
}
