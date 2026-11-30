import { afterEach, describe, expect, it, vi } from 'vitest';
import { phoneConfigurationStatus, readPhoneConfiguration } from '../../server/phone/config.ts';
import { phoneCapabilities } from '../../server/phone/runtime.ts';
import { getPhoneCapabilities } from '../../src/lib/phoneApi.ts';

const carrier = {
  VOBIZ_AUTH_ID: 'test-account',
  VOBIZ_AUTH_TOKEN: 'test-carrier-key',
  VOBIZ_CALLER_ID: '+918001234567',
  BOLRELAY_PUBLIC_URL: 'https://phone.example',
  BOLRELAY_PHONE_SECRET: 's'.repeat(32),
  BOLRELAY_PHONE_ALLOWED_NUMBERS: '+919001234567',
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('environment-selected phone speech', () => {
  it.each([undefined, '', 'sarvam'])('keeps Sarvam as the default for %s', (flag) => {
    const env = { ...carrier, BOLRELAY_PHONE_SPEECH_PROVIDER: flag, SARVAM_API_KEY: 'sarvam-only' };
    expect(readPhoneConfiguration(env)?.speechProvider).toBe('sarvam');
    expect(phoneConfigurationStatus(env)).toMatchObject({
      configured: true,
      missing: [],
      invalid: [],
    });
  });

  it('enables Gnani without a Sarvam key and ignores unused Sarvam-specific settings', () => {
    const env = {
      ...carrier,
      BOLRELAY_PHONE_SPEECH_PROVIDER: ' GNANI ',
      GNANI_API_KEY: 'gnani-only',
      SARVAM_STT_MODEL: 'unused-model',
      SARVAM_TTS_MODEL: 'unused-model',
      SARVAM_TTS_SPEAKER: 'unused voice',
    };
    expect(readPhoneConfiguration(env)?.speechProvider).toBe('gnani');
    expect(phoneConfigurationStatus(env)).toMatchObject({
      configured: true,
      missing: [],
      invalid: [],
    });
    expect(readPhoneConfiguration({ ...env, BOLRELAY_PHONE_SPEECH_PROVIDER: 'sarvam' })).toBeNull();
  });

  it.each([
    ['sarvam', 'SARVAM_API_KEY', { GNANI_API_KEY: 'other-provider-key' }],
    ['gnani', 'GNANI_API_KEY', { SARVAM_API_KEY: 'other-provider-key' }],
  ])('requires the selected %s key even when the other key exists', (provider, key, other) => {
    const env = { ...carrier, ...other, BOLRELAY_PHONE_SPEECH_PROVIDER: provider };
    expect(readPhoneConfiguration(env)).toBeNull();
    expect(phoneConfigurationStatus(env)).toMatchObject({
      configured: false,
      speechProvider: provider,
      missing: [key],
    });
  });

  it('rejects an unknown flag instead of silently choosing a provider', () => {
    const env = {
      ...carrier,
      BOLRELAY_PHONE_SPEECH_PROVIDER: 'gnnai',
      SARVAM_API_KEY: 'test-sarvam-secret',
      GNANI_API_KEY: 'test-gnani-secret',
    };
    expect(readPhoneConfiguration(env)).toBeNull();
    expect(phoneConfigurationStatus(env)).toMatchObject({
      configured: false,
      speechProvider: null,
      invalid: ['BOLRELAY_PHONE_SPEECH_PROVIDER'],
    });
  });

  it.each(['sarvam', 'gnani'])(
    'reports %s through the server and client without either key',
    async (provider) => {
      const env = {
        ...carrier,
        BOLRELAY_PHONE_SPEECH_PROVIDER: provider,
        SARVAM_API_KEY: 'test-sarvam-secret',
        GNANI_API_KEY: 'test-gnani-secret',
        SARVAM_STT_MODEL: '',
        SARVAM_TTS_MODEL: '',
        SARVAM_TTS_SPEAKER: '',
        BOLRELAY_PHONE_ACCESS_TOKEN: 'operator-token'.repeat(3),
        BOLRELAY_PHONE_PARSER: 'local-rules',
        BOLRELAY_PHONE_MAX_SECONDS: '600',
        BOLRELAY_PHONE_MAX_CALLS: '2',
      };
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      const serverStatus = phoneCapabilities();
      expect(serverStatus).toMatchObject({ liveConfigured: true, speechProvider: provider });
      const json = JSON.stringify(serverStatus);
      expect(json).not.toContain(env.SARVAM_API_KEY);
      expect(json).not.toContain(env.GNANI_API_KEY);
      expect(json).not.toContain(env.VOBIZ_AUTH_TOKEN);
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(json)));
      expect(await getPhoneCapabilities()).toMatchObject({
        available: true,
        liveConfigured: true,
        speechProvider: provider,
      });
    },
  );

  it('does not claim Sarvam was selected when the status endpoint is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await getPhoneCapabilities()).toMatchObject({ available: false, speechProvider: null });
  });
});
