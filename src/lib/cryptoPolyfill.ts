/**
 * Browsers only offer crypto.randomUUID on https and localhost. On plain http the app would
 * otherwise crash, so build the same RFC 4122 version 4 identifier from crypto.getRandomValues.
 */
export function installRandomUUID(target: Crypto | undefined = globalThis.crypto): void {
  if (!target || typeof target.randomUUID === 'function') return;
  Object.defineProperty(target, 'randomUUID', {
    configurable: true,
    writable: true,
    value: () => {
      const bytes = target.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6]! & 0x0f) | 0x40;
      bytes[8] = (bytes[8]! & 0x3f) | 0x80;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    },
  });
}

installRandomUUID();
