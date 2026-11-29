import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhoneMediaSession } from '../../server/phone/media.ts';
import type { PhoneTransportHost } from '../../server/phone/live.ts';
import type { SpeechProvider } from '../../server/phone/speech.ts';

class TestSocket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  sent: Record<string, unknown>[] = [];
  send(raw: string) {
    this.sent.push(JSON.parse(raw));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
  receive(event: unknown) {
    this.emit('message', Buffer.from(JSON.stringify(event)), false);
  }
}

let participants: PhoneMediaSession[];
beforeEach(() => {
  vi.useFakeTimers();
  participants = [];
});
afterEach(() => {
  for (const p of participants) p.stop();
  vi.useRealTimers();
});

function setup(speechOverrides: Partial<SpeechProvider> = {}, confirmed = false) {
  const socket = new TestSocket();
  const state = {
    id: 'phone-session',
    mode: 'live' as const,
    version: 1,
    language: 'en-IN' as const,
    currentPrompt: 'Explain what you will do.',
    status: 'connected',
  };
  const host: PhoneTransportHost = {
    getSession: vi.fn(() => state),
    startCall: vi.fn(),
    callEnded: vi.fn(),
    transcript: vi.fn(async () => ({
      prompt: 'Please continue.',
      version: state.version,
      confirmed,
    })),
  };
  const speech: SpeechProvider = {
    transcribe: vi.fn(async () => 'I will send eight Nagpur parcels after 3 PM.'),
    synthesize: vi.fn(async () => ({ pcm: Buffer.alloc(640), sampleRate: 8000 })),
    ...speechOverrides,
  };
  const participant = new PhoneMediaSession({
    socket: socket as unknown as WebSocket,
    sessionId: state.id,
    callId: 'physical-call',
    host,
    speech,
    maxSeconds: 120,
  });
  participants.push(participant);
  socket.receive({
    event: 'start',
    sequenceNumber: 0,
    start: {
      callId: 'physical-call',
      streamId: 'stream-1',
      tracks: ['inbound'],
      mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000 },
    },
  });
  let sequence = 0;
  function frame(voiced: boolean) {
    socket.receive({
      event: 'media',
      sequenceNumber: ++sequence,
      streamId: 'stream-1',
      media: { track: 'inbound', payload: Buffer.alloc(160, voiced ? 0 : 255).toString('base64') },
    });
  }
  function utterance() {
    for (let i = 0; i < 10; i++) frame(true);
    for (let i = 0; i < 35; i++) frame(false);
  }
  function played() {
    const checkpoint = socket.sent.filter((e) => e.event === 'checkpoint').at(-1);
    if (checkpoint) socket.receive({ event: 'playedStream', name: checkpoint.name });
  }
  return { socket, state, host, speech, participant, frame, utterance, played };
}

describe('phone media and domain boundary', () => {
  it('uses the new host epoch and prompt after starting a genuinely new physical call', async () => {
    const socket = new TestSocket();
    const state = {
      id: 'phone-session',
      mode: 'live' as const,
      version: 1,
      language: 'en-IN' as const,
      currentPrompt: 'Old prompt.',
      status: 'ready',
    };
    const synthesize = vi.fn<SpeechProvider['synthesize']>(async () => ({
      pcm: Buffer.alloc(640),
      sampleRate: 8000,
    }));
    const participant = new PhoneMediaSession({
      socket: socket as unknown as WebSocket,
      sessionId: state.id,
      callId: 'new-call',
      maxSeconds: 120,
      host: {
        getSession: () => ({ ...state }),
        startCall: () => {
          state.version++;
          state.currentPrompt = 'New call prompt.';
        },
        transcript: vi.fn(),
        callEnded: vi.fn(),
      },
      speech: { transcribe: vi.fn(), synthesize },
    });
    participants.push(participant);
    socket.receive({
      event: 'start',
      start: {
        callId: 'new-call',
        streamId: 'stream-1',
        tracks: ['inbound'],
        mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000 },
      },
    });
    await vi.advanceTimersByTimeAsync(80);
    expect(synthesize).toHaveBeenCalledWith('New call prompt.', 'en-IN', expect.any(AbortSignal));
    expect(socket.sent.some((e) => e.event === 'playAudio')).toBe(true);
  });

  it('binds the physical call, transcribes original audio, and sends versioned text only to the host', async () => {
    const f = setup();
    await vi.advanceTimersByTimeAsync(80);
    f.played();
    f.utterance();
    await vi.advanceTimersByTimeAsync(80);
    expect(f.host.startCall).toHaveBeenCalledWith('phone-session', 'physical-call');
    expect(f.speech.transcribe).toHaveBeenCalledOnce();
    expect(f.host.transcript).toHaveBeenCalledWith(
      'phone-session',
      'I will send eight Nagpur parcels after 3 PM.',
      expect.any(String),
      1,
      expect.any(AbortSignal),
    );
    const packets = f.socket.sent.filter((e) => e.event === 'playAudio');
    expect(packets.length).toBeGreaterThan(0);
    expect(packets[0]).toMatchObject({
      streamId: 'stream-1',
      media: { contentType: 'audio/x-l16', sampleRate: 8000 },
    });
  });

  it('cancels late TTS and clears provider playback on caller barge-in', async () => {
    let resolve!: (value: { pcm: Buffer; sampleRate: number }) => void;
    const synthesize = vi.fn<SpeechProvider['synthesize']>().mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const f = setup({ synthesize });
    for (let i = 0; i < 5; i++) f.frame(true);
    expect(synthesize.mock.calls[0][2].aborted).toBe(true);
    resolve({ pcm: Buffer.alloc(640), sampleRate: 8000 });
    await vi.advanceTimersByTimeAsync(80);
    expect(f.socket.sent.some((e) => e.event === 'clearAudio')).toBe(true);
    expect(f.socket.sent.some((e) => e.event === 'playAudio')).toBe(false);
  });

  it('rejects late STT after an instruction revision and speaks the current prompt', async () => {
    let resolve!: (text: string) => void;
    const transcribe = vi.fn<SpeechProvider['transcribe']>().mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const f = setup({ transcribe });
    await vi.advanceTimersByTimeAsync(80);
    f.played();
    f.utterance();
    f.state.version = 2;
    f.state.currentPrompt = 'Instructions changed. Explain the new plan.';
    f.frame(false);
    resolve('I will send eight Nagpur parcels after 3 PM.');
    await vi.advanceTimersByTimeAsync(80);
    expect(transcribe.mock.calls[0][3].aborted).toBe(true);
    expect(f.host.transcript).not.toHaveBeenCalled();
    expect(f.speech.synthesize).toHaveBeenCalledWith(
      f.state.currentPrompt,
      'en-IN',
      expect.any(AbortSignal),
    );
  });

  it('cleans up on socket close and cannot submit an in-flight recognition result afterwards', async () => {
    let resolve!: (text: string) => void;
    const transcribe = vi.fn<SpeechProvider['transcribe']>().mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const f = setup({ transcribe });
    await vi.advanceTimersByTimeAsync(80);
    f.played();
    f.utterance();
    f.socket.close();
    resolve('confirm handover');
    await vi.advanceTimersByTimeAsync(80);
    expect(f.host.transcript).not.toHaveBeenCalled();
    expect(f.host.callEnded).toHaveBeenCalledOnce();
    expect(transcribe.mock.calls[0][3].aborted).toBe(true);
  });

  it('propagates barge-in cancellation into asynchronous host interpretation', async () => {
    const f = setup();
    let resolve!: (result: { prompt: string; version: number; confirmed: boolean }) => void;
    vi.mocked(f.host.transcript).mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    await vi.advanceTimersByTimeAsync(80);
    f.played();
    f.utterance();
    await vi.advanceTimersByTimeAsync(1);
    const signal = vi.mocked(f.host.transcript).mock.calls[0][4]!;
    expect(signal.aborted).toBe(false);
    for (let i = 0; i < 5; i++) f.frame(true);
    expect(signal.aborted).toBe(true);
    resolve({ prompt: 'This old result must not be spoken.', version: 1, confirmed: true });
    await vi.advanceTimersByTimeAsync(80);
    expect(f.speech.synthesize).not.toHaveBeenCalledWith(
      'This old result must not be spoken.',
      'en-IN',
      expect.anything(),
    );
    expect(f.socket.sent.some((e) => e.event === 'stop')).toBe(false);
  });

  it('ends a confirmed call only after actual playback acknowledgment', async () => {
    const f = setup({}, true);
    await vi.advanceTimersByTimeAsync(80);
    f.played();
    f.utterance();
    await vi.advanceTimersByTimeAsync(80);
    expect(f.socket.sent.some((e) => e.event === 'stop')).toBe(false);
    f.played();
    expect(f.socket.sent.some((e) => e.event === 'stop')).toBe(true);
    expect(f.host.callEnded).toHaveBeenCalledOnce();
  });

  it('accepts # as end-of-turn without turning a keypress into confirmation', async () => {
    const f = setup();
    await vi.advanceTimersByTimeAsync(80);
    f.played();
    for (let i = 0; i < 10; i++) f.frame(true);
    f.socket.receive({
      event: 'dtmf',
      streamId: 'stream-1',
      dtmf: { track: 'inbound', digit: '#' },
    });
    await vi.advanceTimersByTimeAsync(80);
    expect(f.host.transcript).toHaveBeenCalledOnce();
    expect(f.socket.sent.some((e) => e.event === 'stop')).toBe(false);
  });

  it('fails visibly on malformed stream identity or provider errors', async () => {
    const f = setup({
      transcribe: vi.fn(async () => {
        throw new Error('provider unavailable');
      }),
    });
    await vi.advanceTimersByTimeAsync(80);
    f.played();
    f.utterance();
    await vi.advanceTimersByTimeAsync(10);
    expect(f.host.callEnded).toHaveBeenCalledWith(
      'phone-session',
      expect.stringContaining('not confirmed'),
    );
    expect(f.host.transcript).not.toHaveBeenCalled();
    const other = setup();
    other.socket.receive({
      event: 'media',
      streamId: 'wrong-stream',
      media: { track: 'inbound', payload: '/w==' },
    });
    expect(other.host.callEnded).toHaveBeenCalledWith(
      'phone-session',
      expect.stringContaining('protocol'),
    );
  });
});
