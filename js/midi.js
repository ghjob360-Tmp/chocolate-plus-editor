import { toHex, OK_RESPONSE } from './protocol.js';

// Web MIDI 薄封裝：連接埠管理、SysEx 收發、等待 OK 回應
export class MidiHub extends EventTarget {
  constructor() {
    super();
    this.access = null;
    this.devIn = null; this.devOut = null; // 裝置（編輯用）
    this.patOut = null;                    // Pattern 輸出
    this._waiters = [];
  }
  get supported() { return !!navigator.requestMIDIAccess; }

  async init() {
    this.access = await navigator.requestMIDIAccess({ sysex: true });
    this.access.onstatechange = () => this.emit('ports');
    this.emit('ports');
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  get inputs() { return this.access ? [...this.access.inputs.values()] : []; }
  get outputs() { return this.access ? [...this.access.outputs.values()] : []; }

  selectDevice(inId, outId) {
    if (this.devIn) this.devIn.onmidimessage = null;
    this.devIn = this.access.inputs.get(inId) || null;
    this.devOut = this.access.outputs.get(outId) || null;
    if (this.devIn) this.devIn.onmidimessage = (e) => this.onMessage(e.data);
    this.emit('device');
  }
  selectPatternOut(id) { this.patOut = this.access.outputs.get(id) || null; }

  onMessage(data) {
    const bytes = Array.from(data);
    this.emit('rx', bytes);
    if (bytes[0] === 0xf0) {
      const isOk = toHex(bytes.slice(1, -1)) === OK_RESPONSE;
      this._waiters = this._waiters.filter((w) => { if (isOk || w.any) { w.resolve(bytes); return false; } return true; });
    }
  }

  send(bytes) {
    if (!this.devOut) throw new Error('尚未選擇裝置輸出埠');
    this.devOut.send(bytes);
    this.emit('tx', bytes);
  }

  waitReply(ms = 400, any = false) {
    return new Promise((resolve) => {
      const w = { any, resolve };
      this._waiters.push(w);
      setTimeout(() => { this._waiters = this._waiters.filter((x) => x !== w); resolve(null); }, ms);
    });
  }

  // 送出並等待裝置的 OK 回應；回傳 true / false（逾時）
  async sendAndWait(bytes, ms = 400) {
    const p = this.waitReply(ms);
    this.send(bytes);
    return !!(await p);
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const portMatch = (p) => /sinco|footctrl|chocolate|m-?vave/i.test(p.name || '');
