import { handoverStateSchema } from '../domain/schema.ts';
import { compareHandover } from '../domain/engine.ts';
import type { HandoverState } from '../domain/types.ts';
import type { PhoneCapabilities, PhoneSession } from '../phone/types.ts';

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

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('The phone service returned an invalid response.');
  return value as JsonObject;
}

/** Validate transport data before it can be displayed or offered to the board. */
function readSession(value: unknown): PhoneSession {
  const entry = object(value);
  const state = handoverStateSchema.parse(entry.state);
  if (
    typeof entry.id !== 'string' ||
    !entry.id ||
    !['rehearsal', 'live'].includes(String(entry.mode)) ||
    !Number.isSafeInteger(entry.version) ||
    Number(entry.version) < 1 ||
    typeof entry.sourceInstructionKey !== 'string' ||
    typeof entry.currentPrompt !== 'string' ||
    !['ready', 'calling', 'connected', 'ended', 'failed'].includes(String(entry.status)) ||
    !['pending', 'needs-clarification', 'awaiting-confirmation', 'confirmed'].includes(
      String(entry.outcome),
    ) ||
    typeof entry.createdAt !== 'string' ||
    typeof entry.updatedAt !== 'string' ||
    !['en-IN', 'hi-IN', 'mr-IN'].includes(String(entry.language)) ||
    !Array.isArray(entry.turns)
  )
    throw new Error('The phone service returned an invalid session.');
  for (const value of entry.turns) {
    const turn = object(value);
    if (
      typeof turn.id !== 'string' ||
      typeof turn.text !== 'string' ||
      !['agent', 'worker'].includes(String(turn.role)) ||
      !['system', 'rehearsal', 'phone-asr'].includes(String(turn.source)) ||
      typeof turn.at !== 'string' ||
      !Number.isSafeInteger(turn.version)
    )
      throw new Error('The phone service returned an invalid transcript.');
  }
  return { ...entry, state, comparisons: compareHandover(state) } as unknown as PhoneSession;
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
      rehearsalAvailable: body.rehearsalAvailable === true,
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
      rehearsalAvailable: false,
      liveConfigured: false,
      requiresToken: true,
      inboundNumber: null,
      provider: 'vobiz',
      speechProvider: null,
      missing: [],
      invalid: [],
      parser: 'local-rules',
      reason: 'Phone service unavailable. You can still use the handover board below.',
    };
  }
}

export async function createPhoneSession(
  state: HandoverState,
  mode: 'rehearsal' | 'live',
  token = '',
) {
  const body = await request('/sessions', {
    method: 'POST',
    token,
    body: { state, mode, approved: true },
  });
  const session = readSession(body.session);
  if (typeof body.accessKey !== 'string' || !body.accessKey)
    throw new Error('The phone service did not return access to this session.');
  return { session, access: { id: session.id, accessKey: body.accessKey } };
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

export async function submitPhoneRehearsal(
  access: PhoneSessionAccess,
  text: string,
  expectedVersion: number,
  utteranceId: string,
) {
  const body = await request(`/sessions/${encodeURIComponent(access.id)}/turn`, {
    method: 'POST',
    access,
    body: { text, utteranceId, expectedVersion },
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
