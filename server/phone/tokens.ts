import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export interface PhoneCapability {
  purpose: 'answer' | 'status' | 'stream';
  sessionId: string;
  nonce: string;
  version: number;
  issuedAt: number;
  expiresAt: number;
  callId?: string;
}

function constantEqual(a: string, b: string): boolean {
  const first = Buffer.from(a);
  const second = Buffer.from(b);
  return first.length === second.length && timingSafeEqual(first, second);
}

export function signPhoneCapability(capability: PhoneCapability, secret: string): string {
  const payload = Buffer.from(JSON.stringify(capability)).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyPhoneCapability(
  token: string,
  purpose: PhoneCapability['purpose'],
  secret: string,
  now = Date.now(),
): PhoneCapability | null {
  if (token.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
  const [payload, signature] = token.split('.');
  if (!constantEqual(signature, createHmac('sha256', secret).update(payload).digest('base64url')))
    return null;
  try {
    const c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as PhoneCapability;
    if (
      c.purpose !== purpose ||
      typeof c.sessionId !== 'string' ||
      c.sessionId.length < 1 ||
      c.sessionId.length > 120 ||
      typeof c.nonce !== 'string' ||
      !/^[A-Za-z0-9_-]{16,100}$/.test(c.nonce) ||
      !Number.isSafeInteger(c.version) ||
      c.version < 0 ||
      !Number.isSafeInteger(c.issuedAt) ||
      !Number.isSafeInteger(c.expiresAt) ||
      c.issuedAt > now + 30_000 ||
      c.expiresAt <= now ||
      c.expiresAt <= c.issuedAt ||
      c.expiresAt - c.issuedAt > 3_600_000 ||
      (c.callId !== undefined &&
        (typeof c.callId !== 'string' || c.callId.length < 1 || c.callId.length > 160))
    )
      return null;
    return c;
  } catch {
    return null;
  }
}

export function callbackBaseUrl(url: string): string {
  const parsed = new URL(url);
  return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
}

function header(headers: IncomingHttpHeaders, name: string): string {
  const value = headers[name];
  return typeof value === 'string' ? value : '';
}

/**
 * Vobiz's current V3 covers the canonical URL and nonce, not the parameters.
 * V1 additionally covers every decoded form field, so require BOTH for call binding.
 * https://www.vobiz.ai/docs/concepts/validating-callbacks
 */
export function verifyVobizCallback(
  url: string,
  form: Readonly<Record<string, string>>,
  headers: IncomingHttpHeaders,
  authToken: string,
): { valid: boolean; nonce: string } {
  const nonce = header(headers, 'x-vobiz-signature-v3-nonce');
  if (!/^\d{20}$/.test(nonce)) return { valid: false, nonce: '' };
  const base = callbackBaseUrl(url);
  const v3 = createHmac('sha256', authToken).update(`${base}.${nonce}`).digest('base64');
  const sorted = Object.keys(form)
    .sort()
    .map((key) => `${key}=${form[key]}`)
    .join('&');
  const v1 = createHmac('sha1', authToken)
    .update(base + sorted)
    .digest('base64');
  return {
    valid:
      constantEqual(v3, header(headers, 'x-vobiz-signature-v3')) &&
      constantEqual(v1, header(headers, 'x-vobiz-signature')),
    nonce,
  };
}

/** A nonce may be retried only for the identical signed request; its operation stays idempotent. */
export class CallbackReplayCache {
  private entries = new Map<string, { fingerprint: string; expires: number }>();
  constructor(private readonly now: () => number = Date.now) {}
  accept(nonce: string, fingerprint: string): boolean {
    const now = this.now();
    for (const [key, entry] of this.entries) if (entry.expires <= now) this.entries.delete(key);
    const previous = this.entries.get(nonce);
    if (previous) return previous.fingerprint === fingerprint;
    if (this.entries.size >= 10_000) return false;
    this.entries.set(nonce, { fingerprint, expires: now + 5 * 60_000 });
    return true;
  }
  clear(): void {
    this.entries.clear();
  }
}
