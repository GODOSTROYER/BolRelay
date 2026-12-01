import type { HandoverState } from '../domain/types.ts';
import { jsonObject as object, readSession, type JsonObject } from '../phone/session.ts';
import type { PhoneCapabilities } from '../phone/types.ts';

export interface AvailablePhoneCapabilities extends PhoneCapabilities {
  available: boolean;
}

export interface PhoneSessionAccess {
  id: string;
  accessKey: string;
}

export class PhoneApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'PhoneApiError';
  }
}

async function request(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT';
    body?: unknown;
    access?: PhoneSessionAccess;
    token?: string;
    signal?: AbortSignal;
  } = {},
): Promise<JsonObject> {
  const timeout = AbortSignal.timeout(20_000);
  let response: Response;
  try {
    response = await fetch(`/api/phone${path}`, {
      method: options.method ?? 'GET',
      cache: 'no-store',
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      headers: {
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(options.access ? { 'X-Phone-Session-Key': options.access.accessKey } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch (cause) {
    if (options.signal?.aborted) throw cause;
    throw new Error(
      'The phone service could not be reached. No result was applied to your handover.',
    );
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new PhoneApiError(
      body && typeof body.error === 'string'
        ? body.error
        : 'The phone request failed. Your handover is unchanged.',
      response.status,
    );
  }
  return object(body);
}

export async function getPhoneCapabilities(
  signal?: AbortSignal,
): Promise<AvailablePhoneCapabilities> {
  try {
    const body = await request('/status', { signal });
    return {
      available: true,
      provider: 'vobiz',
      speechProvider:
        body.speechProvider === 'sarvam' || body.speechProvider === 'gnani'
          ? body.speechProvider
          : null,
      rehearsalAvailable: true,
      liveConfigured: body.liveConfigured === true,
      requiresToken: body.requiresToken === true,
      inboundNumber: typeof body.inboundNumber === 'string' ? body.inboundNumber : null,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      missing: Array.isArray(body.missing)
        ? body.missing.filter((value): value is string => typeof value === 'string')
        : [],
      invalid: Array.isArray(body.invalid)
        ? body.invalid.filter((value): value is string => typeof value === 'string')
        : [],
      parser: body.parser === 'model' ? 'model' : 'local-rules',
    };
  } catch (cause) {
    if (signal?.aborted) throw cause;
    return {
      available: false,
      rehearsalAvailable: true,
      liveConfigured: false,
      requiresToken: true,
      inboundNumber: null,
      provider: 'vobiz',
      speechProvider: null,
      missing: [],
      invalid: [],
      parser: 'local-rules',
      reason: 'Live calling is unavailable right now. Typed rehearsal still works in this browser.',
    };
  }
}

/** Live calls only. Typed rehearsal runs in the browser; see src/phone/rehearsal.ts. */
export async function createPhoneSession(state: HandoverState, token = '') {
  const body = await request('/sessions', {
    method: 'POST',
    token,
    body: { state, mode: 'live', approved: true },
  });
  const session = readSession(body.session);
  if (typeof body.accessKey !== 'string' || !body.accessKey)
    throw new Error('The phone service did not return access to this session.');
  return { session, accessKey: body.accessKey };
}

export async function getPhoneSession(access: PhoneSessionAccess, signal?: AbortSignal) {
  const body = await request(`/sessions/${encodeURIComponent(access.id)}`, { access, signal });
  return readSession(body.session);
}

export async function publishPhoneInstructions(
  access: PhoneSessionAccess,
  state: HandoverState,
  expectedVersion: number,
  token = '',
) {
  const body = await request(`/sessions/${encodeURIComponent(access.id)}`, {
    method: 'PUT',
    access,
    token,
    body: { state, expectedVersion, approved: true },
  });
  return readSession(body.session);
}

export async function startPhoneCall(
  access: PhoneSessionAccess,
  to: string,
  token: string,
  requestId: string,
) {
  const body = await request(`/sessions/${encodeURIComponent(access.id)}/call`, {
    method: 'POST',
    access,
    token,
    body: { to, consent: true, requestId },
  });
  return readSession(body.session);
}

export async function preparePhoneInbound(access: PhoneSessionAccess, token: string) {
  const body = await request(`/sessions/${encodeURIComponent(access.id)}/inbound`, {
    method: 'POST',
    access,
    token,
  });
  if (typeof body.answerUrl !== 'string' || body.method !== 'POST')
    throw new Error('The phone service did not return an incoming-call setup.');
  const parsed = new URL(body.answerUrl);
  if (parsed.protocol !== 'https:') throw new Error('Incoming calls require a secure answer URL.');
  return { answerUrl: body.answerUrl, method: 'POST' as const };
}

export async function endPhoneCall(access: PhoneSessionAccess, token: string) {
  const body = await request(`/sessions/${encodeURIComponent(access.id)}/end`, {
    method: 'POST',
    access,
    token,
  });
  return readSession(body.session);
}
