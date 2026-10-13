import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, it, expect } from 'vitest';
import { buildManifest } from '../../scripts/manifest.mjs';
import { makeIcon } from '../../scripts/make-icon.mjs';

const base = JSON.parse(readFileSync('extension/manifest.base.json', 'utf8'));
const cfg = { datMatches: ['https://one.dat.com/*'], apiOrigin: 'https://dat.example.workers.dev', oauthClientId: 'abc.apps.googleusercontent.com' };

describe('buildManifest', () => {
  it('injects the DAT match pattern, API origin and OAuth client id', () => {
    const m = buildManifest(base, cfg);
    expect(m.host_permissions).toEqual(expect.arrayContaining([
      'https://one.dat.com/*', 'https://dat.example.workers.dev/*', 'https://gmail.googleapis.com/*', 'https://ntfy.sh/*',
    ]));
    expect(m.host_permissions.length).toBe(4);
    expect(m.content_scripts.every((c: any) => c.matches.length === 1 && c.matches[0] === 'https://one.dat.com/*')).toBe(true);
    expect(m.oauth2.client_id).toBe(cfg.oauthClientId);
    expect(m.key).toBeUndefined();
  });
  it('adds the key when given and does not mutate the base', () => {
    const before = JSON.stringify(base);
    expect(buildManifest(base, { ...cfg, key: 'MIIB' }).key).toBe('MIIB');
    expect(JSON.stringify(base)).toBe(before);
  });
  it('only requests the two Gmail scopes (send + read)', () => {
    expect(base.oauth2.scopes).toEqual([
      'https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly',
    ]);
  });
  it('rejects a bad config with every problem listed', () => {
    expect(() => buildManifest(base, { datMatches: [], apiOrigin: 'https://x.dev/path', oauthClientId: '' })).toThrow(/datMatches[\s\S]*apiOrigin[\s\S]*oauthClientId/);
    expect(() => buildManifest(base, { ...cfg, apiOrigin: 'http://example.com' })).toThrow(/apiOrigin/);
  });
  it('allows http://localhost for the API origin', () => {
    expect(() => buildManifest(base, { ...cfg, apiOrigin: 'http://localhost:8787' })).not.toThrow();
  });
});

describe('makeIcon', () => {
  it('produces a valid PNG of the requested size', () => {
    const png = makeIcon(128);
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(png.readUInt32BE(16)).toBe(128); // IHDR width
    expect(png.readUInt32BE(20)).toBe(128); // IHDR height
    const idatLen = png.readUInt32BE(33);
    expect(png.subarray(37, 41).toString('ascii')).toBe('IDAT');
    expect(inflateSync(png.subarray(41, 41 + idatLen)).length).toBe(128 * (1 + 128 * 3));
  });
});

describe('buildManifest validation is strict', () => {
  const badOrigins = ['https://*', 'https://x.dev?q=1', 'https://x.dev#f', 'https://u@x.dev', 'https://x.dev:abc', 'https://x.dev/'];
  it.each(badOrigins)('rejects apiOrigin %s', (apiOrigin) => {
    expect(() => buildManifest(base, { ...cfg, apiOrigin })).toThrow(/apiOrigin/);
  });
  it.each(['https://dat.example.workers.dev', 'http://localhost:8787'])('accepts apiOrigin %s', (apiOrigin) => {
    expect(() => buildManifest(base, { ...cfg, apiOrigin })).not.toThrow();
  });
  it.each(['<all_urls>', '*://*/*', 'https://one.dat.com', 42])('rejects datMatches entry %s', (entry) => {
    expect(() => buildManifest(base, { ...cfg, datMatches: [entry as any] })).toThrow(/datMatches/);
    expect(() => buildManifest(base, { ...cfg, datMatches: ['https://one.dat.com/*', entry as any] })).toThrow(/datMatches/);
  });
  it.each(['https://one.dat.com/*', 'https://*.dat.com/*', 'http://localhost:8765/*'])('accepts datMatches entry %s', (entry) => {
    expect(() => buildManifest(base, { ...cfg, datMatches: [entry] })).not.toThrow();
  });
});

describe('buildManifest key check (final fix)', () => {
  it('rejects a key that is not base64, such as the example placeholder', () => {
    const example = JSON.parse(readFileSync('extension/build.config.example.json', 'utf8'));
    expect(() => buildManifest(base, { ...cfg, key: example.key })).toThrow(/key/);
    expect(() => buildManifest(base, { ...cfg, key: 'abc def' })).toThrow(/key/);
    expect(buildManifest(base, { ...cfg, key: 'MIIBIjANBgkq+/w==' }).key).toBe('MIIBIjANBgkq+/w==');
  });
});
