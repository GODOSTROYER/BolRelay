import { randomUUID } from 'node:crypto';
import type { WebSocket, RawData } from 'ws';
import {
  decodeInboundAudio,
  inboundFormat,
  UtteranceDetector,
  type InboundAudioFormat,
} from './audio.ts';
import type { SpeechProvider } from './speech.ts';
import type { PhoneTransportHost } from './live.ts';

const REPEAT_PROMPTS = {
  'en-IN':
    'I did not catch that. Please explain what you will do. Press hash when you finish, or pause.',
  'hi-IN': 'आपकी बात सुनाई नहीं दी। कृपया बताइए कि आप क्या करेंगे। बोलने के बाद रुकें या हैश दबाएँ।',
  'mr-IN': 'तुमचे बोलणे ऐकू आले नाही. तुम्ही काय करणार ते सांगा. बोलून झाल्यावर थांबा किंवा हॅश दाबा.',
};
const LENGTH_PROMPTS = {
  'en-IN':
    'That explanation was too long to check safely. Please explain the complete short plan in under twenty seconds.',
  'hi-IN': 'यह बात बहुत लंबी थी। कृपया पूरी छोटी योजना बीस सेकंड से कम समय में समझाएँ।',
  'mr-IN': 'हे स्पष्टीकरण खूप मोठे होते. कृपया संपूर्ण छोटी योजना वीस सेकंदांपेक्षा कमी वेळात सांगा.',
};

export interface MediaOptions {
  socket: WebSocket;
  sessionId: string;
  callId: string;
  host: PhoneTransportHost;
  speech: SpeechProvider;
  maxSeconds: number;
  onClose?: () => void;
}

/** One socket, one physical call, one cancellable speech generation at a time. */
export class PhoneMediaSession {
  private streamId: string | undefined;
  private format: InboundAudioFormat | undefined;
  private detector: UtteranceDetector | undefined;
  private closed = false;
  private generation = 0;
  private controller: AbortController | undefined;
  private utteranceVersion: number | undefined;
  private observedVersion: number;
  private sequence = -1;
  private playbackCheckpoint: string | undefined;
  private finishCheckpoint: string | undefined;
  private failure: string | undefined;
  private readonly startupTimer: ReturnType<typeof setTimeout>;
  private readonly lifetimeTimer: ReturnType<typeof setTimeout>;
  private playbackTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: MediaOptions) {
    this.observedVersion = options.host.getSession(options.sessionId)?.version ?? -1;
    this.startupTimer = setTimeout(() => this.fail('Vobiz did not start the audio stream.'), 8_000);
    this.lifetimeTimer = setTimeout(
      () => this.fail('The phone session reached its time limit.'),
      options.maxSeconds * 1000,
    );
    this.startupTimer.unref?.();
    this.lifetimeTimer.unref?.();
    options.socket.on('message', (data, binary) => this.message(data, binary));
    options.socket.on('close', () => this.cleanup());
    options.socket.on('error', () => this.fail('The phone audio connection failed.'));
  }

  private send(value: unknown): void {
    if (this.closed || this.options.socket.readyState !== 1) return;
    if (this.options.socket.bufferedAmount > 128 * 1024)
      throw new Error('Phone playback is backed up.');
    this.options.socket.send(JSON.stringify(value));
  }

  private message(data: RawData, binary: boolean): void {
    if (this.closed) return;
    try {
      const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
      if (binary || bytes.length > 32_768) throw new Error('Invalid stream message.');
      const event = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
      if (!event || typeof event !== 'object') throw new Error('Invalid stream message.');
      if (event.event === 'start') {
        this.start(event);
        return;
      }
      if (!this.streamId || !this.format || !this.detector)
        throw new Error('Audio arrived before stream start.');
      if (event.event === 'playedStream') {
        if (this.refreshVersion()) return;
        if (typeof event.name === 'string' && event.name === this.playbackCheckpoint) {
          clearTimeout(this.playbackTimer);
          this.playbackTimer = undefined;
          this.playbackCheckpoint = undefined;
          if (event.name === this.finishCheckpoint) this.stop();
        }
        return;
      }
      if (event.event === 'clearedAudio') return;
      if (event.event !== 'media' && event.event !== 'dtmf') return;
      if (event.streamId !== this.streamId) throw new Error('Mismatched audio stream.');
      if (event.sequenceNumber !== undefined) {
        const n = Number(event.sequenceNumber);
        if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid stream sequence.');
        if (n <= this.sequence) return;
        this.sequence = n;
      }
      if (this.refreshVersion()) return;
      if (event.event === 'dtmf') {
        const dtmf = event.dtmf as { track?: unknown; digit?: unknown } | undefined;
        if (dtmf?.track !== 'inbound') return;
        if (dtmf.digit === '#') {
          const audio = this.detector.finish();
          if (audio) void this.transcribe(audio);
        } else if (dtmf.digit === '*') {
          this.interrupt();
          this.detector.reset();
          const session = this.options.host.getSession(this.options.sessionId);
          if (session) void this.speak(session.currentPrompt, session.version, false);
        } else if (dtmf.digit === '0') this.stop();
        return;
      }
      const media = event.media as { track?: unknown; payload?: unknown } | undefined;
      if (!media || media.track !== 'inbound') return;
      const pcm = decodeInboundAudio(media.payload, this.format);
      const result = this.detector.push(pcm);
      if (result.started) {
        this.interrupt();
        this.utteranceVersion = this.options.host.getSession(this.options.sessionId)?.version;
      }
      if (result.overflow) {
        this.interrupt();
        this.utteranceVersion = undefined;
        const session = this.options.host.getSession(this.options.sessionId);
        if (session) void this.speak(LENGTH_PROMPTS[session.language], session.version, false);
      } else if (result.utterance) void this.transcribe(result.utterance);
    } catch {
      this.fail('The phone audio protocol could not be validated.');
    }
  }

  private start(event: Record<string, unknown>): void {
    if (this.streamId) throw new Error('Duplicate stream start.');
    const start = event.start as Record<string, unknown> | undefined;
    if (
      !start ||
      start.callId !== this.options.callId ||
      typeof start.streamId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,160}$/.test(start.streamId) ||
      !Array.isArray(start.tracks) ||
      start.tracks.length !== 1 ||
      start.tracks[0] !== 'inbound'
    )
      throw new Error('Invalid call binding.');
    this.format = inboundFormat(start.mediaFormat);
    this.streamId = start.streamId;
    this.detector = new UtteranceDetector(this.format.sampleRate);
    clearTimeout(this.startupTimer);
    const before = this.options.host.getSession(this.options.sessionId);
    if (!before || before.mode !== 'live') throw new Error('Phone session unavailable.');
    this.options.host.startCall(before.id, this.options.callId);
    // Starting a genuinely new physical call may advance the host's evidence epoch.
    const session = this.options.host.getSession(this.options.sessionId);
    if (!session || session.mode !== 'live') throw new Error('Phone session unavailable.');
    this.observedVersion = session.version;
    void this.speak(session.currentPrompt, session.version, false);
  }

  /** Instruction changes invalidate buffered and in-flight speech before any domain mutation. */
  private refreshVersion(): boolean {
    const session = this.options.host.getSession(this.options.sessionId);
    if (!session || session.mode !== 'live') {
      this.fail('This phone handover is no longer available.');
      return true;
    }
    if (session.version === this.observedVersion) return false;
    this.observedVersion = session.version;
    this.interrupt();
    this.detector?.reset();
    this.utteranceVersion = undefined;
    void this.speak(session.currentPrompt, session.version, false);
    return true;
  }

  private interrupt(): void {
    this.generation++;
    this.controller?.abort();
    this.controller = undefined;
    clearTimeout(this.playbackTimer);
    this.playbackTimer = undefined;
    this.playbackCheckpoint = undefined;
    this.finishCheckpoint = undefined;
    if (this.streamId && !this.closed) this.send({ event: 'clearAudio', streamId: this.streamId });
  }

  private async transcribe(pcm: Buffer): Promise<void> {
    const expectedVersion = this.utteranceVersion;
    this.utteranceVersion = undefined;
    const session = this.options.host.getSession(this.options.sessionId);
    if (!session || expectedVersion === undefined || session.version !== expectedVersion) {
      pcm.fill(0);
      this.refreshVersion();
      return;
    }
    const generation = this.generation;
    const controller = new AbortController();
    this.controller = controller;
    try {
      const text = await this.options.speech.transcribe(
        pcm,
        this.format!.sampleRate,
        session.language,
        controller.signal,
      );
      if (this.closed || controller.signal.aborted || generation !== this.generation) return;
      if (this.refreshVersion()) return;
      if (!text) {
        await this.speak(REPEAT_PROMPTS[session.language], expectedVersion, false);
        return;
      }
      // The host alone compares evidence and recognises an explicit confirmation.
      const result = await this.options.host.transcript(
        session.id,
        text,
        randomUUID(),
        expectedVersion,
        controller.signal,
      );
      if (this.closed || controller.signal.aborted || generation !== this.generation) return;
      if (this.refreshVersion()) return;
      const current = this.options.host.getSession(session.id);
      if (!current || result.version !== current.version) return;
      await this.speak(result.prompt, result.version, result.confirmed);
    } catch {
      if (!this.closed && !controller.signal.aborted && generation === this.generation) {
        if (!this.refreshVersion())
          this.fail(
            'Speech recognition or handover checking failed. The explanation was not confirmed.',
          );
      }
    } finally {
      pcm.fill(0);
    }
  }

  private async speak(text: string, version: number, finish: boolean): Promise<void> {
    const session = this.options.host.getSession(this.options.sessionId);
    if (!session || this.closed || session.version !== version) return;
    const generation = this.generation;
    const controller = new AbortController();
    this.controller = controller;
    let audio: Buffer | undefined;
    try {
      const generated = await this.options.speech.synthesize(
        text,
        session.language,
        controller.signal,
      );
      audio = generated.pcm;
      if (this.closed || controller.signal.aborted || generation !== this.generation) return;
      if (this.refreshVersion()) return;
      if (
        ![8000, 16000, 24000].includes(generated.sampleRate) ||
        !audio.length ||
        audio.length % 2 ||
        audio.length > generated.sampleRate * 2 * 90
      )
        throw new Error('Invalid speech output.');
      const chunkBytes = generated.sampleRate * 2 * 0.04;
      for (let offset = 0; offset < audio.length; offset += chunkBytes) {
        if (this.closed || controller.signal.aborted || generation !== this.generation) return;
        if (this.refreshVersion()) return;
        this.send({
          event: 'playAudio',
          streamId: this.streamId,
          media: {
            contentType: 'audio/x-l16',
            sampleRate: generated.sampleRate,
            payload: audio
              .subarray(offset, Math.min(offset + chunkBytes, audio.length))
              .toString('base64'),
          },
        });
        // No unbounded provider playback queue: send approximately in real time.
        await delay(40, controller.signal);
      }
      const checkpoint = `speech-${randomUUID()}`;
      this.playbackCheckpoint = checkpoint;
      this.finishCheckpoint = finish ? checkpoint : undefined;
      this.send({ event: 'checkpoint', streamId: this.streamId, name: checkpoint });
      this.playbackTimer = setTimeout(
        () => this.fail('The phone provider did not acknowledge audio playback.'),
        12_000,
      );
      this.playbackTimer.unref?.();
    } catch {
      if (!this.closed && !controller.signal.aborted && generation === this.generation)
        this.fail('Speech playback failed. Check the session before continuing the handover.');
    } finally {
      audio?.fill(0);
    }
  }

  private fail(reason: string): void {
    if (this.closed) return;
    this.failure = reason;
    this.stop();
  }

  stop(): void {
    if (this.closed) return;
    try {
      if (this.streamId) this.send({ event: 'stop', streamId: this.streamId });
    } catch {
      /* close regardless */
    }
    this.options.socket.close(1000, 'Phone session ended');
    this.cleanup();
  }

  private cleanup(): void {
    if (this.closed) return;
    this.closed = true;
    this.generation++;
    this.controller?.abort();
    this.detector?.reset();
    clearTimeout(this.startupTimer);
    clearTimeout(this.lifetimeTimer);
    clearTimeout(this.playbackTimer);
    this.options.host.callEnded(this.options.sessionId, this.failure);
    this.options.onClose?.();
  }
}

function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}
