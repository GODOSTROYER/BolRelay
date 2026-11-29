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
