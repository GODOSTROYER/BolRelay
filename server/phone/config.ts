/** Server-only configuration. Status responses never contain credentials. */
export interface PhoneConfiguration {
  authId: string;
  authToken: string;
  callerId: string;
  publicUrl: string;
  sessionSecret: string;
  allowedNumbers: ReadonlySet<string>;
  sarvamApiKey: string;
  sttModel: 'saaras:v3' | 'saaras:v4';
  ttsModel: 'bulbul:v3' | 'bulbul:v4-flash';
  ttsSpeaker?: string;
  maxCallSeconds: number;
  maxConcurrentCalls: number;
}

export interface PhoneConfigurationStatus {
  configured: boolean;
  missing: string[];
  invalid: string[];
  inboundNumber: string | null;
  provider: 'vobiz';
  speechProvider: 'sarvam';
}

/** Normalise the two E.164 spellings used by Vobiz, without accepting dial lists or SIP URIs. */
export function normalizePhoneNumber(value: string): string | null {
  const number = value.trim();
  return /^\+?[1-9]\d{7,14}$/.test(number) ? `+${number.replace(/^\+/, '')}` : null;
}

function configuration(env: NodeJS.ProcessEnv): {
  value: PhoneConfiguration | null;
  status: PhoneConfigurationStatus;
} {
  const required = [
    'VOBIZ_AUTH_ID',
    'VOBIZ_AUTH_TOKEN',
    'VOBIZ_CALLER_ID',
    'BOLRELAY_PUBLIC_URL',
    'BOLRELAY_PHONE_SECRET',
    'BOLRELAY_PHONE_ALLOWED_NUMBERS',
    'SARVAM_API_KEY',
  ];
  const missing = required.filter((name) => !env[name]?.trim());
  const invalid: string[] = [];
  const callerId = normalizePhoneNumber(env.VOBIZ_CALLER_ID ?? '');
  if (env.VOBIZ_CALLER_ID && !callerId) invalid.push('VOBIZ_CALLER_ID');
  let publicUrl = '';
  if (env.BOLRELAY_PUBLIC_URL) {
    try {
      const url = new URL(env.BOLRELAY_PUBLIC_URL.trim());
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.pathname !== '/'
      )
        throw new Error('origin');
      publicUrl = url.origin;
    } catch {
      invalid.push('BOLRELAY_PUBLIC_URL');
    }
  }
  const sessionSecret = env.BOLRELAY_PHONE_SECRET?.trim() ?? '';
  if (sessionSecret && sessionSecret.length < 32) invalid.push('BOLRELAY_PHONE_SECRET');
  const authId = env.VOBIZ_AUTH_ID?.trim() ?? '';
  if (authId && !/^[A-Za-z0-9_-]{1,120}$/.test(authId)) invalid.push('VOBIZ_AUTH_ID');
  const numberInputs = (env.BOLRELAY_PHONE_ALLOWED_NUMBERS ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);
  const numbers = numberInputs.map(normalizePhoneNumber);
  if (numberInputs.length > 50 || numbers.some((n) => !n))
    invalid.push('BOLRELAY_PHONE_ALLOWED_NUMBERS');
  const allowedNumbers = new Set(numbers.filter((n): n is string => n !== null));
  if (
    env.BOLRELAY_PHONE_ALLOWED_NUMBERS &&
    !allowedNumbers.size &&
    !invalid.includes('BOLRELAY_PHONE_ALLOWED_NUMBERS')
  )
    invalid.push('BOLRELAY_PHONE_ALLOWED_NUMBERS');
  const sttModel = env.SARVAM_STT_MODEL?.trim() || 'saaras:v4';
  if (!['saaras:v3', 'saaras:v4'].includes(sttModel)) invalid.push('SARVAM_STT_MODEL');
  const ttsModel = env.SARVAM_TTS_MODEL?.trim() || 'bulbul:v4-flash';
  if (!['bulbul:v3', 'bulbul:v4-flash'].includes(ttsModel)) invalid.push('SARVAM_TTS_MODEL');
  const ttsSpeaker = env.SARVAM_TTS_SPEAKER?.trim() || undefined;
  if (ttsSpeaker && !/^[a-z][a-z0-9_]{0,99}$/.test(ttsSpeaker)) invalid.push('SARVAM_TTS_SPEAKER');
  const maxCallSeconds = Number(env.BOLRELAY_PHONE_MAX_SECONDS || 600);
  if (!Number.isInteger(maxCallSeconds) || maxCallSeconds < 30 || maxCallSeconds > 1800)
    invalid.push('BOLRELAY_PHONE_MAX_SECONDS');
  const maxConcurrentCalls = Number(env.BOLRELAY_PHONE_MAX_CALLS || 3);
  if (!Number.isInteger(maxConcurrentCalls) || maxConcurrentCalls < 1 || maxConcurrentCalls > 10)
    invalid.push('BOLRELAY_PHONE_MAX_CALLS');
  const configured = !missing.length && !invalid.length;
  const status: PhoneConfigurationStatus = {
    configured,
    missing,
    invalid,
    inboundNumber: callerId,
    provider: 'vobiz',
    speechProvider: 'sarvam',
  };
  return {
    status,
    value: configured
      ? {
          authId,
          authToken: env.VOBIZ_AUTH_TOKEN!.trim(),
          callerId: callerId!,
          publicUrl,
          sessionSecret,
          allowedNumbers,
          sarvamApiKey: env.SARVAM_API_KEY!.trim(),
          sttModel: sttModel as PhoneConfiguration['sttModel'],
          ttsModel: ttsModel as PhoneConfiguration['ttsModel'],
          ttsSpeaker,
          maxCallSeconds,
          maxConcurrentCalls,
        }
      : null,
  };
}

export function readPhoneConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): PhoneConfiguration | null {
  return configuration(env).value;
}

export function phoneConfigurationStatus(
  env: NodeJS.ProcessEnv = process.env,
): PhoneConfigurationStatus {
  return configuration(env).status;
}
