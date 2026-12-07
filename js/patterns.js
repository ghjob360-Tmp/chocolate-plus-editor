import { parseHex } from './protocol.js';

// ---------- Pattern 資料模型 ----------
// pattern = { id, name, bpm, length(16 分音符數), loop(0=無限), retrigger:'restart'|'toggle'|'ignore',
//             trigger:{type, ch, num}, events:[{t,type,ch,a,b,len,hex}] }
// 事件時間 t 以 16 分音符為單位（可小數）。

export const EVENT_TYPES = {
  note: '音符 Note', cc: 'Control Change', pc: 'Program Change',
  pb: 'Pitch Bend', at: 'Channel Aftertouch', sysex: 'SysEx（十六進位）', rt: '即時訊息 Start/Stop/Continue',
};
export const TRIGGER_TYPES = {
  cc: 'CC（值 > 0）', note: 'Note On', pc: 'Program Change',
  start: 'Start (FA)', cont: 'Continue (FB)', stop: 'Stop (FC)', reset: 'Reset (FF)', at: 'Channel Aftertouch',
};
export const RT_NAMES = { 0xfa: 'Start', 0xfb: 'Continue', 0xfc: 'Stop', 0xff: 'Reset' };

let _id = 1;
export const uid = () => `p${Date.now().toString(36)}${_id++}`;

export function newPattern(name = '新 Pattern') {
  return {
    id: uid(), name, bpm: 120, length: 16, loop: 1, retrigger: 'restart',
    trigger: { type: 'cc', ch: 1, num: 80 }, events: [],
  };
}
export function newEvent(type = 'note', t = 0) {
  return { t, type, ch: 1, a: type === 'note' ? 60 : 0, b: type === 'note' ? 100 : 127, len: 1, hex: 'F0 7D 00 F7' };
}

export function eventBytes(e) {
  const ch = (e.ch - 1) & 15;
  switch (e.type) {
    case 'note': return [0x90 | ch, e.a & 127, e.b & 127];
    case 'cc': return [0xb0 | ch, e.a & 127, e.b & 127];
    case 'pc': return [0xc0 | ch, e.a & 127];
    case 'at': return [0xd0 | ch, e.a & 127];
    case 'pb': return [0xe0 | ch, e.a & 127, (e.a >> 7) & 127];
    case 'rt': return [[0xfa, 0xfb, 0xfc, 0xff][e.a] ?? 0xfa];
    case 'sysex': return parseHex(e.hex);
  }
  return [];
}
export const noteOff = (e) => [0x80 | ((e.ch - 1) & 15), e.a & 127, 0];

// 展開成含 Note Off 的排序訊息（時間為 16 分音符）
export function flatten(p) {
  const out = [];
  for (const e of p.events) {
    const t = Math.max(0, +e.t || 0);
    out.push({ t, bytes: eventBytes(e), ord: 1 });
    if (e.type === 'note') out.push({ t: t + Math.max(0.05, +e.len || 1), bytes: noteOff(e), ord: 0 });
  }
  return out.sort((x, y) => x.t - y.t || x.ord - y.ord);
}

// ---------- 觸發比對 ----------
export function matchTrigger(trig, d) {
  const s = d[0];
  if (s >= 0xf8) {
    return (trig.type === 'start' && s === 0xfa) || (trig.type === 'cont' && s === 0xfb)
      || (trig.type === 'stop' && s === 0xfc) || (trig.type === 'reset' && s === 0xff);
  }
  const kind = s & 0xf0, ch = (s & 15) + 1;
  if (kind === 0xd0) return trig.type === 'at' && (trig.ch === 0 || trig.ch === ch);
  if (trig.ch !== 0 && trig.ch !== ch) return false;
  if (trig.type === 'cc') return kind === 0xb0 && d[1] === trig.num && d[2] > 0;
  if (trig.type === 'note') return kind === 0x90 && d[1] === trig.num && d[2] > 0;
  if (trig.type === 'pc') return kind === 0xc0 && d[1] === trig.num;
  return false;
}

// ---------- 播放引擎（lookahead 排程，可隨時停止） ----------
export class Engine extends EventTarget {
  constructor(getOut) {
    super();
    this.getOut = getOut;
    this.runs = new Map(); // patternId -> run
    this.timer = null;
  }
  isRunning(id) { return this.runs.has(id); }
  start(p) {
    const old = this.runs.get(p.id);
    if (old) {
      if (p.retrigger === 'ignore') return;
      this.stop(p.id);
      if (p.retrigger === 'toggle') return;
    }
    const stepMs = 60000 / p.bpm / 4;
    this.runs.set(p.id, {
      p, stepMs, list: flatten(p), idx: 0, t0: performance.now() + 20, iter: 1, open: new Set(),
    });
    this.emitChange();
    if (!this.timer) this.timer = setInterval(() => this.tick(), 20);
  }
  send(bytes, at, run) {
    const out = this.getOut();
    if (!out) return;
    out.send(bytes, at);
    if ((bytes[0] & 0xf0) === 0x90 && bytes[2] > 0) run.open.add(bytes[0] * 128 + bytes[1]);
    if ((bytes[0] & 0xf0) === 0x80) run.open.delete((bytes[0] + 16) * 128 + bytes[1]);
    this.dispatchEvent(new CustomEvent('sent', { detail: bytes }));
  }
  tick() {
    const now = performance.now(), horizon = now + 60;
    for (const [id, r] of [...this.runs]) {
      for (;;) {
        const endMs = r.t0 + r.p.length * r.stepMs;
        while (r.idx < r.list.length && r.t0 + r.list[r.idx].t * r.stepMs <= horizon) {
          const m = r.list[r.idx++];
          this.send(m.bytes, Math.max(now, r.t0 + m.t * r.stepMs), r);
        }
        if (r.idx >= r.list.length && horizon >= endMs) {
          if (r.p.loop === 0 || r.iter < r.p.loop) { r.t0 = endMs; r.idx = 0; r.iter++; continue; }
          if (now >= endMs) { this.runs.delete(id); this.emitChange(); }
        }
        break;
      }
    }
    if (!this.runs.size) { clearInterval(this.timer); this.timer = null; }
  }
  stop(id) {
    const r = this.runs.get(id);
    if (!r) return;
    this.runs.delete(id);
    const out = this.getOut();
    if (out) for (const e of r.p.events) if (e.type === 'note') out.send(noteOff(e));
    this.emitChange();
  }
  stopAll() { for (const id of [...this.runs.keys()]) this.stop(id); }
  emitChange() { this.dispatchEvent(new Event('change')); }
  // 供畫面繪製播放游標：回傳目前位置（16 分音符），不在播放則 null
  position(id) {
    const r = this.runs.get(id);
    if (!r) return null;
    return Math.max(0, (performance.now() - r.t0) / r.stepMs) % r.p.length;
  }
}

// ---------- 進階產生器 ----------
export function genRamp({ ch, cc, from, to, start, steps, every }) {
  const out = [];
  for (let i = 0; i < steps; i++) {
    const v = Math.round(from + ((to - from) * (steps === 1 ? 1 : i / (steps - 1))));
    out.push({ ...newEvent('cc', start + i * every), ch, a: cc, b: v });
  }
  return out;
}
export function genEuclid({ ch, note, vel, pulses, steps, rotate, len }) {
  const out = [];
  for (let i = 0; i < steps; i++) {
    const hit = ((i + rotate) * pulses) % steps < pulses;
    if (hit) out.push({ ...newEvent('note', i), ch, a: note, b: vel, len });
  }
  return out;
}
export function genArp({ ch, notes, vel, step, count, len }) {
  const out = [];
  for (let i = 0; i < count; i++) out.push({ ...newEvent('note', i * step), ch, a: notes[i % notes.length], b: vel, len });
  return out;
}

// ---------- 匯出 Standard MIDI File (type 0) ----------
export function toMidiFile(p) {
  const PPQ = 480, tick = PPQ / 4;
  const vlq = (n) => { const b = [n & 127]; while ((n >>= 7)) b.unshift((n & 127) | 128); return b; };
  const ev = [];
  for (const m of flatten(p)) if (m.bytes[0] < 0xf0) ev.push({ t: Math.round(m.t * tick), bytes: m.bytes });
  else if (m.bytes[0] === 0xf0) ev.push({ t: Math.round(m.t * tick), bytes: [0xf0, ...vlq(m.bytes.length - 1), ...m.bytes.slice(1)] });
  const tr = [];
  const tempo = Math.round(60000000 / p.bpm);
  tr.push(0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255);
  const name = [...new TextEncoder().encode(p.name)];
  tr.push(0, 0xff, 0x03, ...vlq(name.length), ...name);
  let last = 0;
  for (const e of ev) { tr.push(...vlq(e.t - last), ...e.bytes); last = e.t; }
  tr.push(...vlq(Math.max(0, Math.round(p.length * tick) - last)), 0xff, 0x2f, 0);
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, PPQ >> 8, PPQ & 255,
    0x4d, 0x54, 0x72, 0x6b, ...u32(tr.length), ...tr]);
}
