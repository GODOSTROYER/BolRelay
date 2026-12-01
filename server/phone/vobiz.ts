import type { PhoneConfiguration } from './config.ts';

export type FetchLike = typeof fetch;
export class PhoneProviderError extends Error {
  constructor(
    message: string,
    readonly outcomeUnknown = false,
  ) {
    super(message);
  }
}

function xmlEscape(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  );
}

export function streamXml(streamUrl: string, statusUrl: string, maxSeconds: number): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?><Response>' +
    `<Stream bidirectional="true" keepCallAlive="true" audioTrack="inbound" ` +
    `contentType="audio/x-mulaw;rate=8000" streamTimeout="${maxSeconds}" maxRetries="0" ` +
    `statusCallbackMethod="POST" statusCallbackUrl="${xmlEscape(statusUrl)}">` +
    `${xmlEscape(streamUrl)}</Stream><Hangup/></Response>`
  );
}

export function hangupXml(): string {
  return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
}

export async function placeVobizCall(
  config: PhoneConfiguration,
  to: string,
  answerUrl: string,
  statusUrl: string,
  fetcher: FetchLike = fetch,
): Promise<{ requestId: string }> {
  let response: Response;
  try {
    response = await fetcher(
      `https://api.vobiz.ai/api/v1/Account/${encodeURIComponent(config.authId)}/Call/`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Auth-ID': config.authId,
          'X-Auth-Token': config.authToken,
        },
        body: JSON.stringify({
          from: config.callerId,
          to,
          answer_url: answerUrl,
          answer_method: 'POST',
          ring_url: statusUrl,
          ring_method: 'POST',
          hangup_url: statusUrl,
          hangup_method: 'POST',
          time_limit: config.maxCallSeconds,
          hangup_on_ring: 45,
        }),
        signal: AbortSignal.timeout(12_000),
        redirect: 'error',
      },
    );
  } catch {
    // An ambiguous POST must never be automatically retried: the phone may already be ringing.
    throw new PhoneProviderError(
      'The call request outcome is unknown. Check Vobiz before trying another call.',
      true,
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new PhoneProviderError(
      `Vobiz rejected the call request (HTTP ${response.status}).`,
      response.status >= 500,
    );
  }
  try {
    const raw = await readLimitedJson(response, 32_768);
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('request_uuid' in raw) ||
      typeof raw.request_uuid !== 'string' ||
      !/^[A-Za-z0-9_-]{1,160}$/.test(raw.request_uuid)
    )
      throw new Error('response');
    return { requestId: raw.request_uuid };
  } catch {
    throw new PhoneProviderError(
      'Vobiz accepted the request but returned an unrecognised response. Check Vobiz before redialling.',
      true,
    );
  }
}

export async function hangupVobizCall(
  config: PhoneConfiguration,
  callId: string,
  fetcher: FetchLike = fetch,
): Promise<void> {
  const response = await fetcher(
    `https://api.vobiz.ai/api/v1/Account/${encodeURIComponent(config.authId)}/Call/${encodeURIComponent(callId)}/`,
    {
      method: 'DELETE',
      headers: { 'X-Auth-ID': config.authId, 'X-Auth-Token': config.authToken },
      signal: AbortSignal.timeout(8_000),
      redirect: 'error',
    },
  );
  await response.body?.cancel().catch(() => undefined);
  if (!response.ok && response.status !== 404)
    throw new PhoneProviderError(`Vobiz did not confirm hangup (HTTP ${response.status}).`);
}

/** Bound provider JSON before parsing. Neither a proxy error nor generated audio may exhaust memory. */
export async function readLimitedJson(response: Response, maximum: number): Promise<unknown> {
  const declared = Number(response.headers.get('content-length'));
  if (declared > maximum) {
    await response.body?.cancel();
    throw new Error('Provider response too large.');
  }
  if (!response.body) throw new Error('Empty provider response.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maximum) throw new Error('Provider response too large.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
