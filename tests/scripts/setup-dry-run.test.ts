import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const root = process.cwd();
const git = () => spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).stdout;

describe('npm run setup --dry-run', () => {
  const before = git();
  const hadLocal = existsSync('.local');
  const r = spawnSync(process.execPath, ['scripts/setup.mjs', '--dry-run'], {
    cwd: root, encoding: 'utf8', input: '', timeout: 20000,
  });

  it('exits 0 and lists all 9 steps', () => {
    expect(r.status).toBe(0);
    for (let i = 1; i <= 9; i++) expect(r.stdout).toContain(`[${i}/9]`);
    expect(r.stdout).toMatch(/dry run/i);
  });
  it('changes nothing on disk', () => {
    expect(git()).toBe(before);
    expect(existsSync('.local')).toBe(hadLocal);
  });
  it('prints no secrets and contacts nothing', () => {
    expect(r.stdout).not.toMatch(/[0-9a-f]{40,}/);
    expect(r.stdout).not.toMatch(/"key"\s*:/);
    expect(r.stderr).toBe('');
  });
});
