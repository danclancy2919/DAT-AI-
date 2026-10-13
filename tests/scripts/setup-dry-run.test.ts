import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = process.cwd();
const git = () => spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).stdout;
const SEEDED_KEY = `seeded${'f'.repeat(41)}`;

let tmp: string;
let marker: string;
let stateFile: string;
let env: NodeJS.ProcessEnv;

/** Run the script with tripwire npx/npm stubs first on PATH; any call to them writes the marker file. */
function runSetup(args: string[], extraEnv: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, ['scripts/setup.mjs', ...args], {
    cwd: root, encoding: 'utf8', input: '', timeout: 20000, env: { ...env, ...extraEnv },
  });
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'setup-dry-'));
  marker = join(tmp, 'marker.txt');
  stateFile = join(tmp, 'state.json');
  writeFileSync(stateFile, JSON.stringify({ extensionId: 'a'.repeat(32), accessKey: SEEDED_KEY, workerUrl: 'https://x.y.workers.dev', done: { key: true } }));
  for (const name of ['npx', 'npm']) {
    writeFileSync(join(tmp, `${name}.cmd`), '@echo called>> "%MARKER_FILE%"\r\n@exit /b 1\r\n');
    writeFileSync(join(tmp, name), '#!/bin/sh\necho called >> "$MARKER_FILE"\nexit 1\n', { mode: 0o755 });
  }
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  env = { ...process.env, [pathKey]: `${tmp}${delimiter}${process.env[pathKey] ?? ''}`, MARKER_FILE: marker };
  delete env.npm_config_dry_run;
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('setup --dry-run', () => {
  let before: string;
  let hadLocal: boolean;
  let r: ReturnType<typeof runSetup>;
  beforeAll(() => {
    before = git();
    hadLocal = existsSync('.local');
    r = runSetup(['--dry-run', '--state-file', stateFile]);
  });

  it('exits 0 and lists all 9 steps under a DRY RUN header', () => {
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/DRY RUN/);
    for (let i = 1; i <= 9; i++) expect(r.stdout).toContain(`[${i}/9]`);
    expect(r.stderr).toBe('');
  });
  it('reads the seeded state (step 2 is reported as done) but never prints its secret', () => {
    expect(r.stdout).toMatch(/\[2\/9\][^\n]*already done/);
    expect(r.stdout).not.toContain(SEEDED_KEY);
    expect(r.stderr).not.toContain(SEEDED_KEY);
  });
  it('runs no external command at all (the tripwire npx/npm stubs were never called)', () => {
    expect(existsSync(marker)).toBe(false);
  });
  it('changes nothing: git status is the same, .local was not created, state file untouched', () => {
    expect(git()).toBe(before);
    expect(existsSync('.local')).toBe(hadLocal);
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).accessKey).toBe(SEEDED_KEY);
  });
});

describe('npm swallows --dry-run when "--" is omitted', () => {
  it('npm_config_dry_run=true behaves as a dry run (header, 9 steps, no commands)', () => {
    const r = runSetup(['--state-file', stateFile], { npm_config_dry_run: 'true' });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/DRY RUN/);
    for (let i = 1; i <= 9; i++) expect(r.stdout).toContain(`[${i}/9]`);
    expect(existsSync(marker)).toBe(false);
  });
});

describe('setup --show-key', () => {
  it('prints the saved key with a privacy note and runs nothing else', () => {
    const r = runSetup(['--show-key', '--state-file', stateFile]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(SEEDED_KEY);
    expect(r.stdout).toMatch(/private/i);
    expect(r.stdout).not.toContain('[1/9]');
    expect(existsSync(marker)).toBe(false);
  });
  it('says so (exit 0) when no key is saved yet', () => {
    const empty = join(tmp, 'empty.json');
    writeFileSync(empty, '{}');
    const r = runSetup(['--show-key', '--state-file', empty]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/no access key/i);
  });
});
