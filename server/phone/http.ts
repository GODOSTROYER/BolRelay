import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { handoverStateSchema } from '../../src/domain/schema.ts';
import type { PhoneCapabilities } from '../../src/phone/types.ts';
import { PhoneError, PhoneService } from './service.ts';

export interface PhoneTransportControl {
  handleHttp(req: IncomingMessage, res: ServerResponse): Promise<boolean>;
  placeCall(sessionId: string, to: string): Promise<{ requestId: string }>;
  inboundAnswerUrl(sessionId: string): string;
  cancelCall(sessionId: string): Promise<void>;
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end(JSON.stringify(value));
}
const key = (req: IncomingMessage) => {
  const header = req.headers['x-phone-session-key'];
  return typeof header === 'string' ? header : undefined;
};
function operator(req: IncomingMessage, token: string | undefined): boolean {
  if (!token || token.length < 24) return false;
  const a = Buffer.from(req.headers.authorization ?? '');
  const b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function body(req: IncomingMessage): Promise<unknown> {
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json'))
    throw new PhoneError(415, 'Use a JSON request body.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > 256_000) throw new PhoneError(413, 'The handover is too large for this phone test.');
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new PhoneError(400, 'Provide valid JSON.');
  }
}
const createSchema = z
  .object({
    state: handoverStateSchema,
    mode: z.enum(['rehearsal', 'live']),
    approved: z.literal(true),
  })
  .strict();
const updateSchema = z
  .object({
    state: handoverStateSchema,
    expectedVersion: z.number().int().positive(),
    approved: z.literal(true),
  })
  .strict();
const turnSchema = z
  .object({
    text: z.string().min(1).max(6000),
    utteranceId: z.string().regex(/^[\w-]{1,120}$/u),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
const callSchema = z
  .object({
    to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    consent: z.literal(true),
    requestId: z.string().regex(/^[\w-]{1,120}$/u),
  })
  .strict();

export function createPhoneHttp(options: {
  service: PhoneService;
  transport: PhoneTransportControl;
  capabilities: () => PhoneCapabilities;
  operatorToken: () => string | undefined;
}): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  const { service, transport } = options;
  const budget = { resetAt: 0, creates: 0, calls: 0 };
  return async (req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (!path.startsWith('/api/phone/')) return false;
    // Provider webhooks authenticate independently and do not use browser credentials.
    if (await transport.handleHttp(req, res)) return true;
    try {
      if (req.headers.origin) {
        let valid = false;
        try {
          valid = new URL(req.headers.origin).host === req.headers.host;
        } catch {
          /* reject */
        }
        if (!valid) throw new PhoneError(403, 'Cross-origin phone controls are not accepted.');
      }
      if (path === '/api/phone/status') {
        if (req.method !== 'GET') throw new PhoneError(405, 'Use GET.');
        json(res, 200, options.capabilities());
        return true;
      }
      if (Date.now() >= budget.resetAt) {
        budget.resetAt = Date.now() + 60_000;
        budget.creates = 0;
        budget.calls = 0;
      }
      const requireLive = () => {
        if (!options.capabilities().liveConfigured)
          throw new PhoneError(503, 'Live calling is not configured. Rehearsal remains available.');
        if (!operator(req, options.operatorToken()))
          throw new PhoneError(401, 'Enter the phone operator access token to control live calls.');
      };
      if (path === '/api/phone/sessions') {
        if (req.method !== 'POST') throw new PhoneError(405, 'Use POST.');
        const input = createSchema.parse(await body(req));
        if (input.mode === 'live') requireLive();
        if (budget.creates >= 20)
          throw new PhoneError(429, 'Too many test sessions. Try again in a minute.');
        budget.creates++;
        json(res, 201, service.create(input.state, input.mode));
        return true;
      }
      const match = /^\/api\/phone\/sessions\/([\w-]{1,100})(?:\/(turn|call|inbound|end))?$/u.exec(
        path,
      );
      if (!match) throw new PhoneError(404, 'Phone route not found.');
      const [, id, action] = match;
      if (!service.store.authorized(id, key(req)))
        throw new PhoneError(401, 'This phone session needs its private access key.');
      const session = service.get(id);
      if (
        session.mode === 'live' &&
        (req.method === 'PUT' || req.method === 'DELETE' || action === 'end')
      )
        requireLive();
      if (!action && req.method === 'GET') json(res, 200, { session });
      else if (!action && req.method === 'PUT') {
        const input = updateSchema.parse(await body(req));
        json(res, 200, { session: service.update(id, input.state, input.expectedVersion) });
      } else if (!action && req.method === 'DELETE') {
        await transport.cancelCall(id);
        service.store.delete(id);
        json(res, 200, { deleted: true });
      } else if (req.method !== 'POST')
        throw new PhoneError(405, 'Use the documented method for this route.');
      else if (action === 'turn') {
        if (session.mode !== 'rehearsal')
          throw new PhoneError(
            403,
            'Live call transcripts can only arrive from the authenticated phone stream.',
          );
        const input = turnSchema.parse(await body(req));
        json(res, 200, {
          session: await service.transcript(
            id,
            input.text,
            input.utteranceId,
            input.expectedVersion,
          ),
        });
      } else if (action === 'call') {
        requireLive();
        if (session.mode !== 'live')
          throw new PhoneError(409, 'Start a live session before calling a phone.');
        const input = callSchema.parse(await body(req));
        const destinationHash = createHash('sha256').update(input.to).digest('hex');
        const latest = service.get(id);
        const reserved = (latest.callRequests ?? []).find(
          (request) => request.id === input.requestId,
        );
        // Persist the reservation before touching the provider. A retried POST must never redial.
        if (reserved) {
          if (reserved.destinationHash !== destinationHash)
            throw new PhoneError(
              409,
              'A call request identifier cannot be reused for a different destination.',
            );
          json(res, 200, { session: latest });
          return true;
        }
        if (budget.calls >= 10)
          throw new PhoneError(429, 'The phone test call budget is busy. Try again in a minute.');
        service.calling(id, input.requestId, destinationHash);
        budget.calls++;
        try {
          const result = await transport.placeCall(id, input.to);
          json(res, 202, { session: service.providerRequest(id, result.requestId) });
        } catch {
          const observed = service.get(id);
          if (observed.callId && observed.status !== 'calling') {
            // Signed carrier media is stronger evidence than a late REST timeout.
            json(res, 202, { session: observed });
            return true;
          }
          const failed = service.ended(
            id,
            'The call request could not be confirmed. Check the Vobiz call log before trying a new call; an interrupted request may already have connected.',
          );
          json(res, 502, { error: failed.lastError, session: failed });
        }
      } else if (action === 'inbound') {
        requireLive();
        if (session.mode !== 'live')
          throw new PhoneError(409, 'Start a live session before configuring incoming calls.');
        json(res, 200, { answerUrl: transport.inboundAnswerUrl(id), method: 'POST' });
      } else if (action === 'end') {
        await transport.cancelCall(id);
        json(res, 200, { session: service.ended(id) });
      } else throw new PhoneError(404, 'Phone route not found.');
    } catch (error) {
      if (error instanceof PhoneError) json(res, error.status, { error: error.message });
      else if (error instanceof z.ZodError)
        json(res, 400, { error: 'Provide a reviewed handover and valid phone request fields.' });
      else
        json(res, 500, {
          error: 'The phone request could not be completed. No acknowledgment was inferred.',
        });
    }
    return true;
  };
}
