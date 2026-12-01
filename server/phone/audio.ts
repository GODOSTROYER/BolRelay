export interface InboundAudioFormat {
  encoding: 'audio/x-mulaw' | 'audio/x-l16';
  sampleRate: 8000 | 16000;
}

export function inboundFormat(value: unknown): InboundAudioFormat {
  if (!value || typeof value !== 'object') throw new Error('Missing inbound audio format.');
  const format = value as Record<string, unknown>;
  if (
    (format.encoding === 'audio/x-mulaw' && format.sampleRate === 8000) ||
    (format.encoding === 'audio/x-l16' &&
      (format.sampleRate === 8000 || format.sampleRate === 16000))
  )
    return { encoding: format.encoding, sampleRate: format.sampleRate };
  throw new Error('Unsupported inbound audio format.');
}

export function decodeBase64(value: unknown, maximum: number): Buffer {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > Math.ceil(maximum / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  )
    throw new Error('Invalid audio payload.');
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.length > maximum) throw new Error('Invalid audio size.');
  return bytes;
}

/** G.711 μ-law to signed little-endian PCM16. The original bytes are never modified. */
export function decodeMuLaw(bytes: Buffer): Buffer {
  const pcm = Buffer.allocUnsafe(bytes.length * 2);
  for (let i = 0; i < bytes.length; i++) {
    const value = ~bytes[i] & 255;
    const magnitude = (((value & 15) << 3) + 132) << ((value >> 4) & 7);
    pcm.writeInt16LE(value & 128 ? 132 - magnitude : magnitude - 132, i * 2);
  }
  return pcm;
}

/** Vobiz inbound L16 is network byte order; internal and outbound PCM16 are little-endian. */
export function decodeInboundAudio(payload: unknown, format: InboundAudioFormat): Buffer {
  // Actual frames are 20 ms. Accommodate modest coalescing, but cap any one packet at 200 ms.
  const bytesPerSample = format.encoding === 'audio/x-mulaw' ? 1 : 2;
  const bytes = decodeBase64(payload, (format.sampleRate * bytesPerSample) / 5);
  if (format.encoding === 'audio/x-mulaw') return decodeMuLaw(bytes);
  if (bytes.length % 2) throw new Error('Incomplete L16 sample.');
  return Buffer.from(bytes).swap16();
}

export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  if (
    ![8000, 16000].includes(sampleRate) ||
    !pcm.length ||
    pcm.length % 2 ||
    pcm.length > sampleRate * 2 * 25
  )
    throw new Error('Invalid transcription audio.');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Parse RIFF chunks instead of assuming every WAV has a 44-byte header. No format guessing. */
export function wavToPcm(wav: Buffer, expectedRate = 8000): { pcm: Buffer; sampleRate: number } {
  if (
    wav.length < 44 ||
    wav.length > 4_000_000 ||
    wav.toString('ascii', 0, 4) !== 'RIFF' ||
    wav.toString('ascii', 8, 12) !== 'WAVE' ||
    wav.readUInt32LE(4) + 8 !== wav.length
  )
    throw new Error('TTS did not return a valid WAV container.');
  let formatFound = false;
  let audio: Buffer | undefined;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const name = wav.toString('ascii', offset, offset + 4);
    const length = wav.readUInt32LE(offset + 4);
    const end = offset + 8 + length;
    if (end > wav.length) throw new Error('Truncated WAV chunk.');
    if (name === 'fmt ') {
      if (
        formatFound ||
        length < 16 ||
        wav.readUInt16LE(offset + 8) !== 1 ||
        wav.readUInt16LE(offset + 10) !== 1 ||
        wav.readUInt32LE(offset + 12) !== expectedRate ||
        wav.readUInt32LE(offset + 16) !== expectedRate * 2 ||
        wav.readUInt16LE(offset + 20) !== 2 ||
        wav.readUInt16LE(offset + 22) !== 16
      )
        throw new Error('TTS audio must be mono PCM16 at the requested sample rate.');
      formatFound = true;
    } else if (name === 'data') {
      if (audio || !length || length % 2 || length > expectedRate * 2 * 90)
        throw new Error('Invalid TTS data length.');
      audio = Buffer.from(wav.subarray(offset + 8, end));
    }
    offset = end + (length % 2);
  }
  if (!formatFound || !audio) throw new Error('Missing WAV format or data.');
  return { pcm: audio, sampleRate: expectedRate };
}

export interface VadResult {
  started: boolean;
  utterance?: Buffer;
  overflow: boolean;
}

/**
 * Small energy-based endpointer, not a claimed neural VAD. Holds at most one 20-second
 * utterance and a 200-ms preroll. Overlong speech is discarded in full, never truncated
 * into a potentially misleading handover. A pause or # can end a turn.
 */
export class UtteranceDetector {
  private chunks: Buffer[] = [];
  private preroll: Buffer[] = [];
  private prerollBytes = 0;
  private audioBytes = 0;
  private onsetMs = 0;
  private speechMs = 0;
  private silenceMs = 0;
  private active = false;
  private draining = false;
  constructor(
    readonly sampleRate: number,
    private readonly threshold = 650,
  ) {}

  push(pcm: Buffer): VadResult {
    if (pcm.length % 2) throw new Error('Incomplete PCM sample.');
    const duration = (pcm.length / (this.sampleRate * 2)) * 1000;
    let squares = 0;
    for (let offset = 0; offset < pcm.length; offset += 2) squares += pcm.readInt16LE(offset) ** 2;
    const voiced = pcm.length > 0 && Math.sqrt(squares / (pcm.length / 2)) >= this.threshold;
    this.silenceMs = voiced ? 0 : this.silenceMs + duration;
    if (this.draining) {
      if (this.silenceMs >= 650) this.reset();
      return { started: false, overflow: false };
    }
    if (!this.active) {
      this.preroll.push(Buffer.from(pcm));
      this.prerollBytes += pcm.length;
      while (this.prerollBytes > this.sampleRate * 2 * 0.2 && this.preroll.length > 1)
        this.prerollBytes -= this.preroll.shift()!.length;
      this.onsetMs = voiced ? this.onsetMs + duration : 0;
      if (this.onsetMs < 60) return { started: false, overflow: false };
      this.active = true;
      this.chunks = this.preroll;
      this.audioBytes = this.prerollBytes;
      this.preroll = [];
      this.prerollBytes = 0;
      this.speechMs = this.onsetMs;
      return { started: true, overflow: false };
    }
    this.chunks.push(Buffer.from(pcm));
    this.audioBytes += pcm.length;
    if (voiced) this.speechMs += duration;
    if (this.audioBytes >= this.sampleRate * 2 * 20) {
      this.reset();
      this.draining = true;
      return { started: false, overflow: true };
    }
    if (this.silenceMs >= 650) return { started: false, overflow: false, utterance: this.finish() };
    return { started: false, overflow: false };
  }

  finish(): Buffer | undefined {
    const result =
      this.active && this.speechMs >= 120 ? Buffer.concat(this.chunks, this.audioBytes) : undefined;
    this.reset();
    return result;
  }
  reset(): void {
    this.chunks = [];
    this.preroll = [];
    this.prerollBytes = 0;
    this.audioBytes = 0;
    this.onsetMs = 0;
    this.speechMs = 0;
    this.silenceMs = 0;
    this.active = false;
    this.draining = false;
  }
}
