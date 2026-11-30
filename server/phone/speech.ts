import type { Language } from '../../src/domain/types.ts';
import type { PhoneConfiguration } from './config.ts';
import { decodeBase64, pcmToWav, wavToPcm } from './audio.ts';
import { readLimitedJson, type FetchLike } from './vobiz.ts';

export interface SpeechProvider {
  transcribe(
    pcm: Buffer,
    sampleRate: number,
    language: Language,
    signal: AbortSignal,
  ): Promise<string>;
  synthesize(
    text: string,
    language: Language,
    signal: AbortSignal,
  ): Promise<{ pcm: Buffer; sampleRate: number }>;
}

/** One explicit provider for both directions; a provider error never silently switches vendors. */
export function createPhoneSpeech(
  config: PhoneConfiguration,
  fetcher: FetchLike = fetch,
): SpeechProvider {
  switch (config.speechProvider) {
    case 'sarvam':
      if (!config.sarvamApiKey.trim()) throw new Error('SARVAM_API_KEY is required.');
      return createSarvamSpeech(config, fetcher);
    case 'gnani':
      if (!config.gnaniApiKey.trim()) throw new Error('GNANI_API_KEY is required.');
      return createGnaniSpeech(config, fetcher);
    default:
      throw new Error('BOLRELAY_PHONE_SPEECH_PROVIDER must be sarvam or gnani.');
  }
}

/** Real REST calls only. Test doubles are injected by tests; missing keys never yield fabricated speech. */
export function createSarvamSpeech(
  config: PhoneConfiguration,
  fetcher: FetchLike = fetch,
): SpeechProvider {
  const headers = { 'api-subscription-key': config.sarvamApiKey };
  async function request(
    path: string,
    init: RequestInit,
    signal: AbortSignal,
    maximum: number,
  ): Promise<unknown> {
    const response = await fetcher(`https://api.sarvam.ai/${path}`, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Speech service could not complete the request (HTTP ${response.status}).`);
    }
    return readLimitedJson(response, maximum);
  }
  return {
    async transcribe(pcm, sampleRate, language, signal) {
      const form = new FormData();
      const wav = pcmToWav(pcm, sampleRate);
      form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'utterance.wav');
      form.set('model', config.sttModel);
      form.set('mode', 'transcribe');
      form.set('language_code', language);
      const data = await request(
        'speech-to-text',
        { method: 'POST', headers, body: form },
        signal,
        64_000,
      );
      if (
        !data ||
        typeof data !== 'object' ||
        !('transcript' in data) ||
        typeof data.transcript !== 'string' ||
        data.transcript.length > 6_000
      )
        throw new Error('Speech service returned an invalid transcript.');
      return data.transcript.trim();
    },
    async synthesize(text, language, signal) {
      if (!text.trim() || text.length > 2500)
        throw new Error('The spoken prompt is outside the speech service limits.');
      const data = await request(
        'text-to-speech',
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            language_code: language,
            model: config.ttsModel,
            speech_sample_rate: 8000,
            output_audio_codec: 'wav',
            ...(config.ttsSpeaker ? { speaker: config.ttsSpeaker } : {}),
          }),
        },
        signal,
        5_500_000,
      );
      if (
        !data ||
        typeof data !== 'object' ||
        !('audios' in data) ||
        !Array.isArray(data.audios) ||
        data.audios.length !== 1
      )
        throw new Error('Speech service returned an invalid audio response.');
      return wavToPcm(decodeBase64(data.audios[0], 4_000_000), 8000);
    },
  };
}

/**
 * Gnani Prisma v3.0 / Timbre v3.0 REST contracts:
 * https://docs.gnani.ai/api/STT/speech-to-text
 * https://docs.gnani.ai/api/TTS/tts-inference
 * TTS returns a binary WAV, unlike Sarvam's JSON/base64 response.
 */
export function createGnaniSpeech(
  config: PhoneConfiguration,
  fetcher: FetchLike = fetch,
): SpeechProvider {
  const headers = { 'X-API-Key-ID': config.gnaniApiKey };
  async function request(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    signal.throwIfAborted();
    const response = await fetcher(`https://api.vachana.ai/${path}`, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Speech service could not complete the request (HTTP ${response.status}).`);
    }
    return response;
  }
  return {
    async transcribe(pcm, sampleRate, language, signal) {
      const form = new FormData();
      const wav = pcmToWav(pcm, sampleRate);
      form.set(
        'audio_file',
        new Blob([new Uint8Array(wav)], { type: 'audio/wav' }),
        'utterance.wav',
      );
      form.set('model', 'prisma-v3.0');
      form.set('language_code', language);
      form.set('format', 'transcribe');
      // Never bias recognition with the expected plan or replace the worker's recognized words.
      const response = await request('stt/v3', { method: 'POST', headers, body: form }, signal);
      const data = await readLimitedJson(response, 64_000);
      if (
        !data ||
        typeof data !== 'object' ||
        !('success' in data) ||
        data.success !== true ||
        !('transcript' in data) ||
        typeof data.transcript !== 'string' ||
        data.transcript.length > 6_000
      )
        throw new Error('Speech service returned an invalid transcript.');
      return data.transcript.trim();
    },
    async synthesize(text, language, signal) {
      if (!text.trim() || text.length > 2500)
        throw new Error('The spoken prompt is outside the speech service limits.');
      const response = await request(
        'api/v1/tts/inference',
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            model: 'timbre-v3.0',
            voice: 'Sunaina',
            language,
            speed: 1.0,
            audio_config: {
              sample_rate: 8000,
              num_channels: 1,
              sample_width: 2,
              encoding: 'linear_pcm',
              container: 'wav',
            },
          }),
        },
        signal,
      );
      if (!response.body) throw new Error('Speech service returned no audio.');
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.length;
          if (total > 4_000_000) throw new Error('Speech service audio response too large.');
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      return wavToPcm(Buffer.concat(chunks), 8000);
    },
  };
}
