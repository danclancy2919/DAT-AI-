import { spawnSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';
import {
  parseD1DatabaseId, setDatabaseId, isDatabaseConfigured, parseWorkerUrl, randomHex, randomNtfyTopic,
  validateOAuthClientId, mergeBuildConfig, settingsPatch, buildSummary,
  findD1DatabaseByName, isWhoamiSignedIn, extensionIdFromKey,
} from '../../scripts/setup-lib.mjs';
import { defaultSettings, validateSettings } from '../../shared/settings';

const ZERO = '00000000-0000-0000-0000-000000000000';
const ID = '3f2a9c1e-5b7d-4e8a-9a1b-0c2d3e4f5a6b';
const toml = (id: string) => `name = "dat-load-monitor"\n\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "dat-monitor"\ndatabase_id = "${id}"\nmigrations_dir = "migrations"\n`;

describe('parseD1DatabaseId', () => {
  it.each([
    ['toml snippet', `Successfully created DB 'dat-monitor'\n\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "dat-monitor"\ndatabase_id = "${ID}"\n`, ID],
    ['json uuid', `{ "uuid": "${ID}", "name": "dat-monitor" }`, ID],
    ['json database_id', `{"database_id":"${ID}"}`, ID],
    ['uppercase is normalised', `database_id = "${ID.toUpperCase()}"`, ID],
  ])('%s', (_n, text, want) => expect(parseD1DatabaseId(text)).toBe(want));
  it.each([['empty', ''], ['no id', 'Successfully created'], ['not a uuid', 'database_id = "abc"']])('returns null: %s', (_n, text) => {
    expect(parseD1DatabaseId(text)).toBeNull();
  });
});

describe('setDatabaseId / isDatabaseConfigured', () => {
  it('replaces the placeholder and an already-set id, touching nothing else', () => {
    expect(setDatabaseId(toml(ZERO), ID)).toBe(toml(ID));
    expect(setDatabaseId(toml('11111111-1111-1111-1111-111111111111'), ID)).toBe(toml(ID));
  });
  it('keeps CRLF line endings', () => {
    expect(setDatabaseId(toml(ZERO).replace(/\n/g, '\r\n'), ID)).toBe(toml(ID).replace(/\n/g, '\r\n'));
  });
  it('throws when there is no database_id line', () => {
    expect(() => setDatabaseId('name = "x"\n', ID)).toThrow(/database_id/);
  });
  it('refuses a value that is not a uuid', () => {
    expect(() => setDatabaseId(toml(ZERO), 'nope')).toThrow(/uuid/i);
  });
  it('isDatabaseConfigured', () => {
    expect(isDatabaseConfigured(toml(ZERO))).toBe(false);
    expect(isDatabaseConfigured(toml(ID))).toBe(true);
    expect(isDatabaseConfigured('name = "x"\n')).toBe(false);
  });
});

describe('parseWorkerUrl', () => {
  it.each([
    ['plain', 'Deployed dat-load-monitor triggers\n  https://dat-load-monitor.jane.workers.dev\nCurrent Version ID: x', 'https://dat-load-monitor.jane.workers.dev'],
    ['trailing slash', 'see https://dat-load-monitor.jane.workers.dev/ now', 'https://dat-load-monitor.jane.workers.dev'],
    ['trailing period', 'live at https://dat-load-monitor.jane.workers.dev.', 'https://dat-load-monitor.jane.workers.dev'],
    ['first one wins', 'https://a.b.workers.dev and https://c.d.workers.dev', 'https://a.b.workers.dev'],
    ['ignores other hosts', 'https://dash.cloudflare.com/x https://x.y.workers.dev', 'https://x.y.workers.dev'],
  ])('%s', (_n, text, want) => expect(parseWorkerUrl(text)).toBe(want));
  it.each([['empty', ''], ['other host', 'https://example.com'], ['http', 'http://a.b.workers.dev'], ['no subdomain', 'https://workers.dev']])('null: %s', (_n, text) => {
    expect(parseWorkerUrl(text)).toBeNull();
  });
});

describe('random helpers', () => {
  it('randomHex has the right length and charset and is not repeated', () => {
    expect(randomHex()).toMatch(/^[0-9a-f]{48}$/);
    expect(randomHex(8)).toMatch(/^[0-9a-f]{16}$/);
    expect(randomHex()).not.toBe(randomHex());
  });
  it('randomNtfyTopic matches the app topic rule, and differs per call', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const t = randomNtfyTopic();
      expect(t).toMatch(/^dat-monitor-[a-z0-9]{12}$/);
      expect(t).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
      seen.add(t);
    }
    expect(seen.size).toBe(50);
  });
  it('a generated topic passes the real settings validation', () => {
    const r = validateSettings({ ...defaultSettings(), alerts: { ntfyTopic: randomNtfyTopic(), desktop: true } });
    expect(r.ok).toBe(true);
  });
});

describe('validateOAuthClientId', () => {
  it.each(['123-abc.apps.googleusercontent.com', '1234567890-abcdef123.apps.googleusercontent.com'])('accepts %s', (s) => {
    expect(validateOAuthClientId(s)).toBe(true);
  });
  it.each(['', 'foo', '123-abc.apps.googleusercontent.com.evil.com', 'x123-abc.apps.googleusercontent.com', '123-ABC.apps.googleusercontent.com',
    ' 123-abc.apps.googleusercontent.com', '123-abc.apps.googleusercontent.com\n', '-abc.apps.googleusercontent.com'])('rejects %j', (s) => {
    expect(validateOAuthClientId(s)).toBe(false);
  });
  it('rejects non-strings', () => {
    expect(validateOAuthClientId(undefined as unknown as string)).toBe(false);
  });
});

describe('mergeBuildConfig', () => {
  it('defaults datMatches and works without an existing file', () => {
    expect(mergeBuildConfig(null, { apiOrigin: 'https://a.b.workers.dev' })).toEqual({
      datMatches: ['https://one.dat.com/*'], apiOrigin: 'https://a.b.workers.dev',
    });
  });
  it('keeps existing values the patch does not set', () => {
    const r = mergeBuildConfig({ key: 'K', datMatches: ['http://localhost:8765/*'], apiOrigin: 'old' }, { apiOrigin: 'new', oauthClientId: 'c' });
    expect(r).toEqual({ key: 'K', datMatches: ['http://localhost:8765/*'], apiOrigin: 'new', oauthClientId: 'c' });
  });
  it('never clobbers with undefined and never returns undefined keys', () => {
    const r = mergeBuildConfig({ key: 'K', apiOrigin: 'x' }, { key: undefined, apiOrigin: undefined, oauthClientId: 'c' });
    expect(r.key).toBe('K');
    expect(r.apiOrigin).toBe('x');
    expect(Object.values(r).every((v) => v !== undefined)).toBe(true);
    expect('x' in mergeBuildConfig(null, { x: undefined })).toBe(false);
  });
  it('does not mutate its inputs', () => {
    const e = { key: 'K' };
    const p = { apiOrigin: 'a' };
    mergeBuildConfig(e, p);
    expect(e).toEqual({ key: 'K' });
    expect(p).toEqual({ apiOrigin: 'a' });
  });
});

describe('settingsPatch', () => {
  const answers = { name: 'Jane Doe', company: 'Doe Freight', mc: '123456', phone: '555-0100', ntfyTopic: 'dat-monitor-abcdef123456' };
  it('fills a fresh settings object and sets the topic', () => {
    const r: any = settingsPatch(defaultSettings(), answers);
    expect(r.profile).toEqual({ name: 'Jane Doe', company: 'Doe Freight', mc: '123456', phone: '555-0100' });
    expect(r.alerts).toEqual({ ntfyTopic: 'dat-monitor-abcdef123456', desktop: true });
    expect(validateSettings(r).ok).toBe(true);
  });
  it('leaves everything else untouched and does not mutate the input', () => {
    const cur = { ...defaultSettings(), mode: 'auto', rpmMin: 2.5 };
    const before = JSON.stringify(cur);
    const r: any = settingsPatch(cur, answers);
    expect(r.mode).toBe('auto');
    expect(r.rpmMin).toBe(2.5);
    expect(r.template).toEqual(cur.template);
    expect(JSON.stringify(cur)).toBe(before);
  });
  it('never overwrites an existing ntfy topic', () => {
    const cur = { ...defaultSettings(), alerts: { ntfyTopic: 'my-own-topic-1', desktop: false } };
    const r: any = settingsPatch(cur, answers);
    expect(r.alerts).toEqual({ ntfyTopic: 'my-own-topic-1', desktop: false });
  });
  it('empty answers do not blank existing profile fields', () => {
    const cur = { ...defaultSettings(), profile: { name: 'Old', company: 'OldCo', mc: '9', phone: '1' } };
    const r: any = settingsPatch(cur, { name: '', company: '  ', mc: '', phone: '', ntfyTopic: '' });
    expect(r.profile).toEqual({ name: 'Old', company: 'OldCo', mc: '9', phone: '1' });
    expect(r.alerts.ntfyTopic).toBe('');
  });
  it('non-empty answers override existing values, trimmed', () => {
    const cur = { ...defaultSettings(), profile: { name: 'Old', company: 'OldCo', mc: '9', phone: '1' } };
    const r: any = settingsPatch(cur, { name: ' New ', company: '', mc: '', phone: '', ntfyTopic: '' });
    expect(r.profile).toEqual({ name: 'New', company: 'OldCo', mc: '9', phone: '1' });
  });
  it('copes with missing profile/alerts objects', () => {
    const r: any = settingsPatch({ mode: 'review' }, answers);
    expect(r.profile.name).toBe('Jane Doe');
    expect(r.alerts.ntfyTopic).toBe('dat-monitor-abcdef123456');
  });
});

describe('buildSummary', () => {
  const state = {
    extensionId: 'abcdefghijklmnopabcdefghijklmnop', workerUrl: 'https://dat-load-monitor.jane.workers.dev',
    accessKey: 'SECRETKEY0123456789', ntfyTopic: 'dat-monitor-abcdef123456', profileName: 'Jane', extensionDir: 'dist/extension',
  };
  it('hides the access key by default', () => {
    const t = buildSummary(state);
    expect(t).not.toContain(state.accessKey);
    expect(t).toContain('.local/setup-state.json');
  });
  it('hides the key unless showSecret is exactly true', () => {
    expect(buildSummary({ ...state, showSecret: 'yes' })).not.toContain(state.accessKey);
  });
  it('shows the key when showSecret is true', () => {
    expect(buildSummary({ ...state, showSecret: true })).toContain(state.accessKey);
  });
  it('contains the instructions the user needs', () => {
    const t = buildSummary(state);
    for (const s of [state.extensionId, state.workerUrl, 'dist/extension', 'chrome://extensions', 'Developer mode',
      'Load unpacked', 'Sign in to Gmail', 'ntfy', 'Review', 'SETUP.md', 'section 8', 'section 9', '7 days']) {
      expect(t).toContain(s);
    }
  });
  it('shows the ntfy topic only the first time (with the key), not on re-runs', () => {
    expect(buildSummary({ ...state, showSecret: true })).toContain(state.ntfyTopic);
    expect(buildSummary(state)).not.toContain(state.ntfyTopic);
  });
  it('tells the user to back up .local and build.config.json together', () => {
    expect(buildSummary(state)).toMatch(/back up[\s\S]*\.local[\s\S]*build\.config\.json/i);
  });
  it('names a custom state file', () => {
    expect(buildSummary({ ...state, stateFile: 'x/state.json' })).toContain('x/state.json');
  });
  it('warns when the name is blank', () => {
    expect(buildSummary({ ...state, profileName: '' })).toMatch(/name.*blank|blank.*name/i);
    expect(buildSummary(state)).not.toMatch(/name is blank/i);
  });
});

describe('findD1DatabaseByName', () => {
  const list = JSON.stringify([
    { uuid: '11111111-1111-1111-1111-111111111111', name: 'other' },
    { uuid: ID, name: 'dat-monitor' },
  ]);
  it('finds the entry by name', () => expect(findD1DatabaseByName(list, 'dat-monitor')).toBe(ID));
  it('tolerates text before the JSON', () => expect(findD1DatabaseByName(`wrangler banner\n${list}\n`, 'dat-monitor')).toBe(ID));
  it.each([['missing name', list, 'nope'], ['empty', '', 'dat-monitor'], ['not json', 'oops', 'dat-monitor'], ['not an array', '{}', 'dat-monitor']])('null: %s', (_n, text, name) => {
    expect(findD1DatabaseByName(text, name)).toBeNull();
  });
});

describe('isWhoamiSignedIn (realistic output)', () => {
  const signedIn = [
    "Getting User settings...\nYou are logged in with an OAuth Token, associated with the email jane@example.com.\n| Account Name | Account ID |\n| Jane's Account | 0123456789abcdef0123456789abcdef |",
    'You are logged in with an User API Token. Unable to retrieve email for this user.',
  ];
  const signedOut = [
    'Getting User settings...\nYou are not authenticated. Please run `wrangler login`.',
    'You are not authenticated. If you do not have an account, create an account at https://dash.cloudflare.com/sign-up, then run wrangler login to sign in. Account login is required.',
    'Not logged in.',
  ];
  it.each(signedIn)('signed in: %s', (s) => expect(isWhoamiSignedIn(s)).toBe(true));
  it.each(signedOut)('signed out: %s', (s) => expect(isWhoamiSignedIn(s)).toBe(false));
});

describe('isWhoamiSignedIn', () => {
  it('true for a signed-in listing', () => expect(isWhoamiSignedIn('Getting User settings...\nYou are logged in with an OAuth Token, associated with the email jane@example.com.')).toBe(true));
  it.each(['You are not authenticated. Please run `wrangler login`.', 'Not logged in.', ''])('false: %j', (t) => {
    expect(isWhoamiSignedIn(t)).toBe(false);
  });
});

describe('extensionIdFromKey', () => {
  it('matches what gen-extension-key.mjs prints', () => {
    const r = spawnSync(process.execPath, ['scripts/gen-extension-key.mjs'], { encoding: 'utf8' });
    const out = JSON.parse(r.stdout);
    expect(extensionIdFromKey(out.key)).toBe(out.extensionId);
    expect(out.extensionId).toMatch(/^[a-p]{32}$/);
  });
  it('returns null for junk', () => {
    expect(extensionIdFromKey('')).toBeNull();
    expect(extensionIdFromKey('not base64!!')).toBeNull();
  });
});
