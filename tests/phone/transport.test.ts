import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizePhoneNumber,
  phoneConfigurationStatus,
  readPhoneConfiguration,
  type PhoneConfiguration,
} from '../../server/phone/config.ts';
import {
  CallbackReplayCache,
  signPhoneCapability,
  verifyPhoneCapability,
  verifyVobizCallback,
  type PhoneCapability,
} from '../../server/phone/tokens.ts';
import { createPhoneTransport, type PhoneTransportHost } from '../../server/phone/live.ts';
import { streamXml } from '../../server/phone/vobiz.ts';
import type { SpeechProvider } from '../../server/phone/speech.ts';

// Protocol fixtures follow the provider's current published shapes, with local IDs/numbers:
// https://www.vobiz.ai/docs/xml/request
// https://www.vobiz.ai/docs/xml/stream/stream-events
// https://www.vobiz.ai/docs/concepts/validating-callbacks
// These exercise the adapter locally; they are not recordings of a real carrier call.

const config: PhoneConfiguration = {
  authId: 'MA_test',
  authToken: 'test-auth-token',
  callerId: '+918001234567',
  publicUrl: 'https://phone.example',
  sessionSecret: 's'.repeat(32),
  allowedNumbers: new Set(['+919001234567']),
  speechProvider: 'sarvam',
  sarvamApiKey: 'test-speech-key',
  gnaniApiKey: '',
  sttModel: 'saaras:v4',
  ttsModel: 'bulbul:v4-flash',
  maxCallSeconds: 600,
  maxConcurrentCalls: 3,
};
const environments = {
  VOBIZ_AUTH_ID: config.authId,
  VOBIZ_AUTH_TOKEN: config.authToken,
  VOBIZ_CALLER_ID: config.callerId,
  BOLRELAY_PUBLIC_URL: config.publicUrl,
  BOLRELAY_PHONE_SECRET: config.sessionSecret,
  BOLRELAY_PHONE_ALLOWED_NUMBERS: '+919001234567',
  SARVAM_API_KEY: config.sarvamApiKey,
};

function signed(url: string, fields: Record<string, string>, nonce = '12345678901234567890') {
  const base = new URL(url);
  base.search = '';
  const canonical = base.toString();
  return {
    'content-type': 'application/x-www-form-urlencoded',
    'x-vobiz-signature-v3-nonce': nonce,
    'x-vobiz-signature-v3': createHmac('sha256', config.authToken)
      .update(canonical + '.' + nonce)
      .digest('base64'),
    'x-vobiz-signature': createHmac('sha1', config.authToken)
      .update(
        canonical +
          Object.keys(fields)
            .sort()
            .map((key) => `${key}=${fields[key]}`)
            .join('&'),
      )
      .digest('base64'),
  };
}

const cleanup: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});

function hostFixture() {
  const state = {
    id: 'session-1',
    mode: 'live' as const,
    version: 1,
    language: 'en-IN' as const,
    currentPrompt: 'Please explain the handover.',
    status: 'ready',
  };
  const host: PhoneTransportHost = {
    getSession: vi.fn((id) => (id === state.id ? state : undefined)),
    startCall: vi.fn(),
    callEnded: vi.fn(),
    transcript: vi.fn(async () => ({
      prompt: 'Please continue.',
      version: state.version,
      confirmed: false,
    })),
  };
  return { host, state };
}

async function serverFixture(
  fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ request_uuid: 'request-1' }))),
) {
  const { host, state } = hostFixture();
  const speech: SpeechProvider = {
    transcribe: vi.fn(async () => 'original transcript'),
    synthesize: vi.fn(async () => ({ pcm: Buffer.alloc(640), sampleRate: 8000 })),
  };
  const transport = createPhoneTransport(host, { config, fetcher, speech });
  const server = createServer((req, res) => {
    void transport.handleHttp(req, res).then((handled) => {
      if (!handled) {
        res.statusCode = 404;
        res.end();
      }
    });
  });
  transport.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const origin = `http://127.0.0.1:${address.port}`;
  cleanup.push(async () => {
    transport.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  function local(url: string) {
    const u = new URL(url);
    return origin + u.pathname + u.search;
  }
  async function callback(
    url: string,
    fields: Record<string, string>,
    nonce?: string,
    overrides?: Record<string, string>,
  ) {
    return fetch(local(url), {
      method: 'POST',
      headers: { ...signed(url, fields, nonce), ...overrides },
      body: new URLSearchParams(fields),
    });
  }
  return { host, state, transport, fetcher, local, callback, origin };
}

async function openAudio(
  fixture: Awaited<ReturnType<typeof serverFixture>>,
  answerUrl: string,
  direction: 'inbound' | 'outbound',
  callId = 'call-1',
) {
  const response = await fixture.callback(answerUrl, {
    CallUUID: callId,
    From: direction === 'inbound' ? '+919001234567' : config.callerId,
    To: direction === 'inbound' ? config.callerId : '+919001234567',
    Direction: direction,
  });
  expect(response.status).toBe(200);
  const xml = await response.text();
  const remote = xml.match(/>(wss:[^<]+)<\/Stream>/)![1];
  const ws = new WebSocket(fixture.local(remote).replace('http:', 'ws:'));
  await once(ws, 'open');
  const greeting = once(ws, 'message');
  ws.send(
    JSON.stringify({
      event: 'start',
      start: {
        callId,
        streamId: 'stream-1',
        tracks: ['inbound'],
        mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000 },
      },
    }),
  );
  await greeting;
  return { ws, xml };
}

describe('phone configuration and capabilities', () => {
  it('starts unconfigured without inventing credentials, and never exposes secrets in status', () => {
    expect(readPhoneConfiguration({})).toBeNull();
    expect(phoneConfigurationStatus({}).configured).toBe(false);
    expect(readPhoneConfiguration(environments)?.allowedNumbers.has('+919001234567')).toBe(true);
    const status = phoneConfigurationStatus(environments);
    expect(status.configured).toBe(true);
    expect(JSON.stringify(status)).not.toContain(config.authToken);
    expect(JSON.stringify(status)).not.toContain(config.sarvamApiKey);
  });

  it('requires canonical HTTPS public origin and a bounded explicit caller allowlist', () => {
    expect(
      readPhoneConfiguration({ ...environments, BOLRELAY_PUBLIC_URL: 'http://phone.example' }),
    ).toBeNull();
    expect(
      readPhoneConfiguration({
        ...environments,
        BOLRELAY_PHONE_ALLOWED_NUMBERS: '+919001234567<sip:intruder',
      }),
    ).toBeNull();
    expect(readPhoneConfiguration({ ...environments, BOLRELAY_PHONE_SECRET: 'short' })).toBeNull();
    expect(normalizePhoneNumber('919001234567')).toBe('+919001234567');
    expect(normalizePhoneNumber('+919001234567<+919009876543')).toBeNull();
  });

  it('rejects expired, forged, or wrong-purpose session capabilities', () => {
    const capability: PhoneCapability = {
      purpose: 'stream',
      sessionId: 'session-1',
      nonce: 'nonce-12345678901234',
      version: 1,
      issuedAt: 1_000_000,
      expiresAt: 1_600_000,
      callId: 'call-1',
    };
    const value = signPhoneCapability(capability, config.sessionSecret);
    expect(verifyPhoneCapability(value, 'stream', config.sessionSecret, 1_100_000)).toEqual(
      capability,
    );
    expect(verifyPhoneCapability(value, 'answer', config.sessionSecret, 1_100_000)).toBeNull();
    expect(verifyPhoneCapability(value, 'stream', config.sessionSecret, 1_600_000)).toBeNull();
    expect(
      verifyPhoneCapability(value + 'x', 'stream', config.sessionSecret, 1_100_000),
    ).toBeNull();
  });

  it('requires both provider-origin and decoded-form signatures; V3 alone cannot protect CallUUID', () => {
    const url = config.publicUrl + '/api/phone/vobiz/answer?token=not-part-of-provider-signature';
    const form = { CallUUID: 'call-1', From: '+919001234567', To: config.callerId };
    const headers = signed(url, form);
    expect(verifyVobizCallback(url, form, headers, config.authToken).valid).toBe(true);
    expect(
      verifyVobizCallback(url, { ...form, CallUUID: 'forged' }, headers, config.authToken).valid,
    ).toBe(false);
    expect(
      verifyVobizCallback(url, form, { ...headers, 'x-vobiz-signature': '' }, config.authToken)
        .valid,
    ).toBe(false);
    const cache = new CallbackReplayCache(() => 1000);
    expect(cache.accept('nonce', 'identical-request')).toBe(true);
    expect(cache.accept('nonce', 'identical-request')).toBe(true);
    expect(cache.accept('nonce', 'changed-request')).toBe(false);
  });
});

describe('Vobiz transport with local protocol fixtures, no phone network', () => {
  it('allows keyless rehearsal end/delete to cancel a nonexistent physical call', async () => {
    const { host } = hostFixture();
    const transport = createPhoneTransport(host, { config: null });
    cleanup.push(() => transport.close());
    await expect(transport.cancelCall('rehearsal-session')).resolves.toBeUndefined();
  });
  it('returns escaped bidirectional XML with explicit bounded audio settings', () => {
    const xml = streamXml('wss://example/media?a=1&b=2', 'https://example/callback?x=1&y=2', 600);
    expect(xml).toContain('bidirectional="true"');
    expect(xml).toContain('audio/x-mulaw;rate=8000');
    expect(xml).toContain('streamTimeout="600"');
    expect(xml).toContain('?a=1&amp;b=2');
    expect(xml).toContain('<Hangup/>');
  });

  it('posts the real call schema once and uses the provider request ID for pending cancellation', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ request_uuid: 'request-1' })))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const { host } = hostFixture();
    const transport = createPhoneTransport(host, { config, fetcher });
    cleanup.push(() => transport.close());
    expect(await transport.placeCall('session-1', '+919001234567')).toEqual({
      requestId: 'request-1',
    });
    expect(fetcher.mock.calls[0][0]).toBe('https://api.vobiz.ai/api/v1/Account/MA_test/Call/');
    const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
    expect(body).toMatchObject({
      from: config.callerId,
      to: '+919001234567',
      answer_method: 'POST',
      time_limit: 600,
    });
    expect(body.answer_url).toContain('/api/phone/vobiz/answer?token=');
    expect(body.hangup_url).toContain('/api/phone/vobiz/status?token=');
    await transport.cancelCall('session-1');
    expect(fetcher.mock.calls[1][0]).toContain('/Call/request-1/');
    expect(fetcher.mock.calls[1][1]!.method).toBe('DELETE');
  });

  it('does not call outside the allowlist or retry an ambiguous POST', async () => {
    const { host } = hostFixture();
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('network timeout'));
    const transport = createPhoneTransport(host, { config, fetcher });
    cleanup.push(() => transport.close());
    await expect(transport.placeCall('session-1', '+919999999999')).rejects.toThrow('allowlist');
    expect(fetcher).not.toHaveBeenCalled();
    await expect(transport.placeCall('session-1', '+919001234567')).rejects.toThrow(
      'outcome is unknown',
    );
    await expect(transport.placeCall('session-1', '+919001234567')).rejects.toThrow(
      'pending or active',
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('blocks redial after an unconfirmed hangup and permits an explicit hangup retry', async () => {
    const { host } = hostFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ request_uuid: 'request-1' })))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const transport = createPhoneTransport(host, { config, fetcher });
    cleanup.push(() => transport.close());
    await transport.placeCall('session-1', '+919001234567');
    await expect(transport.cancelCall('session-1')).rejects.toThrow('did not confirm hangup');
    await expect(transport.placeCall('session-1', '+919001234567')).rejects.toThrow(
      'pending or active',
    );
    await expect(transport.cancelCall('session-1')).resolves.toBeUndefined();
    expect(fetcher.mock.calls.map(([, init]) => init!.method)).toEqual([
      'POST',
      'DELETE',
      'DELETE',
    ]);
  });

  it('keeps the reservation while an explicit provider hangup is still pending', async () => {
    let resolveHangup!: (response: Response) => void;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ request_uuid: 'request-1' })))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveHangup = resolve;
          }),
      );
    const { host } = hostFixture();
    const transport = createPhoneTransport(host, { config, fetcher });
    cleanup.push(() => transport.close());
    await transport.placeCall('session-1', '+919001234567');
    const stopping = transport.cancelCall('session-1');
    await expect(transport.placeCall('session-1', '+919001234567')).rejects.toThrow(
      'pending or active',
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    resolveHangup(new Response(null, { status: 204 }));
    await stopping;
    expect(() => transport.inboundAnswerUrl('session-1')).not.toThrow();
  });

  it('reports the final end after a late authenticated connection follows an ambiguous REST response', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('lost REST response'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const f = await serverFixture(fetcher);
    vi.mocked(f.host.startCall).mockImplementation(() => {
      f.state.version++;
      f.state.status = 'connected';
    });
    vi.mocked(f.host.callEnded).mockImplementation((_id, failure) => {
      f.state.status = failure ? 'failed' : 'ended';
    });
    await expect(f.transport.placeCall('session-1', '+919001234567')).rejects.toThrow(
      'outcome is unknown',
    );
    expect(f.state.status).toBe('failed');
    const answer = JSON.parse(fetcher.mock.calls[0][1]!.body as string).answer_url;
    const { ws } = await openAudio(f, answer, 'outbound');
    expect(f.state.status).toBe('connected');
    ws.close();
    await once(ws, 'close');
    await vi.waitFor(() => expect(f.host.callEnded).toHaveBeenCalledTimes(2));
    expect(f.state.status).toBe('ended');
  });

  it.each([false, true])(
    'preserves a signed observed call when REST fails afterwards (already ended=%s)',
    async (alreadyEnded) => {
      let rejectCreate!: (reason: Error) => void;
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
        if (init!.method === 'POST')
          return new Promise<Response>((_resolve, reject) => {
            rejectCreate = reject;
          });
        return new Response(null, { status: 204 });
      });
      const f = await serverFixture(fetcher);
      vi.mocked(f.host.startCall).mockImplementation(() => {
        f.state.version++;
        f.state.status = 'connected';
      });
      vi.mocked(f.host.callEnded).mockImplementation((_id, failure) => {
        f.state.status = failure ? 'failed' : 'ended';
      });
      const placing = f.transport.placeCall('session-1', '+919001234567');
      const answer = JSON.parse(fetcher.mock.calls[0][1]!.body as string).answer_url;
      const { ws } = await openAudio(f, answer, 'outbound', 'observed-call');
      if (alreadyEnded) {
        ws.close();
        await once(ws, 'close');
        await vi.waitFor(() => expect(f.state.status).toBe('ended'));
      }
      rejectCreate(new Error('late REST timeout'));
      await expect(placing).resolves.toEqual({ requestId: 'observed-call' });
      expect(f.state.status).toBe(alreadyEnded ? 'ended' : 'connected');
      expect(f.host.callEnded).toHaveBeenCalledTimes(alreadyEnded ? 1 : 0);
      if (!alreadyEnded) {
        ws.close();
        await once(ws, 'close');
      }
    },
  );

  it('keeps automatic socket cleanup reserved until the PSTN hangup is confirmed', async () => {
    let resolveHangup!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHangup = resolve;
        }),
    );
    const f = await serverFixture(fetcher);
    const answer = f.transport.inboundAnswerUrl('session-1');
    const { ws } = await openAudio(f, answer, 'inbound');
    ws.close();
    await once(ws, 'close');
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    await expect(f.transport.placeCall('session-1', '+919001234567')).rejects.toThrow(
      'pending or active',
    );
    expect(() => f.transport.inboundAnswerUrl('session-1')).toThrow('pending or active');
    const retry = await f.callback(answer, {
      CallUUID: 'call-1',
      From: '+919001234567',
      To: config.callerId,
      Direction: 'inbound',
    });
    expect(await retry.text()).toContain('<Hangup/>');
    resolveHangup(new Response(null, { status: 204 }));
    await vi.waitFor(() => expect(() => f.transport.inboundAnswerUrl('session-1')).not.toThrow());
  });

  it('serializes duplicate start requests before any network response arrives', async () => {
    let resolve!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const { host } = hostFixture();
    const transport = createPhoneTransport(host, { config, fetcher });
    cleanup.push(() => transport.close());
    const first = transport.placeCall('session-1', '+919001234567');
    await expect(transport.placeCall('session-1', '+919001234567')).rejects.toThrow(
      'pending or active',
    );
    resolve(new Response(JSON.stringify({ request_uuid: 'request-1' })));
    await first;
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('authenticates real-shaped inbound callbacks, safely permits retries, and rejects another caller', async () => {
    const f = await serverFixture();
    const answer = f.transport.inboundAnswerUrl('session-1');
    const fields = {
      CallUUID: 'call-1',
      From: '919001234567',
      To: '918001234567',
      Direction: 'inbound',
      Event: 'StartApp',
    };
    expect((await f.callback(answer, fields, undefined, { 'x-vobiz-signature': '' })).status).toBe(
      403,
    );
    const response = await f.callback(answer, fields);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/xml');
    const xml = await response.text();
    expect(xml).toContain('wss://phone.example/api/phone/vobiz/media?token=');
    expect((await f.callback(answer, fields)).status).toBe(200);
    expect(
      (await f.callback(answer, { ...fields, From: '919999999999' }, '12345678901234567891'))
        .status,
    ).toBe(403);
    expect(
      (await f.callback(answer, { ...fields, CallUUID: 'call-2' }, '12345678901234567892')).status,
    ).toBe(400);
    expect(f.host.startCall).not.toHaveBeenCalled(); // Answering is not proof that audio connected.
  });

  it('binds the websocket to its signed call and rejects parallel socket replay', async () => {
    const f = await serverFixture();
    vi.mocked(f.host.startCall).mockImplementation(() => {
      f.state.version++;
    });
    const answer = f.transport.inboundAnswerUrl('session-1');
    const response = await f.callback(answer, {
      CallUUID: 'call-1',
      From: '+919001234567',
      To: config.callerId,
      Direction: 'inbound',
    });
    const xml = await response.text();
    const remote = xml.match(/>(wss:[^<]+)<\/Stream>/)![1];
    const local = f.local(remote).replace('http:', 'ws:');
    const ws = new WebSocket(local);
    await once(ws, 'open');
    const message = once(ws, 'message');
    ws.send(
      JSON.stringify({
        event: 'start',
        start: {
          callId: 'call-1',
          streamId: 'stream-1',
          tracks: ['inbound'],
          mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000 },
        },
      }),
    );
    await message;
    expect(f.host.startCall).toHaveBeenCalledWith('session-1', 'call-1');
    const retry = await f.callback(answer, {
      CallUUID: 'call-1',
      From: '+919001234567',
      To: config.callerId,
      Direction: 'inbound',
    });
    expect(await retry.text()).toContain('<Stream ');
    const second = new WebSocket(local);
    const rejected = await new Promise<number>((resolve) => {
      second.on('unexpected-response', (_request, res) => {
        resolve(res.statusCode!);
        second.terminate();
      });
      second.on('error', () => undefined);
    });
    expect(rejected).toBe(403);
    ws.close();
    await once(ws, 'close');
    await vi.waitFor(() =>
      expect(f.fetcher).toHaveBeenCalledWith(
        'https://api.vobiz.ai/api/v1/Account/MA_test/Call/call-1/',
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );
  });

  it('does not resurrect cancelled sessions or start media using an obsolete instruction version', async () => {
    const f = await serverFixture();
    const answer = f.transport.inboundAnswerUrl('session-1');
    const fields = {
      CallUUID: 'call-1',
      From: '+919001234567',
      To: config.callerId,
      Direction: 'inbound',
    };
    f.state.version = 2;
    const stale = await f.callback(answer, fields);
    expect(await stale.text()).toContain('<Hangup/>');
    expect(f.host.startCall).not.toHaveBeenCalled();
    await f.transport.cancelCall('session-1');
    expect(await (await f.callback(answer, fields)).text()).toContain('<Hangup/>');
  });
});
