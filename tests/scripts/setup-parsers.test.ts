import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  secretListHas, explainWranglerFailure, validateDatMatch, normalizeSiteOrigin, describeVerifyFailure,
} from '../../scripts/setup-lib.mjs';
import { buildManifest } from '../../scripts/manifest.mjs';

describe('secretListHas', () => {
  it('true / false from the JSON list', () => {
    expect(secretListHas('[{"name":"ACCESS_KEY","type":"secret_text"}]', 'ACCESS_KEY')).toBe(true);
    expect(secretListHas('[{"name":"OTHER","type":"secret_text"}]', 'ACCESS_KEY')).toBe(false);
    expect(secretListHas('[]', 'ACCESS_KEY')).toBe(false);
  });
  it('tolerates a banner and warnings in front of the JSON', () => {
    expect(secretListHas('wrangler 4.1 [WARNING] something\n[\n  {"name":"ACCESS_KEY","type":"secret_text"}\n]\n', 'ACCESS_KEY')).toBe(true);
  });
  it.each([['empty', ''], ['not json', 'Error: not logged in'], ['object', '{"name":"ACCESS_KEY"}'], ['broken', '[{"name":']])('null (unknown): %s', (_n, text) => {
    expect(secretListHas(text, 'ACCESS_KEY')).toBeNull();
  });
});

describe('explainWranglerFailure', () => {
  it('no workers.dev subdomain', () => {
    const t = explainWranglerFailure('X [ERROR] You need to register a workers.dev subdomain before publishing to workers.dev [code: 10063]');
    expect(t).toMatch(/dash\.cloudflare\.com/);
    expect(t).toMatch(/Workers & Pages/);
    expect(t).toMatch(/subdomain/);
    expect(t).toMatch(/npm run setup/);
  });
  it('unverified email', () => {
    const t = explainWranglerFailure('Please verify your email address before creating a Worker.');
    expect(t).toMatch(/verif/i);
    expect(t).toMatch(/npm run setup/);
  });
  it('several accounts in non-interactive mode', () => {
    const t = explainWranglerFailure('More than one account available but unable to select one in non-interactive mode. Please set the appropriate `account_id` or CLOUDFLARE_ACCOUNT_ID');
    expect(t).toContain('CLOUDFLARE_ACCOUNT_ID');
    expect(t).toMatch(/Account ID/);
  });
  it.each(['', 'some other error', 'Authentication error [code: 10000]'])('null for %j', (s) => {
    expect(explainWranglerFailure(s)).toBeNull();
  });
});

describe('validateDatMatch (same rule as buildManifest)', () => {
  const base = JSON.parse(readFileSync('extension/manifest.base.json', 'utf8'));
  const cfg = { apiOrigin: 'https://dat.example.workers.dev', oauthClientId: 'a.apps.googleusercontent.com' };
  const cases = ['https://one.dat.com/*', 'http://localhost:8765/*', 'https://*.dat.com/*', '*://one.dat.com/*', '*', '<all_urls>', 'one.dat.com', 'https://*/*', '', 'https://one.dat.com'];
  it.each(cases)('agrees with buildManifest for %j', (m) => {
    let manifestAccepts = true;
    try { buildManifest(base, { ...cfg, datMatches: [m] }); } catch { manifestAccepts = false; }
    expect(validateDatMatch(m)).toBe(manifestAccepts);
  });
  it('rejects non-strings', () => expect(validateDatMatch(undefined as unknown as string)).toBe(false));
});

describe('normalizeSiteOrigin', () => {
  it.each([
    ['https://my-site.me.workers.dev', 'https://my-site.me.workers.dev'],
    ['https://my-site.me.workers.dev/', 'https://my-site.me.workers.dev'],
    ['  https://My-Site.me.workers.dev// ', 'https://my-site.me.workers.dev'],
  ])('accepts %j', (i, want) => expect(normalizeSiteOrigin(i)).toBe(want));
  it.each(['', 'http://my-site.me.workers.dev', 'https://x.dev/path', 'https://x.dev/?a=1', 'https://x.dev#top', 'https://x.dev?a', 'my-site', 'https://', 'https://a b.dev', 'https://*.dev'])('rejects %j', (i) => {
    expect(normalizeSiteOrigin(i)).toBeNull();
  });
});

describe('describeVerifyFailure', () => {
  it('401', () => expect(describeVerifyFailure({ status: 401, body: '' })).toMatch(/rejected the access key/));
  it('500 with the missing-key message', () => {
    expect(describeVerifyFailure({ status: 500, body: '{"errors":["server is missing ACCESS_KEY"]}' })).toMatch(/no access key/i);
  });
  it('other 500 is a generic server error', () => {
    const t = describeVerifyFailure({ status: 500, body: '{"errors":["internal error"]}' });
    expect(t).toMatch(/internal error/i);
    expect(t).not.toMatch(/no access key/i);
  });
  it('network error and odd status', () => {
    expect(describeVerifyFailure({ error: 'fetch failed' })).toMatch(/could not reach.*fetch failed/);
    expect(describeVerifyFailure({ status: 404, body: '' })).toContain('404');
  });
});
