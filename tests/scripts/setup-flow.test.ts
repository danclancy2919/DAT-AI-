import { EventEmitter } from 'node:events';
import { describe, it, expect, vi } from 'vitest';
import {
  parseSetupArgs, applyOauthOverride, reconcileDatabase, resolveAccessKey, createAsk,
  StepError, InputEndedError, InterruptedError,
} from '../../scripts/setup-lib.mjs';

const ID = '3f2a9c1e-5b7d-4e8a-9a1b-0c2d3e4f5a6b';
const OTHER = '9f2a9c1e-5b7d-4e8a-9a1b-0c2d3e4f5a6b';
const ZERO = '00000000-0000-0000-0000-000000000000';
const toml = (id: string) => `[[d1_databases]]\nbinding = "DB"\ndatabase_id = "${id}"\n`;

describe('parseSetupArgs', () => {
  it('defaults', () => {
    expect(parseSetupArgs([], {})).toEqual({ dryRun: false, skipDeploy: false, showKey: false, oauthClientId: null, datMatch: null, stateFile: null });
  });
  it('parses every flag, with a space or =', () => {
    const o = parseSetupArgs(['--dry-run', '--skip-deploy', '--show-key', '--oauth-client-id', '1-a.apps.googleusercontent.com', '--dat-match=http://localhost:8765/*', '--state-file', 'x.json'], {});
    expect(o).toEqual({ dryRun: true, skipDeploy: true, showKey: true, oauthClientId: '1-a.apps.googleusercontent.com', datMatch: 'http://localhost:8765/*', stateFile: 'x.json' });
  });
  it('an unknown option is an error that lists the valid ones', () => {
    expect(() => parseSetupArgs(['--nope'], {})).toThrow(/--dry-run/);
  });
  it('npm swallows --dry-run without "--": npm_config_dry_run=true acts as --dry-run', () => {
    expect(parseSetupArgs([], { npm_config_dry_run: 'true' }).dryRun).toBe(true);
    expect(parseSetupArgs([], { npm_config_dry_run: 'false' }).dryRun).toBe(false);
    expect(parseSetupArgs([], { npm_config_dry_run: '' }).dryRun).toBe(false);
  });
  it('other swallowed flags are recovered from npm_config_* too, and argv wins', () => {
    const o = parseSetupArgs([], { npm_config_skip_deploy: 'true', npm_config_show_key: 'true', npm_config_oauth_client_id: '1-a.apps.googleusercontent.com' });
    expect(o.skipDeploy).toBe(true);
    expect(o.showKey).toBe(true);
    expect(o.oauthClientId).toBe('1-a.apps.googleusercontent.com');
    expect(parseSetupArgs(['--oauth-client-id', '2-b.apps.googleusercontent.com'], { npm_config_oauth_client_id: '1-a.apps.googleusercontent.com' }).oauthClientId).toBe('2-b.apps.googleusercontent.com');
  });
  it('a missing value becomes an empty string (so validation can complain)', () => {
    expect(parseSetupArgs(['--oauth-client-id'], {}).oauthClientId).toBe('');
  });
});

describe('applyOauthOverride', () => {
  it('a different id updates the state and clears steps 7 and 8', () => {
    const s: any = { oauthClientId: '1-a.apps.googleusercontent.com', done: { oauth: true, build: true, deploy: true } };
    expect(applyOauthOverride(s, '2-b.apps.googleusercontent.com')).toBe(true);
    expect(s.oauthClientId).toBe('2-b.apps.googleusercontent.com');
    expect(s.done).toEqual({ deploy: true });
  });
  it('the same id changes nothing', () => {
    const s: any = { oauthClientId: '1-a.apps.googleusercontent.com', done: { oauth: true, build: true } };
    expect(applyOauthOverride(s, '1-a.apps.googleusercontent.com')).toBe(false);
    expect(s.done).toEqual({ oauth: true, build: true });
  });
  it('a first id (no previous) counts as a change', () => {
    const s: any = { done: {} };
    expect(applyOauthOverride(s, '1-a.apps.googleusercontent.com')).toBe(true);
  });
});

describe('reconcileDatabase', () => {
  it('neither toml nor state has an id: create', () => expect(reconcileDatabase(toml(ZERO), undefined).action).toBe('create'));
  it('toml configured, no state id: ok with the toml id', () => expect(reconcileDatabase(toml(ID), undefined)).toMatchObject({ action: 'ok', id: ID }));
  it('toml configured and equal to the state: ok', () => expect(reconcileDatabase(toml(ID), ID)).toMatchObject({ action: 'ok', id: ID }));
  it('placeholder toml but the state has an id: restore it', () => expect(reconcileDatabase(toml(ZERO), ID)).toMatchObject({ action: 'restore', id: ID }));
  it('different real ids: conflict (never guess)', () => {
    expect(reconcileDatabase(toml(ID), OTHER)).toMatchObject({ action: 'conflict', tomlId: ID, stateId: OTHER });
  });
  it('a junk state id is ignored', () => expect(reconcileDatabase(toml(ZERO), 'junk').action).toBe('create'));
});

describe('resolveAccessKey', () => {
  const secretList = (names: string[]) => JSON.stringify(names.map((name) => ({ name, type: 'secret_text' })));
  const make = (over: Record<string, any> = {}) => {
    const said: string[] = [];
    const deps = {
      listSecrets: vi.fn(() => secretList([])),
      verifyKey: vi.fn(async (k: string) => ({ ok: k === 'REAL-KEY', detail: 'HTTP 401' })),
      ask: vi.fn(async () => ''),
      say: (s: string) => said.push(s),
      generate: vi.fn(() => 'GENERATED'),
      ...over,
    };
    return { deps, said };
  };

  it('fresh Worker (list parsed, no ACCESS_KEY): generates silently, asks nothing', async () => {
    const { deps } = make();
    expect(await resolveAccessKey(deps)).toEqual({ key: 'GENERATED', existing: false, rotated: false });
    expect(deps.ask).not.toHaveBeenCalled();
    expect(deps.verifyKey).not.toHaveBeenCalled();
  });
  it('a different secret only (no ACCESS_KEY) still counts as fresh', async () => {
    const { deps } = make({ listSecrets: () => secretList(['OTHER']) });
    expect((await resolveAccessKey(deps)).rotated).toBe(false);
    expect(deps.ask).not.toHaveBeenCalled();
  });
  it('ACCESS_KEY exists + user pastes the right key: reuse, nothing generated', async () => {
    const { deps } = make({ listSecrets: () => secretList(['ACCESS_KEY']), ask: vi.fn(async () => 'REAL-KEY') });
    expect(await resolveAccessKey(deps)).toEqual({ key: 'REAL-KEY', existing: true, rotated: false });
    expect(deps.generate).not.toHaveBeenCalled();
    expect(deps.verifyKey).toHaveBeenCalledWith('REAL-KEY');
  });
  it('ACCESS_KEY exists + wrong key then right key: re-asks', async () => {
    const answers = ['nope', 'REAL-KEY'];
    const { deps } = make({ listSecrets: () => secretList(['ACCESS_KEY']), ask: vi.fn(async () => answers.shift()) });
    expect((await resolveAccessKey(deps)).key).toBe('REAL-KEY');
    expect(deps.ask).toHaveBeenCalledTimes(2);
  });
  it('ACCESS_KEY exists + three wrong keys: stops, never rotates', async () => {
    const { deps } = make({ listSecrets: () => secretList(['ACCESS_KEY']), ask: vi.fn(async () => 'bad') });
    await expect(resolveAccessKey(deps)).rejects.toBeInstanceOf(StepError);
    expect(deps.ask).toHaveBeenCalledTimes(3);
    expect(deps.generate).not.toHaveBeenCalled();
  });
  it('ACCESS_KEY exists + ROTATE: generates a new key and says so', async () => {
    const { deps, said } = make({ listSecrets: () => secretList(['ACCESS_KEY']), ask: vi.fn(async () => 'ROTATE') });
    expect(await resolveAccessKey(deps)).toEqual({ key: 'GENERATED', existing: false, rotated: true });
    expect(said.join('\n')).toMatch(/logged out|log.*out/i);
    expect(said.join('\n')).toMatch(/Options/);
  });
  it('the prompt itself warns about rotating', async () => {
    const { deps, said } = make({ listSecrets: () => secretList(['ACCESS_KEY']), ask: vi.fn(async () => 'ROTATE') });
    await resolveAccessKey(deps);
    expect(said.join('\n') + (deps.ask.mock.calls[0] as any[])[0]).toMatch(/ROTATE/);
    expect(said.join('\n')).toMatch(/dashboard/i);
  });
  it('unknown (list failed / not JSON): treated like exists', async () => {
    const { deps } = make({ listSecrets: () => null, ask: vi.fn(async () => 'ROTATE') });
    expect((await resolveAccessKey(deps)).rotated).toBe(true);
    expect(deps.ask).toHaveBeenCalledTimes(1);
    const { deps: d2 } = make({ listSecrets: () => 'Error: boom', ask: vi.fn(async () => 'REAL-KEY') });
    expect((await resolveAccessKey(d2)).existing).toBe(true);
  });
  it('ROTATE must be typed exactly; anything else is treated as a pasted key', async () => {
    const answers = ['rotate', 'ROTATE'];
    const { deps } = make({ listSecrets: () => null, ask: vi.fn(async () => answers.shift()) });
    const r = await resolveAccessKey(deps);
    expect(r.rotated).toBe(true);
    expect(deps.verifyKey).toHaveBeenCalledWith('rotate');
  });
  it('never prints a pasted key', async () => {
    const { deps, said } = make({ listSecrets: () => null, ask: vi.fn(async () => 'REAL-KEY') });
    await resolveAccessKey(deps);
    expect(said.join('\n')).not.toContain('REAL-KEY');
  });
});

describe('createAsk', () => {
  const fakeRl = (onQuestion: (rl: EventEmitter & Record<string, any>, q: string) => Promise<string> | void) => {
    const rls: any[] = [];
    const createInterface = vi.fn(() => {
      const rl: any = new EventEmitter();
      rl.closed = false;
      rl.close = vi.fn(() => { if (!rl.closed) { rl.closed = true; rl.emit('close'); } });
      rl.question = vi.fn((q: string) => onQuestion(rl, q) ?? new Promise(() => {}));
      rls.push(rl);
      return rl;
    });
    return { createInterface, rls };
  };

  it('returns the trimmed answer and closes the interface right after (one interface per question)', async () => {
    const { createInterface, rls } = fakeRl(async () => '  hello  ');
    const ask = createAsk({ createInterface, input: {}, output: {} });
    expect(await ask('q1: ')).toBe('hello');
    expect(await ask('q2: ')).toBe('hello');
    expect(createInterface).toHaveBeenCalledTimes(2);
    expect(rls.every((r) => r.closed)).toBe(true);
  });
  it('end of input (EOF) rejects with InputEndedError', async () => {
    const { createInterface } = fakeRl((rl) => { setTimeout(() => rl.close(), 0); });
    await expect(createAsk({ createInterface, input: {}, output: {} })('q: ')).rejects.toBeInstanceOf(InputEndedError);
  });
  it('Ctrl+C rejects with InterruptedError and closes the interface', async () => {
    const { createInterface, rls } = fakeRl((rl) => { setTimeout(() => rl.emit('SIGINT'), 0); });
    await expect(createAsk({ createInterface, input: {}, output: {} })('q: ')).rejects.toBeInstanceOf(InterruptedError);
    expect(rls[0].closed).toBe(true);
  });
  it('InputEndedError is a StepError (clean "fix and re-run" exit); InterruptedError is not', () => {
    expect(new InputEndedError()).toBeInstanceOf(StepError);
    expect(new InterruptedError()).not.toBeInstanceOf(StepError);
  });
});
