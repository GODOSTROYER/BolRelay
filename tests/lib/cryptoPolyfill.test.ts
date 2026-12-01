import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { installRandomUUID } from '../../src/lib/cryptoPolyfill';

const insecureCrypto = () =>
  ({
    getRandomValues: (bytes: Uint8Array<ArrayBuffer>) => globalThis.crypto.getRandomValues(bytes),
  }) as unknown as Crypto;

describe('crypto.randomUUID on plain http', () => {
  it('makes distinct RFC 4122 version 4 identifiers from getRandomValues', () => {
    const target = insecureCrypto();
    installRandomUUID(target);
    const ids = Array.from({ length: 500 }, () => target.randomUUID());
    expect(new Set(ids).size).toBe(500);
    for (const id of ids)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it.each([
    [0x00, '00000000-0000-4000-8000-000000000000'],
    [0xff, 'ffffffff-ffff-4fff-bfff-ffffffffffff'],
  ])('sets the version and variant bits and keeps leading zeros (%i)', (byte, expected) => {
    const target = { getRandomValues: (bytes: Uint8Array) => bytes.fill(byte) } as never as Crypto;
    installRandomUUID(target);
    expect(target.randomUUID()).toBe(expected);
  });

  it('leaves a native implementation alone and tolerates a missing crypto object', () => {
    const native = vi.fn();
    const target = { randomUUID: native } as unknown as Crypto;
    installRandomUUID(target);
    expect(target.randomUUID).toBe(native);
    vi.stubGlobal('crypto', undefined);
    expect(() => installRandomUUID()).not.toThrow();
    vi.unstubAllGlobals();
  });

  it('is the first import of the app', () => {
    const main = readFileSync(new URL('../../src/main.tsx', import.meta.url), 'utf8');
    expect(main.match(/^import .*$/m)?.[0]).toBe("import './lib/cryptoPolyfill';");
  });
});
