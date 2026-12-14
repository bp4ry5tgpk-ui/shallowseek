/* ============================================================
   asr.js — record from the mic and hand DeepSeek a 16-bit PCM WAV.
   Safari's MediaRecorder produces mp4/aac, which the ASR endpoint
   does not accept, so we capture raw samples and encode WAV.
   ============================================================ */

const TARGET_RATE = 16000;

function merge(chunks, total) {
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function downsample(input, fromRate, toRate) {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const length = Math.round(input.length / ratio);
  const out = new Float32Array(length);
  let pos = 0;
  for (let i = 0; i < length; i++) {
    const start = Math.round(i * ratio);
    const end = Math.min(Math.round((i + 1) * ratio), input.length);
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = end > start ? sum / (end - start) : 0;
    pos = end;
  }
  return out;
}

/** Float32 [-1,1] mono → 16-bit PCM WAV blob. */
export function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([view], { type: 'audio/wav' });
}

export class VoiceRecorder {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.processor = null;
    this.sink = null;
    this.chunks = [];
    this.frames = 0;
    this.sampleRate = 0;
    this.startedAt = 0;
    this.recording = false;
  }

  get elapsed() {
    if (!this.startedAt) return 0;
    return (Date.now() - this.startedAt) / 1000;
  }

  async start() {
    if (this.recording) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('这个浏览器不支持录音');
    }

    // Create the AudioContext synchronously inside the tap gesture; iOS refuses
    // to resume a context that was created after an awaited permission prompt.
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch { /* resumed again after getUserMedia */ }
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      try { await ctx.close(); } catch { /* ignore */ }
      throw err;
    }

    if (ctx.state === 'suspended') await ctx.resume();

    let source;
    let processor;
    let sink;
    try {
      if (ctx.state === 'suspended') await ctx.resume();
      source = ctx.createMediaStreamSource(stream);
      processor = ctx.createScriptProcessor(4096, 1, 1);
      sink = ctx.createGain();
      sink.gain.value = 0;

      this.chunks = [];
      this.frames = 0;
      this.sampleRate = ctx.sampleRate;
      this.startedAt = Date.now();
      this.recording = true;

      processor.onaudioprocess = (event) => {
        if (!this.recording) return;
        const data = event.inputBuffer.getChannelData(0);
        this.chunks.push(new Float32Array(data));
        this.frames += data.length;
      };

      source.connect(processor);
      processor.connect(sink);
      sink.connect(ctx.destination);
    } catch (err) {
      this.recording = false;
      try { stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
      try { await ctx.close(); } catch { /* ignore */ }
      throw err;
    }

    this.ctx = ctx;
    this.stream = stream;
    this.source = source;
    this.processor = processor;
    this.sink = sink;
  }

  /** Discard the session without producing audio. */
  cancel() {
    this.recording = false;
    this._teardown();
    this.chunks = [];
    this.frames = 0;
    this.startedAt = 0;
  }

  /** Stop and return { blob, seconds }. */
  stop() {
    this.recording = false;
    const seconds = this.frames / (this.sampleRate || TARGET_RATE);
    const pcm = merge(this.chunks, this.frames);
    const mono = downsample(pcm, this.sampleRate || TARGET_RATE, TARGET_RATE);
    const blob = encodeWav(mono, TARGET_RATE);
    this._teardown();
    this.chunks = [];
    this.frames = 0;
    this.startedAt = 0;
    return { blob, seconds };
  }

  _teardown() {
    try { this.processor && (this.processor.onaudioprocess = null); } catch { /* ignore */ }
    try { this.source && this.source.disconnect(); } catch { /* ignore */ }
    try { this.processor && this.processor.disconnect(); } catch { /* ignore */ }
    try { this.sink && this.sink.disconnect(); } catch { /* ignore */ }
    try { this.stream && this.stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
    try { this.ctx && this.ctx.state !== 'closed' && this.ctx.close(); } catch { /* ignore */ }
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.processor = null;
    this.sink = null;
  }
}
