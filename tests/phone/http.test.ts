import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createDemoHandover, DEMO_TRANSCRIPTS } from '../../src/domain/fixtures';
import type { PhoneCapabilities, PhoneSession } from '../../src/phone/types';
import { PhoneStore } from '../../server/phone/store';
import { PhoneService } from '../../server/phone/service';
import { createPhoneHttp } from '../../server/phone/http';

const operatorToken = 'operator-token-for-contract-tests-only';
const running: { server: Server; store: PhoneStore }[] = [];
afterEach(async () => {
  for (const { server, store } of running.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
  }
});

async function start(liveConfigured = false) {
  const store = new PhoneStore(':memory:');
  const service = new PhoneService(store);
  const placeCall = vi.fn(async () => ({ requestId: 'provider-1' }));
  const cancelCall = vi.fn(async () => {});
  const capabilities: PhoneCapabilities = {
    provider: 'vobiz',
    speechProvider: 'sarvam',
    liveConfigured,
    rehearsalAvailable: true,
    requiresToken: true,
    missing: [],
    invalid: [],
    inboundNumber: null,
    parser: 'local-rules',
  };
  const handler = createPhoneHttp({
    service,
    operatorToken: () => operatorToken,
    capabilities: () => capabilities,
    transport: {
      handleHttp: async () => false,
      placeCall,
      cancelCall,
      inboundAnswerUrl: () => 'https://example.test/api/phone/vobiz/answer?token=test',
    },
  });
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  running.push({ server, store });
  const port = (server.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}`;
  const request = (
    path: string,
    method = 'GET',
    data?: unknown,
    headers: Record<string, string> = {},
  ) =>
    fetch(`${url}${path}`, {
      method,
      headers: {
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  const create = async (mode: 'rehearsal' | 'live' = 'rehearsal') => {
    const response = await request(
      '/api/phone/sessions',
      'POST',
      {
        state: createDemoHandover(),
        mode,
        approved: true,
      },
      mode === 'live' ? { Authorization: `Bearer ${operatorToken}` } : {},
    );
    expect(response.status).toBe(201);
    const result = (await response.json()) as { session: PhoneSession; accessKey: string };
    return {
      ...result,
      path: `/api/phone/sessions/${result.session.id}`,
      headers: {
        'X-Phone-Session-Key': result.accessKey,
        Authorization: `Bearer ${operatorToken}`,
      },
    };
  };
  return { request, create, placeCall, cancelCall, store, service };
}

describe('phone HTTP trust boundaries', () => {
  it('starts keyless and exposes rehearsal honestly without placing calls', async () => {
    const app = await start();
    const status = await (await app.request('/api/phone/status')).json();
    expect(status).toMatchObject({ liveConfigured: false, rehearsalAvailable: true });
    const session = await app.create();
    const result = await app.request(
      `${session.path}/turn`,
      'POST',
      {
        text: DEMO_TRANSCRIPTS['en-IN'].corrected,
        utteranceId: 'typed-1',
        expectedVersion: 1,
      },
      session.headers,
    );
    expect(result.status).toBe(200);
    const data = await result.json();
    expect(data.session.outcome).toBe('awaiting-confirmation');
    expect(data.session.turns.find((turn: { id: string }) => turn.id === 'typed-1').source).toBe(
      'rehearsal',
    );
    expect(app.placeCall).not.toHaveBeenCalled();
  });

  it('requires the per-session capability and rejects keys from another handover', async () => {
    const app = await start();
    const a = await app.create();
    const b = await app.create();
    expect((await app.request(a.path)).status).toBe(401);
    expect((await app.request(a.path, 'GET', undefined, b.headers)).status).toBe(401);
    expect((await app.request(a.path, 'GET', undefined, a.headers)).status).toBe(200);
    expect(app.store.authorized(a.session.id, a.accessKey)).toBe(true);
  });

  it('blocks cross-origin controls and unreviewed or non-JSON creation', async () => {
    const app = await start();
    expect(
      (
        await app.request(
          '/api/phone/sessions',
          'POST',
          {
            state: createDemoHandover(),
            mode: 'rehearsal',
            approved: true,
          },
          { Origin: 'https://another.example' },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/phone/sessions', 'POST', {
          state: createDemoHandover(),
          mode: 'rehearsal',
          approved: false,
        })
      ).status,
    ).toBe(400);
    expect((await app.request('/api/phone/sessions', 'POST')).status).toBe(415);
  });

  it('requires deployment configuration and operator authorization for live creation', async () => {
    const app = await start();
    const input = { state: createDemoHandover(), mode: 'live', approved: true };
    expect((await app.request('/api/phone/sessions', 'POST', input)).status).toBe(503);
    const enabled = await start(true);
    expect((await enabled.request('/api/phone/sessions', 'POST', input)).status).toBe(401);
    expect(app.placeCall).not.toHaveBeenCalled();
  });

  it('never permits typed text to impersonate live carrier speech', async () => {
    const app = await start(true);
    const live = await app.create('live');
    const response = await app.request(
      `${live.path}/turn`,
      'POST',
      {
        text: DEMO_TRANSCRIPTS['en-IN'].corrected,
        utteranceId: 'forged-1',
        expectedVersion: 1,
      },
      live.headers,
    );
    expect(response.status).toBe(403);
    expect(app.service.get(live.session.id).outcome).toBe('pending');
    const rehearsal = await app.create();
    expect(
      (
        await app.request(
          `${rehearsal.path}/call`,
          'POST',
          {
            to: '+919999999999',
            consent: true,
            requestId: 'dial-1',
          },
          rehearsal.headers,
        )
      ).status,
    ).toBe(409);
    expect(app.placeCall).not.toHaveBeenCalled();
  });

  it('persists a dial reservation and does not repeat a call on request retry', async () => {
    const app = await start(true);
    const live = await app.create('live');
    const input = { to: '+919999999999', consent: true, requestId: 'dial-once' };
    expect((await app.request(`${live.path}/call`, 'POST', input, live.headers)).status).toBe(202);
    expect((await app.request(`${live.path}/call`, 'POST', input, live.headers)).status).toBe(200);
    expect(app.placeCall).toHaveBeenCalledTimes(1);
    expect(app.service.get(live.session.id)).toMatchObject({
      status: 'calling',
      lastCallRequestId: 'dial-once',
    });
    expect(
      (
        await app.request(
          `${live.path}/call`,
          'POST',
          { ...input, requestId: 'another-dial' },
          live.headers,
        )
      ).status,
    ).toBe(409);
    expect(app.placeCall).toHaveBeenCalledTimes(1);
  });

  it('does not redial after a provider request with an unknown outcome', async () => {
    const app = await start(true);
    app.placeCall.mockRejectedValueOnce(new Error('network lost after sending request'));
    const live = await app.create('live');
    const input = { to: '+919999999999', consent: true, requestId: 'unknown-dial' };
    expect((await app.request(`${live.path}/call`, 'POST', input, live.headers)).status).toBe(502);
    const retry = await app.request(`${live.path}/call`, 'POST', input, live.headers);
    expect(retry.status).toBe(200);
    expect((await retry.json()).session.status).toBe('failed');
    expect(app.placeCall).toHaveBeenCalledTimes(1);
  });

  it('requires affirmative consent and operator authentication on every dial', async () => {
    const app = await start(true);
    const live = await app.create('live');
    const input = { to: '+919999999999', consent: true, requestId: 'dial-1' };
    expect(
      (
        await app.request(`${live.path}/call`, 'POST', input, {
          'X-Phone-Session-Key': live.accessKey,
        })
      ).status,
    ).toBe(401);
    expect(
      (await app.request(`${live.path}/call`, 'POST', { ...input, consent: false }, live.headers))
        .status,
    ).toBe(400);
    expect(app.placeCall).not.toHaveBeenCalled();
  });

  it('ends an incomplete session without creating acknowledgments', async () => {
    const app = await start();
    const session = await app.create();
    const ended = await app.request(`${session.path}/end`, 'POST', {}, session.headers);
    expect(ended.status).toBe(200);
    expect((await ended.json()).session).toMatchObject({
      status: 'ended',
      outcome: 'pending',
      state: { confirmations: {} },
    });
    expect(app.cancelCall).toHaveBeenCalledTimes(1);
  });

  it('remembers old dial requests after later calls and binds them to the destination', async () => {
    const app = await start(true);
    const live = await app.create('live');
    const a = { to: '+919999999999', consent: true, requestId: 'dial-A' };
    const b = { ...a, requestId: 'dial-B' };
    expect((await app.request(`${live.path}/call`, 'POST', a, live.headers)).status).toBe(202);
    app.service.ended(live.session.id);
    expect((await app.request(`${live.path}/call`, 'POST', b, live.headers)).status).toBe(202);
    app.service.ended(live.session.id);
    expect((await app.request(`${live.path}/call`, 'POST', a, live.headers)).status).toBe(200);
    expect(
      (await app.request(`${live.path}/call`, 'POST', { ...a, to: '+918888888888' }, live.headers))
        .status,
    ).toBe(409);
    expect(app.placeCall).toHaveBeenCalledTimes(2);
  });

  it('preserves authenticated connection evidence when the initiating REST request fails late', async () => {
    const app = await start(true);
    const live = await app.create('live');
    app.placeCall.mockImplementationOnce(async () => {
      app.service.startCall(live.session.id, 'physical-call');
      throw new Error('The REST response was lost after the call connected.');
    });
    const response = await app.request(
      `${live.path}/call`,
      'POST',
      {
        to: '+919999999999',
        consent: true,
        requestId: 'late-result',
      },
      live.headers,
    );
    expect(response.status).toBe(202);
    expect((await response.json()).session).toMatchObject({
      status: 'connected',
      callId: 'physical-call',
    });
  });

  it('requires the operator credential to publish, cancel or delete a live session', async () => {
    const app = await start(true);
    const live = await app.create('live');
    const onlySessionKey = { 'X-Phone-Session-Key': live.accessKey };
    expect(
      (
        await app.request(
          live.path,
          'PUT',
          {
            state: live.session.state,
            approved: true,
            expectedVersion: 1,
          },
          onlySessionKey,
        )
      ).status,
    ).toBe(401);
    expect((await app.request(`${live.path}/end`, 'POST', {}, onlySessionKey)).status).toBe(401);
    expect((await app.request(live.path, 'DELETE', undefined, onlySessionKey)).status).toBe(401);
    expect(app.cancelCall).not.toHaveBeenCalled();
  });
});
