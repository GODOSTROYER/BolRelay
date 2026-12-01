import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
  rewrites: { source: string; destination: string }[];
};

describe('Vercel routing', () => {
  it('keeps the phone API rewrite first', () => {
    expect(config.rewrites[0]).toEqual({
      source: '/api/phone/:path*',
      destination: '/api/phone?phonePath=:path*',
    });
  });

  it('serves the app for page paths but never for API or asset paths', () => {
    const page = config.rewrites.find((rewrite) => rewrite.destination === '/index.html')!;
    const matches = (path: string) => new RegExp(`^${page.source}$`).test(path);
    expect(['/', '/call/abc', '/assets-info'].map(matches)).toEqual([true, true, true]);
    expect(['/assets/index-old.js', '/api/health'].map(matches)).toEqual([false, false]);
  });

  it('caches only built assets for a year', () => {
    const cached = config.headers.filter((entry) =>
      entry.headers.some((header) => header.key === 'Cache-Control'),
    );
    expect(cached).toEqual([
      {
        source: '/assets/(.*)',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ]);
  });
});
