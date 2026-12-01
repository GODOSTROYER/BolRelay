import { describe, expect, it, vi } from 'vitest';
import {
  createGnaniSpeech,
  createPhoneSpeech,
  createSarvamSpeech,
} from '../../server/phone/speech.ts';
import { pcmToWav } from '../../server/phone/audio.ts';
import type { PhoneConfiguration } from '../../server/phone/config.ts';

const config: PhoneConfiguration = {
  authId: 'test-account',
  authToken: 'test-vobiz-token',
  callerId: '+918001234567',
  publicUrl: 'https://phone.example',
  sessionSecret: 's'.repeat(32),
  allowedNumbers: new Set(['+919001234567']),
  speechProvider: 'sarvam',
  sarvamApiKey: 'test-speech-key',
  gnaniApiKey: 'test-gnani-key',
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

describe('Gnani REST adapter with injected provider responses', () => {
  it.each([8000, 16000])(
    'uploads %i Hz WAV with the selected language and no plan hints',
    async (sampleRate) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(JSON.stringify({ success: true, transcript: '  आठ पार्सल पाठवीन.  ' })),
        );
      const provider = createGnaniSpeech(config, fetcher);
      expect(
        await provider.transcribe(
          Buffer.alloc(320),
          sampleRate,
          'mr-IN',
          new AbortController().signal,
        ),
      ).toBe('आठ पार्सल पाठवीन.');
      const [url, init] = fetcher.mock.calls[0];
      expect(url).toBe('https://api.vachana.ai/stt/v3');
      expect(init!.headers).toEqual({ 'X-API-Key-ID': 'test-gnani-key' });
      expect(init!.redirect).toBe('error');
      const form = init!.body as FormData;
      expect([...form.keys()].sort()).toEqual(['audio_file', 'format', 'language_code', 'model']);
      expect(form.get('model')).toBe('prisma-v3.0');
      expect(form.get('format')).toBe('transcribe');
      expect(form.get('language_code')).toBe('mr-IN');
      const wav = Buffer.from(await (form.get('audio_file') as Blob).arrayBuffer());
      expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
      expect(wav.readUInt32LE(24)).toBe(sampleRate);
    },
  );

  it.each(['en-IN', 'hi-IN', 'mr-IN'] as const)(
    'decodes binary WAV and explicitly routes %s speech',
    async (language) => {
      const pcm = Buffer.alloc(640, 1);
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(new Uint8Array(pcmToWav(pcm, 8000)), {
            headers: { 'Content-Type': 'audio/wav' },
          }),
        );
      const provider = createGnaniSpeech(config, fetcher);
      expect(await provider.synthesize('Hello', language, new AbortController().signal)).toEqual({
        pcm,
        sampleRate: 8000,
      });
      const [url, init] = fetcher.mock.calls[0];
      expect(url).toBe('https://api.vachana.ai/api/v1/tts/inference');
      expect(init!.headers).toEqual({
        'X-API-Key-ID': 'test-gnani-key',
        'Content-Type': 'application/json',
      });
      expect(JSON.parse(init!.body as string)).toEqual({
        text: 'Hello',
        model: 'timbre-v3.0',
        voice: 'Sunaina',
        language,
        speed: 1,
        audio_config: {
          sample_rate: 8000,
          num_channels: 1,
          sample_width: 2,
          encoding: 'linear_pcm',
          container: 'wav',
        },
      });
    },
  );

  it.each([
    { success: false, transcript: 'must not become a worker reply' },
    { success: true, transcript: { text: 'wrong type' } },
    { success: true, transcript: 'x'.repeat(6001) },
  ])('rejects unsuccessful or malformed transcription responses', async (body) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body)));
    await expect(
      createGnaniSpeech(config, fetcher).transcribe(
        Buffer.alloc(320),
        8000,
        'hi-IN',
        new AbortController().signal,
      ),
    ).rejects.toThrow('invalid transcript');
  });

  it('rejects JSON audio and a WAV with the wrong sample rate', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ audios: ['not the Gnani contract'] })))
      .mockResolvedValueOnce(new Response(new Uint8Array(pcmToWav(Buffer.alloc(640), 16000))));
    const provider = createGnaniSpeech(config, fetcher);
    const signal = new AbortController().signal;
    await expect(provider.synthesize('Hello', 'en-IN', signal)).rejects.toThrow('WAV');
    await expect(provider.synthesize('Hello', 'en-IN', signal)).rejects.toThrow('sample rate');
  });

  it('bounds binary response reads and cancels an oversized stream', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(4_000_001));
      },
      cancel,
    });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream));
    await expect(
      createGnaniSpeech(config, fetcher).synthesize('Hello', 'en-IN', new AbortController().signal),
    ).rejects.toThrow('too large');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['transcribe', 'synthesize'] as const)(
    'cancels an in-flight %s request',
    async (method) => {
      const fetcher = vi.fn<typeof fetch>().mockImplementation(
        async (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')), {
              once: true,
            });
          }),
      );
      const provider = createGnaniSpeech(config, fetcher);
      const controller = new AbortController();
      const pending =
        method === 'transcribe'
          ? provider.transcribe(Buffer.alloc(320), 8000, 'hi-IN', controller.signal)
          : provider.synthesize('Hello', 'en-IN', controller.signal);
      controller.abort();
      await expect(pending).rejects.toThrow('Aborted');
      expect(fetcher.mock.calls[0][1]!.signal!.aborted).toBe(true);
    },
  );

  it('does not start a request for an already-cancelled turn', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const controller = new AbortController();
    controller.abort();
    await expect(
      createGnaniSpeech(config, fetcher).synthesize('Hello', 'en-IN', controller.signal),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('explicit speech provider selection', () => {
  it.each(['sarvam', 'gnani'] as const)(
    'uses only %s for STT and TTS when both keys exist',
    async (speechProvider) => {
      const pcm = Buffer.alloc(320);
      const wav = pcmToWav(pcm, 8000);
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ success: true, transcript: 'eight parcels' })),
        )
        .mockResolvedValueOnce(
          speechProvider === 'gnani'
            ? new Response(new Uint8Array(wav))
            : new Response(JSON.stringify({ audios: [wav.toString('base64')] })),
        );
      const provider = createPhoneSpeech({ ...config, speechProvider }, fetcher);
      const signal = new AbortController().signal;
      expect(await provider.transcribe(pcm, 8000, 'en-IN', signal)).toBe('eight parcels');
      expect(await provider.synthesize('Hello', 'en-IN', signal)).toEqual({
        pcm,
        sampleRate: 8000,
      });
      const origin =
        speechProvider === 'gnani' ? 'https://api.vachana.ai' : 'https://api.sarvam.ai';
      expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).origin)).toEqual([
        origin,
        origin,
      ]);
      const sent = JSON.stringify(fetcher.mock.calls.map(([, init]) => init!.headers));
      expect(sent).not.toContain(
        speechProvider === 'gnani' ? config.sarvamApiKey : config.gnaniApiKey,
      );
    },
  );

  it('surfaces a selected-provider error without exposing its body or calling the other provider', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('private upstream details', { status: 429 }));
    const provider = createPhoneSpeech({ ...config, speechProvider: 'gnani' }, fetcher);
    await expect(
      provider.synthesize('Hello', 'en-IN', new AbortController().signal),
    ).rejects.toThrow('Speech service could not complete the request (HTTP 429).');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][0]).toBe('https://api.vachana.ai/api/v1/tts/inference');
  });

  it('requires the selected key before any network request', () => {
    const fetcher = vi.fn<typeof fetch>();
    expect(() =>
      createPhoneSpeech({ ...config, speechProvider: 'gnani', gnaniApiKey: '' }, fetcher),
    ).toThrow('GNANI_API_KEY');
    expect(() => createPhoneSpeech({ ...config, sarvamApiKey: '' }, fetcher)).toThrow(
      'SARVAM_API_KEY',
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});
