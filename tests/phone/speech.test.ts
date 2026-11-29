import { describe, expect, it, vi } from 'vitest';
import { createSarvamSpeech } from '../../server/phone/speech.ts';
import { pcmToWav } from '../../server/phone/audio.ts';
import type { PhoneConfiguration } from '../../server/phone/config.ts';

const config: PhoneConfiguration = {
  authId: 'test-account',
  authToken: 'test-vobiz-token',
  callerId: '+918001234567',
  publicUrl: 'https://phone.example',
  sessionSecret: 's'.repeat(32),
  allowedNumbers: new Set(['+919001234567']),
  sarvamApiKey: 'test-speech-key',
  sttModel: 'saaras:v4',
  ttsModel: 'bulbul:v4-flash',
  maxCallSeconds: 600,
  maxConcurrentCalls: 3,
};

describe('actual Sarvam request adapter with an injected HTTP transport', () => {
  it('uploads only recognized-audio input and language, with no expected instruction values', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          transcript: 'नागपुर के आठ पार्सल तीन बजे के बाद भेजूँगा।',
          language_code: 'hi-IN',
        }),
      ),
    );
    const provider = createSarvamSpeech(config, fetcher);
    const text = await provider.transcribe(
      Buffer.alloc(320),
      8000,
      'hi-IN',
      new AbortController().signal,
    );
    expect(text).toContain('आठ');
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.sarvam.ai/speech-to-text');
    expect(init!.headers).toEqual({ 'api-subscription-key': 'test-speech-key' });
    const form = init!.body as FormData;
    expect([...form.keys()].sort()).toEqual(['file', 'language_code', 'mode', 'model']);
    expect(form.get('mode')).toBe('transcribe');
    expect(form.get('model')).toBe('saaras:v4');
    const file = form.get('file') as Blob;
    const wav = Buffer.from(await file.arrayBuffer());
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(8000);
  });

  it('requests current TTS fields and strips a verified WAV container before playback', async () => {
    const pcm = Buffer.alloc(640, 1);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ audios: [pcmToWav(pcm, 8000).toString('base64')] })),
      );
    const provider = createSarvamSpeech(config, fetcher);
    const result = await provider.synthesize('आप क्या करेंगे?', 'hi-IN', new AbortController().signal);
    expect(result).toEqual({ pcm, sampleRate: 8000 });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.sarvam.ai/text-to-speech');
    expect(JSON.parse(init!.body as string)).toEqual({
      text: 'आप क्या करेंगे?',
      language_code: 'hi-IN',
      model: 'bulbul:v4-flash',
      speech_sample_rate: 8000,
      output_audio_codec: 'wav',
    });
  });

  it('does not disguise provider rejection, invented audio, or an oversized transcript as success', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('secret upstream details', { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ audios: [Buffer.from('not WAV').toString('base64')] })),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ transcript: 'x'.repeat(6001) })));
    const provider = createSarvamSpeech(config, fetcher);
    const signal = new AbortController().signal;
    await expect(provider.transcribe(Buffer.alloc(320), 8000, 'en-IN', signal)).rejects.toThrow(
      'HTTP 401',
    );
    await expect(provider.synthesize('Hello', 'en-IN', signal)).rejects.toThrow('WAV');
    await expect(provider.transcribe(Buffer.alloc(320), 8000, 'en-IN', signal)).rejects.toThrow(
      'invalid transcript',
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('passes cancellation through to the in-flight provider request', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')), {
            once: true,
          });
        }),
    );
    const provider = createSarvamSpeech(config, fetcher);
    const controller = new AbortController();
    const result = provider.transcribe(Buffer.alloc(320), 8000, 'mr-IN', controller.signal);
    controller.abort();
    await expect(result).rejects.toThrow('Aborted');
    expect(fetcher.mock.calls[0][1]!.signal!.aborted).toBe(true);
  });
});
