import { describe, expect, it } from 'vitest';
import {
  decodeInboundAudio,
  decodeMuLaw,
  inboundFormat,
  pcmToWav,
  UtteranceDetector,
  wavToPcm,
} from '../../server/phone/audio.ts';

function frame(value: number, sampleRate = 8000): Buffer {
  const pcm = Buffer.alloc((sampleRate * 2) / 50);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(value, i);
  return pcm;
}

describe('phone audio boundaries', () => {
  it('decodes standard G.711 silence and signed extreme values', () => {
    const pcm = decodeMuLaw(Buffer.from([0xff, 0x7f, 0x00, 0x80]));
    expect([0, 2, 4, 6].map((offset) => pcm.readInt16LE(offset))).toEqual([0, 0, -32124, 32124]);
  });

  it('uses negotiated inbound network byte order and refuses unsupported sample rates', () => {
    const pcm = decodeInboundAudio(Buffer.from([0x12, 0x34, 0xfe, 0xdc]).toString('base64'), {
      encoding: 'audio/x-l16',
      sampleRate: 16000,
    });
    expect(pcm.readInt16LE(0)).toBe(0x1234);
    expect(pcm.readInt16LE(2)).toBe(-292);
    expect(() => inboundFormat({ encoding: 'audio/x-l16', sampleRate: 24000 })).toThrow();
    expect(() => inboundFormat({ encoding: 'audio/x-mulaw', sampleRate: 16000 })).toThrow();
    expect(() =>
      decodeInboundAudio('not audio!', { encoding: 'audio/x-mulaw', sampleRate: 8000 }),
    ).toThrow();
    expect(() =>
      decodeInboundAudio(Buffer.alloc(1601).toString('base64'), {
        encoding: 'audio/x-mulaw',
        sampleRate: 8000,
      }),
    ).toThrow();
  });

  it('wraps STT audio honestly and parses WAV chunks beyond a fixed 44-byte header', () => {
    const pcm = frame(2000);
    const base = pcmToWav(pcm, 8000);
    const junk = Buffer.from('4a554e4b0400000061626364', 'hex');
    const wav = Buffer.concat([base.subarray(0, 36), junk, base.subarray(36)]);
    wav.writeUInt32LE(wav.length - 8, 4);
    expect(wavToPcm(wav).pcm).toEqual(pcm);
    expect(wavToPcm(wav).sampleRate).toBe(8000);
    expect(base.readUInt32LE(24)).toBe(8000);
  });

  it('rejects mismatched rates, stereo, truncated and container-free TTS', () => {
    expect(() => wavToPcm(pcmToWav(frame(100, 16000), 16000))).toThrow(/mono PCM16/);
    const stereo = pcmToWav(frame(100), 8000);
    stereo.writeUInt16LE(2, 22);
    expect(() => wavToPcm(stereo)).toThrow(/mono PCM16/);
    expect(() => wavToPcm(stereo.subarray(0, stereo.length - 4))).toThrow();
    expect(() => wavToPcm(frame(0))).toThrow();
  });
});

describe('bounded phone utterances', () => {
  it('ignores silence, preserves preroll and ends after a pause', () => {
    const vad = new UtteranceDetector(8000);
    for (let i = 0; i < 30; i++) expect(vad.push(frame(0)).started).toBe(false);
    let starts = 0;
    for (let i = 0; i < 10; i++) starts += Number(vad.push(frame(3000)).started);
    let result: Buffer | undefined;
    for (let i = 0; i < 35; i++) result ??= vad.push(frame(0)).utterance;
    expect(starts).toBe(1);
    expect(result).toBeDefined();
    expect(result!.length).toBeLessThanOrEqual(8000 * 2 * 1.2);
    expect(vad.finish()).toBeUndefined();
  });

  it('permits explicit end-of-turn but rejects a short click', () => {
    const vad = new UtteranceDetector(8000);
    vad.push(frame(20000));
    expect(vad.finish()).toBeUndefined();
    for (let i = 0; i < 10; i++) vad.push(frame(2000));
    expect(vad.finish()).toBeDefined();
  });

  it('discards overlong audio entirely and drains until silence instead of submitting a fragment', () => {
    const vad = new UtteranceDetector(8000);
    let overflows = 0;
    let submitted = 0;
    for (let i = 0; i < 1400; i++) {
      const result = vad.push(frame(2000));
      overflows += Number(result.overflow);
      submitted += Number(!!result.utterance);
    }
    expect(overflows).toBe(1);
    expect(submitted).toBe(0);
    expect(vad.finish()).toBeUndefined();
    for (let i = 0; i < 35; i++) vad.push(frame(0));
    for (let i = 0; i < 10; i++) vad.push(frame(2000));
    expect(vad.finish()).toBeDefined();
  });
});
