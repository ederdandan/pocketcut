// Muxer MP4 mínimo (ISO BMFF) para H.264 + AAC/Opus, com "fast start" (moov antes do mdat).
// Recebe os EncodedVideoChunk/EncodedAudioChunk do WebCodecs e gera um Blob .mp4.

const enc = new TextEncoder();

class W {
  constructor() { this.parts = []; this.size = 0; }
  u8(v) { this.bytes([v & 255]); }
  u16(v) { this.bytes([(v >> 8) & 255, v & 255]); }
  u24(v) { this.bytes([(v >> 16) & 255, (v >> 8) & 255, v & 255]); }
  u32(v) { this.bytes([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]); }
  i32(v) { this.u32(v >>> 0); }
  str(s) { this.bytes(enc.encode(s)); }
  zeros(n) { this.bytes(new Uint8Array(n)); }
  bytes(b) { const a = b instanceof Uint8Array ? b : Uint8Array.from(b); this.parts.push(a); this.size += a.length; }
  out() {
    const o = new Uint8Array(this.size);
    let p = 0;
    for (const a of this.parts) { o.set(a, p); p += a.length; }
    return o;
  }
}

function box(type, ...children) {
  const w = new W();
  let len = 8;
  const bufs = children.map((c) => (c instanceof Uint8Array ? c : c.out ? c.out() : Uint8Array.from(c)));
  for (const b of bufs) len += b.length;
  w.u32(len); w.str(type);
  for (const b of bufs) w.bytes(b);
  return w.out();
}

function fullBox(type, version, flags, fill, ...children) {
  const w = new W();
  w.u8(version); w.u24(flags);
  fill?.(w);
  return box(type, w.out(), ...children);
}

const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];

function toBytes(d) {
  if (!d) return null;
  if (d instanceof Uint8Array) return d;
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  return null;
}

function esdsBox(asc) {
  const len = (n) => [n & 0x7f];
  const dsi = [0x05, ...len(asc.length), ...asc];
  const dcd = [0x04, ...len(13 + dsi.length), 0x40, 0x15, 0, 0, 0, 0, 0x01, 0xf4, 0x00, 0, 0x01, 0xf4, 0x00, ...dsi];
  const sl = [0x06, 0x01, 0x02];
  const es = [0x03, ...len(3 + dcd.length + sl.length), 0x00, 0x01, 0x00, ...dcd, ...sl];
  return fullBox('esds', 0, 0, (w) => w.bytes(es));
}

function defaultASC(sampleRate, channels) {
  const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];
  const idx = Math.max(0, rates.indexOf(sampleRate));
  const v = (2 << 11) | (idx << 7) | (channels << 3);
  return [(v >> 8) & 255, v & 255];
}

export class Mp4Muxer {
  /**
   * video: { width, height, timescale? }  audio: { codec: 'aac'|'opus', sampleRate, channels } | null
   */
  constructor({ video, audio }) {
    this.v = video ? { ...video, timescale: 90000, samples: [], desc: null } : null;
    this.a = audio ? { ...audio, timescale: audio.sampleRate, samples: [], desc: null } : null;
  }

  addVideoChunk(chunk, meta) {
    const d = toBytes(meta?.decoderConfig?.description);
    if (d && !this.v.desc) this.v.desc = new Uint8Array(d);
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.v.samples.push({ data, ts: chunk.timestamp, dur: chunk.duration || 0, key: chunk.type === 'key' });
  }

  addAudioChunk(chunk, meta) {
    const d = toBytes(meta?.decoderConfig?.description);
    if (d && !this.a.desc) this.a.desc = new Uint8Array(d);
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.a.samples.push({ data, ts: chunk.timestamp, dur: chunk.duration || 0, key: true });
  }

  /** Converte amostras em tempos na escala da trilha (decodificação + composição). */
  _timing(t) {
    const s = t.samples;
    const scale = (us) => Math.round((us * t.timescale) / 1e6);
    const pts = s.map((x) => scale(x.ts));
    const sorted = [...pts].sort((a, b) => a - b);
    const base = sorted[0] || 0;
    const dts = sorted.map((x) => x - base);
    const durs = [];
    for (let i = 0; i < s.length; i++) {
      if (i < s.length - 1) durs.push(Math.max(0, dts[i + 1] - dts[i]));
      else durs.push(s[i].dur ? scale(s[i].dur) : durs[i - 1] || Math.round(t.timescale / 30));
    }
    const ctts = pts.map((p, i) => p - base - dts[i]);
    const total = dts.length ? dts[dts.length - 1] + durs[durs.length - 1] : 0;
    return { durs, ctts, total };
  }

  _trak(t, id, kind, offsets, timing, movieTimescale) {
    const isV = kind === 'video';
    const durMovie = Math.round((timing.total * movieTimescale) / t.timescale);
    const tkhd = fullBox('tkhd', 0, 3, (w) => {
      w.u32(0); w.u32(0); w.u32(id); w.u32(0); w.u32(durMovie);
      w.zeros(8); w.u16(0); w.u16(isV ? 0 : 1); w.u16(isV ? 0 : 0x0100); w.u16(0);
      MATRIX.forEach((m) => w.u32(m));
      w.u32(isV ? t.width << 16 : 0); w.u32(isV ? t.height << 16 : 0);
    });
    const mdhd = fullBox('mdhd', 0, 0, (w) => { w.u32(0); w.u32(0); w.u32(t.timescale); w.u32(timing.total); w.u16(0x55c4); w.u16(0); });
    const hdlr = fullBox('hdlr', 0, 0, (w) => { w.u32(0); w.str(isV ? 'vide' : 'soun'); w.zeros(12); w.str(isV ? 'VideoHandler' : 'SoundHandler'); w.u8(0); });
    const xmhd = isV
      ? fullBox('vmhd', 0, 1, (w) => w.zeros(8))
      : fullBox('smhd', 0, 0, (w) => w.zeros(4));
    const dinf = box('dinf', fullBox('dref', 0, 0, (w) => w.u32(1), fullBox('url ', 0, 1)));

    let entry;
    if (isV) {
      const e = new W();
      e.zeros(6); e.u16(1); e.zeros(16); e.u16(t.width); e.u16(t.height);
      e.u32(0x00480000); e.u32(0x00480000); e.u32(0); e.u16(1);
      const name = new Uint8Array(32); const n = enc.encode('PocketCut'); name[0] = n.length; name.set(n, 1);
      e.bytes(name); e.u16(0x0018); e.u16(0xffff);
      entry = box('avc1', e.out(), box('avcC', t.desc || new Uint8Array()));
    } else {
      const e = new W();
      e.zeros(6); e.u16(1); e.zeros(8); e.u16(t.channels); e.u16(16); e.u16(0); e.u16(0); e.u32(t.sampleRate * 65536);
      if (t.codec === 'opus') {
        const d = new W();
        d.u8(0); d.u8(t.channels); d.u16(312); d.u32(t.sampleRate); d.u16(0); d.u8(0);
        entry = box('Opus', e.out(), box('dOps', d.out()));
      } else {
        const asc = t.desc && t.desc.length ? [...t.desc] : defaultASC(t.sampleRate, t.channels);
        entry = box('mp4a', e.out(), esdsBox(asc));
      }
    }
    const stsd = fullBox('stsd', 0, 0, (w) => w.u32(1), entry);

    // stts com run-length
    const runs = [];
    for (const d of timing.durs) {
      const last = runs[runs.length - 1];
      if (last && last[1] === d) last[0]++; else runs.push([1, d]);
    }
    const stts = fullBox('stts', 0, 0, (w) => { w.u32(runs.length); runs.forEach(([c, d]) => { w.u32(c); w.u32(d); }); });
    const boxes = [stsd, stts];
    if (timing.ctts.some((x) => x !== 0)) {
      boxes.push(fullBox('ctts', 1, 0, (w) => { w.u32(timing.ctts.length); timing.ctts.forEach((c) => { w.u32(1); w.i32(c); }); }));
    }
    if (isV) {
      const keys = t.samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
      boxes.push(fullBox('stss', 0, 0, (w) => { w.u32(keys.length); keys.forEach((k) => w.u32(k)); }));
    }
    boxes.push(fullBox('stsc', 0, 0, (w) => { w.u32(1); w.u32(1); w.u32(1); w.u32(1); }));
    boxes.push(fullBox('stsz', 0, 0, (w) => { w.u32(0); w.u32(t.samples.length); t.samples.forEach((s) => w.u32(s.data.length)); }));
    boxes.push(fullBox('stco', 0, 0, (w) => { w.u32(offsets.length); offsets.forEach((o) => w.u32(o)); }));
    const stbl = box('stbl', ...boxes);
    const minf = box('minf', xmhd, dinf, stbl);
    return box('trak', tkhd, box('mdia', mdhd, hdlr, minf));
  }

  /** Gera o arquivo final. */
  finalize() {
    const tracks = [];
    if (this.v && this.v.samples.length) tracks.push(['video', this.v]);
    if (this.a && this.a.samples.length) tracks.push(['audio', this.a]);
    if (!tracks.length) throw new Error('Nada para gravar');
    const movieTimescale = 1000;

    // ordem de gravação no mdat: intercalada por tempo
    const order = [];
    tracks.forEach(([, t], ti) => t.samples.forEach((s, si) => order.push({ ti, si, ts: s.ts })));
    order.sort((a, b) => a.ts - b.ts || a.ti - b.ti);

    const ftyp = box('ftyp', (() => { const w = new W(); w.str('isom'); w.u32(0x200); w.str('isomiso2avc1mp41'); return w; })());
    const timings = tracks.map(([, t]) => this._timing(t));

    const build = (offsetsPerTrack) => {
      const traks = tracks.map(([kind, t], i) => this._trak(t, i + 1, kind, offsetsPerTrack[i], timings[i], movieTimescale));
      const dur = Math.max(...tracks.map(([, t], i) => Math.round((timings[i].total * movieTimescale) / t.timescale)));
      const mvhd = fullBox('mvhd', 0, 0, (w) => {
        w.u32(0); w.u32(0); w.u32(movieTimescale); w.u32(dur);
        w.u32(0x00010000); w.u16(0x0100); w.zeros(10);
        MATRIX.forEach((m) => w.u32(m));
        w.zeros(24); w.u32(tracks.length + 1);
      });
      return box('moov', mvhd, ...traks);
    };

    // 1ª passada para saber o tamanho do moov (offsets de 32 bits têm tamanho fixo)
    const zero = tracks.map(([, t]) => t.samples.map(() => 0));
    const moovSize = build(zero).length;
    let mdatSize = 8;
    for (const o of order) mdatSize += tracks[o.ti][1].samples[o.si].data.length;
    if (ftyp.length + moovSize + mdatSize > 0xffffffff) throw new Error('Arquivo grande demais (>4 GB)');

    const offsets = tracks.map(([, t]) => new Array(t.samples.length));
    let pos = ftyp.length + moovSize + 8;
    for (const o of order) {
      offsets[o.ti][o.si] = pos;
      pos += tracks[o.ti][1].samples[o.si].data.length;
    }
    const moov = build(offsets);
    const parts = [ftyp, moov];
    const hdr = new W(); hdr.u32(mdatSize); hdr.str('mdat');
    parts.push(hdr.out());
    for (const o of order) parts.push(tracks[o.ti][1].samples[o.si].data);
    // libera memória das amostras
    tracks.forEach(([, t]) => { t.samples = []; });
    return new Blob(parts, { type: 'video/mp4' });
  }
}
