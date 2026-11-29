import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { Language } from '../../src/domain/types.ts';
import { normalizePhoneNumber, readPhoneConfiguration, type PhoneConfiguration } from './config.ts';
import {
  CallbackReplayCache,
  signPhoneCapability,
  verifyPhoneCapability,
  verifyVobizCallback,
  type PhoneCapability,
} from './tokens.ts';
import {
  hangupVobizCall,
  hangupXml,
  PhoneProviderError,
  placeVobizCall,
  streamXml,
  type FetchLike,
} from './vobiz.ts';
import { createSarvamSpeech, type SpeechProvider } from './speech.ts';
import { PhoneMediaSession } from './media.ts';

export interface PhoneTransportHost {
  getSession(id: string):
    | {
        id: string;
        mode: 'live' | 'rehearsal';
        version: number;
        language: Language;
        currentPrompt: string;
        status: string;
      }
    | undefined;
  startCall(id: string, callId: string): void;
  transcript(
    id: string,
    text: string,
    utteranceId: string,
    version: number,
    signal?: AbortSignal,
  ): Promise<{
    prompt: string;
    version: number;
    confirmed: boolean;
  }>;
  callEnded(id: string, failed?: string): void;
}

export interface PhoneTransport {
  attach(server: Server): void;
  handleHttp(req: IncomingMessage, res: ServerResponse): Promise<boolean>;
  placeCall(sessionId: string, to: string): Promise<{ requestId: string }>;
  inboundAnswerUrl(sessionId: string): string;
  cancelCall(sessionId: string): Promise<void>;
  close(): void;
}

export interface PhoneTransportOptions {
  config?: PhoneConfiguration | null;
  fetcher?: FetchLike;
  speech?: SpeechProvider;
  now?: () => number;
}

interface Binding {
  sessionId: string;
  version: number;
  nonce: string;
  created: number;
  expires: number;
  direction: 'inbound' | 'outbound';
  destination?: string;
  requestId?: string;
  callId?: string;
  phase:
    'prepared' | 'dialing' | 'queued' | 'answered' | 'streaming' | 'ending' | 'unknown' | 'ended';
  cancelled: boolean;
  notifiedEnd: boolean;
  providerEnded: boolean;
  hangup?: Promise<void>;
}

const PREFIX = '/api/phone/vobiz/';
const CALLBACKS = new Set([`${PREFIX}answer`, `${PREFIX}status`, `${PREFIX}stream-status`]);

/** Public carrier endpoints are independent of the operator's authenticated control API. */
export function createPhoneTransport(
  host: PhoneTransportHost,
  options: PhoneTransportOptions = {},
): PhoneTransport {
  const config = options.config === undefined ? readPhoneConfiguration() : options.config;
  const now = options.now ?? Date.now;
  const fetcher = options.fetcher ?? fetch;
  const speech = options.speech ?? (config ? createSarvamSpeech(config, fetcher) : undefined);
  const bindings = new Map<string, Binding>();
  const calls = new Map<string, string>();
  const media = new Map<string, PhoneMediaSession>();
  const replay = new CallbackReplayCache(now);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32_768, perMessageDeflate: false });
  let attached: Server | undefined;
  let closed = false;

  function configured(): PhoneConfiguration {
    if (!config || closed) throw new Error('Live phone calling is not configured.');
    return config;
  }
  function session(id: string) {
    const value = host.getSession(id);
    if (!value || value.mode !== 'live')
      throw new Error('An active live phone session is required.');
    return value;
  }
  function sweep(): void {
    for (const [id, binding] of bindings) {
      if (binding.expires <= now() && !media.has(id)) {
        if (binding.callId) calls.delete(binding.callId);
        bindings.delete(id);
      }
    }
  }
  function busy(id: string): boolean {
    const previous = bindings.get(id);
    return (
      !!previous &&
      (!['prepared', 'ended'].includes(previous.phase) ||
        (!!previous.hangup && !previous.providerEnded))
    );
  }
  function reserve(id: string, direction: Binding['direction'], destination?: string): Binding {
    const c = configured();
    const current = session(id);
    sweep();
    if (busy(id)) throw new Error('This session already has a pending or active phone call.');
    if (
      [...bindings.values()].filter((b) => !['prepared', 'ended'].includes(b.phase)).length >=
      c.maxConcurrentCalls
    )
      throw new Error('The live phone service is at its call limit.');
    if (bindings.size >= 100 && !bindings.has(id))
      throw new Error('The live phone service is at its session limit.');
    const previous = bindings.get(id);
    if (previous?.callId) calls.delete(previous.callId);
    const created = now();
    const binding: Binding = {
      sessionId: id,
      version: current.version,
      nonce: randomUUID(),
      created,
      expires: created + Math.min(3_600_000, (c.maxCallSeconds + 600) * 1000),
      direction,
      destination,
      phase: 'prepared',
      cancelled: false,
      notifiedEnd: false,
      providerEnded: false,
    };
    bindings.set(id, binding);
    return binding;
  }
  function token(binding: Binding, purpose: PhoneCapability['purpose'], callId?: string): string {
    return signPhoneCapability(
      {
        purpose,
        sessionId: binding.sessionId,
        nonce: binding.nonce,
        version: binding.version,
        issuedAt: binding.created,
        expiresAt: binding.expires,
        ...(callId ? { callId } : {}),
      },
      configured().sessionSecret,
    );
  }
  function url(
    binding: Binding,
    path: string,
    purpose: PhoneCapability['purpose'],
    callId?: string,
  ): string {
    return `${configured().publicUrl}${PREFIX}${path}?token=${encodeURIComponent(token(binding, purpose, callId))}`;
  }
  function capability(
    raw: string,
    purpose: PhoneCapability['purpose'],
  ): { c: PhoneCapability; b: Binding } | null {
    if (!config) return null;
    const c = verifyPhoneCapability(raw, purpose, config.sessionSecret, now());
    if (!c) return null;
    const b = bindings.get(c.sessionId);
    if (!b || c.nonce !== b.nonce || c.version !== b.version) return null;
    return { c, b };
  }
  function ended(binding: Binding, failure?: string): void {
    // A closed WebSocket ends the conversation, but does not prove that the PSTN
    // leg ended. Keep the reservation until a carrier event or DELETE confirms it.
    const mayHaveCall = !!(binding.callId || binding.requestId) || binding.phase !== 'prepared';
    binding.phase = binding.providerEnded || !mayHaveCall ? 'ended' : 'ending';
    if (!binding.notifiedEnd) {
      binding.notifiedEnd = true;
      if (bindings.get(binding.sessionId) === binding && host.getSession(binding.sessionId))
        host.callEnded(binding.sessionId, failure);
    }
  }
  function ensureHangup(binding: Binding): Promise<void> {
    if (binding.providerEnded) return Promise.resolve();
    if (binding.hangup) return binding.hangup;
    const callId = binding.callId ?? binding.requestId;
    if (!callId || !config) return Promise.resolve();
    binding.hangup = hangupVobizCall(config, callId, fetcher)
      .then(() => {
        binding.providerEnded = true;
        binding.phase = 'ended';
      })
      .catch((error: unknown) => {
        binding.hangup = undefined; // An explicit cancel retry is safe; never redial automatically.
        if (binding.providerEnded) return; // A signed Hangup callback outranks a late HTTP failure.
        binding.phase = 'unknown';
        throw error;
      });
    return binding.hangup;
  }
  function bind(binding: Binding, callId: string): void {
    if (
      !/^[A-Za-z0-9_-]{1,160}$/.test(callId) ||
      (binding.callId && binding.callId !== callId) ||
      (calls.has(callId) && calls.get(callId) !== binding.sessionId)
    )
      throw new Error('Call identity mismatch.');
    binding.callId = callId;
    calls.set(callId, binding.sessionId);
  }
  function numbersMatch(
    binding: Binding,
    form: Record<string, string>,
    required: boolean,
  ): boolean {
    const from = normalizePhoneNumber(form.From ?? '');
    const to = normalizePhoneNumber(form.To ?? '');
    if (required && (!from || !to || form.Direction !== binding.direction)) return false;
    if (form.Direction && form.Direction !== binding.direction) return false;
    if (binding.direction === 'inbound') {
      if (form.From && (!from || !config!.allowedNumbers.has(from))) return false;
      if (form.To && to !== config!.callerId) return false;
    } else {
      if (form.From && from !== config!.callerId) return false;
      if (form.To && to !== binding.destination) return false;
    }
    return true;
  }

  async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const requestUrl = new URL(req.url ?? '/', 'https://invalid.local');
    if (!CALLBACKS.has(requestUrl.pathname)) return false;
    if (!config || closed) {
      reply(res, 503, 'Phone service is not configured.');
      return true;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      reply(res, 405, 'Use POST.');
      return true;
    }
    try {
      const form = await readForm(req);
      const canonicalUrl = config.publicUrl + requestUrl.pathname;
      const authentication = verifyVobizCallback(canonicalUrl, form, req.headers, config.authToken);
      const fingerprint = createHash('sha256')
        .update(
          requestUrl.pathname +
            requestUrl.search +
            '\n' +
            Object.keys(form)
              .sort()
              .map((key) => `${key}=${form[key]}`)
              .join('&'),
        )
        .digest('hex');
      if (!authentication.valid || !replay.accept(authentication.nonce, fingerprint)) {
        reply(res, 403, 'Callback could not be authenticated.');
        return true;
      }
      const answer = requestUrl.pathname === `${PREFIX}answer`;
      const authenticated = capability(
        requestUrl.searchParams.get('token') ?? '',
        answer ? 'answer' : 'status',
      );
      if (!authenticated) {
        reply(res, 403, 'Phone session capability is invalid or expired.');
        return true;
      }
      const binding = authenticated.b;
      if (!numbersMatch(binding, form, answer)) {
        reply(res, 403, 'Call route does not match this session.');
        return true;
      }
      if (answer) {
        const current = host.getSession(binding.sessionId);
        const sameConnectedCall = binding.phase === 'streaming' && binding.callId === form.CallUUID;
        if (
          binding.cancelled ||
          binding.phase === 'ended' ||
          binding.phase === 'ending' ||
          binding.providerEnded ||
          !current ||
          current.mode !== 'live' ||
          (current.version !== binding.version && !sameConnectedCall)
        ) {
          reply(res, 200, hangupXml(), true);
          return true;
        }
        if (
          binding.phase === 'prepared' &&
          [...bindings.values()].filter((b) => !['prepared', 'ended'].includes(b.phase)).length >=
            config.maxConcurrentCalls
        ) {
          reply(res, 200, hangupXml(), true);
          return true;
        }
        bind(binding, form.CallUUID ?? '');
        if (binding.phase !== 'streaming') binding.phase = 'answered';
        const streamUrl = url(binding, 'media', 'stream', binding.callId).replace(
          /^https:/,
          'wss:',
        );
        reply(
          res,
          200,
          streamXml(streamUrl, url(binding, 'stream-status', 'status'), config.maxCallSeconds),
          true,
        );
      } else {
        if (form.CallUUID) {
          // Do not bind an unknown call from a minimal callback without its signed route fields.
          if (binding.callId || (form.From && form.To && numbersMatch(binding, form, true)))
            bind(binding, form.CallUUID);
          else {
            reply(res, 200, 'Acknowledged.');
            return true;
          }
        } else {
          reply(res, 200, 'Acknowledged.');
          return true;
        }
        if (binding.phase !== 'ended') {
          const status = form.CallStatus || form.Status || '';
          if (
            form.Event === 'Hangup' ||
            ['completed', 'busy', 'failed', 'timeout', 'no-answer', 'canceled'].includes(status)
          ) {
            binding.providerEnded = true;
            const failure = ['busy', 'failed', 'timeout', 'no-answer'].includes(status)
              ? `The phone call ended with status: ${status}.`
              : undefined;
            ended(binding, failure);
            media.get(binding.sessionId)?.stop();
          } else if (form.Event === 'DroppedStream') {
            ended(binding, 'The provider reported a dropped phone audio connection.');
            media.get(binding.sessionId)?.stop();
            void ensureHangup(binding).catch(() => undefined);
          }
        }
        reply(res, 200, 'Acknowledged.');
      }
    } catch {
      reply(res, 400, 'Invalid phone callback.');
    }
    return true;
  }

  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const reject = () => {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
    };
    let requestUrl: URL;
    try {
      requestUrl = new URL(req.url ?? '/', 'https://invalid.local');
    } catch {
      reject();
      return;
    }
    if (requestUrl.pathname !== `${PREFIX}media`) return;
    if (!config || !speech || closed || req.headers.origin) {
      reject();
      return;
    }
    const authenticated = capability(requestUrl.searchParams.get('token') ?? '', 'stream');
    if (!authenticated) {
      reject();
      return;
    }
    const { c, b } = authenticated;
    const current = host.getSession(b.sessionId);
    if (
      b.cancelled ||
      b.phase !== 'answered' ||
      !b.callId ||
      c.callId !== b.callId ||
      media.has(b.sessionId) ||
      !current ||
      current.mode !== 'live' ||
      current.version !== b.version
    ) {
      reject();
      return;
    }
    // Claim synchronously, before handleUpgrade can yield, to prevent parallel sockets.
    b.phase = 'streaming';
    try {
      wss.handleUpgrade(req, socket, head, (ws) => {
        const participant = new PhoneMediaSession({
          socket: ws,
          sessionId: b.sessionId,
          callId: b.callId!,
          host: {
            ...host,
            getSession: (id) => host.getSession(id),
            startCall: (id, callId) => {
              host.startCall(id, callId);
              // A late, authenticated connection can follow an ambiguous create
              // response. Its eventual end must be reported as a new lifecycle.
              b.notifiedEnd = false;
            },
            transcript: (id, text, utteranceId, version, signal) =>
              host.transcript(id, text, utteranceId, version, signal),
            callEnded: (_id, failure) => ended(b, failure),
          },
          speech,
          maxSeconds: config.maxCallSeconds,
          onClose: () => {
            media.delete(b.sessionId);
            // Stop + following <Hangup/> is the XML path. REST is a second, explicit
            // termination path when a socket dies before the provider receives stop.
            void ensureHangup(b).catch(() => {
              if (bindings.get(b.sessionId) === b && host.getSession(b.sessionId))
                host.callEnded(
                  b.sessionId,
                  'Audio ended, but the provider did not confirm hangup. Check Vobiz.',
                );
            });
          },
        });
        media.set(b.sessionId, participant);
      });
    } catch {
      ended(b, 'The phone stream could not be opened.');
      reject();
    }
  }

  return {
    handleHttp,
    attach(server) {
      if (attached || closed) throw new Error('Phone transport is already attached or closed.');
      attached = server;
      server.on('upgrade', upgrade);
    },
    async placeCall(sessionId, destination) {
      const c = configured();
      const to = normalizePhoneNumber(destination);
      if (!to || !c.allowedNumbers.has(to))
        throw new Error('This destination is not in the configured phone allowlist.');
      const binding = reserve(sessionId, 'outbound', to);
      binding.phase = 'dialing';
      let result: { requestId: string };
      try {
        result = await placeVobizCall(
          c,
          to,
          url(binding, 'answer', 'answer'),
          url(binding, 'status', 'status'),
          fetcher,
        );
      } catch (error) {
        if (binding.callId) {
          // A correctly signed callback has already demonstrated a real call.
          // Do not let a delayed REST timeout overwrite connected/ended state.
          result = { requestId: binding.callId };
        } else if (error instanceof PhoneProviderError && error.outcomeUnknown) {
          binding.phase = 'unknown';
          if (!binding.notifiedEnd) {
            binding.notifiedEnd = true;
            host.callEnded(sessionId, error.message);
          }
          throw error;
        } else {
          binding.providerEnded = true; // Definitive provider rejection, with no observed call.
          ended(binding, error instanceof Error ? error.message : 'The call could not be started.');
          throw error;
        }
      }
      binding.requestId = result.requestId;
      // A fast provider callback can arrive before the REST response. Never regress its phase.
      if (binding.phase === 'dialing') binding.phase = 'queued';
      if (binding.cancelled) {
        await ensureHangup(binding);
        ended(binding);
      }
      return result;
    },
    inboundAnswerUrl(sessionId) {
      const previous = bindings.get(sessionId);
      const current = session(sessionId);
      if (
        previous?.direction === 'inbound' &&
        !previous.cancelled &&
        previous.phase === 'prepared' &&
        previous.version === current.version &&
        previous.expires > now() + 60_000
      )
        return url(previous, 'answer', 'answer');
      return url(reserve(sessionId, 'inbound'), 'answer', 'answer');
    },
    async cancelCall(sessionId) {
      const binding = bindings.get(sessionId);
      if (!binding) return;
      configured();
      binding.cancelled = true;
      media.get(sessionId)?.stop();
      ended(binding);
      const callId = binding.callId ?? binding.requestId;
      if (callId) await ensureHangup(binding);
      else if (binding.direction === 'outbound') {
        binding.phase = 'unknown';
        throw new PhoneProviderError(
          'The call request has no provider identifier yet. Its answer will be rejected; check Vobiz before redialling.',
          true,
        );
      }
    },
    close() {
      if (closed) return;
      closed = true;
      attached?.off('upgrade', upgrade);
      for (const participant of media.values()) participant.stop();
      for (const binding of bindings.values()) {
        binding.cancelled = true;
        void ensureHangup(binding).catch(() => undefined);
      }
      wss.close();
      bindings.clear();
      calls.clear();
      replay.clear();
    },
  };
}

function reply(res: ServerResponse, status: number, body: string, xml = false): void {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Type',
    xml ? 'application/xml; charset=utf-8' : 'text/plain; charset=utf-8',
  );
  res.end(body);
}

async function readForm(req: IncomingMessage): Promise<Record<string, string>> {
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/x-www-form-urlencoded'))
    throw new Error('Expected a form callback.');
  if (Number(req.headers['content-length']) > 16_384) throw new Error('Callback too large.');
  const chunks: Buffer[] = [];
  let length = 0;
  req.setTimeout(8_000, () => req.destroy());
  try {
    for await (const chunk of req) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      length += bytes.length;
      if (length > 16_384) throw new Error('Callback too large.');
      chunks.push(bytes);
    }
  } finally {
    req.setTimeout(0);
  }
  const form: Record<string, string> = Object.create(null);
  const parameters = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  let count = 0;
  for (const [key, value] of parameters) {
    if (++count > 100 || Object.hasOwn(form, key) || key.length > 120 || value.length > 4096)
      throw new Error('Ambiguous callback form.');
    form[key] = value;
  }
  return form;
}
