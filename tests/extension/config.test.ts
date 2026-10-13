import { describe, it, expect, vi, beforeEach } from 'vitest';
import { normalizeBaseUrl, loadConfig, saveConfig } from '../../extension/src/config';

const mem: Record<string, unknown> = {};
beforeEach(() => {
  for (const k of Object.keys(mem)) delete mem[k];
  vi.stubGlobal('chrome', {
    storage: { local: {
      get: async (k: string) => (k in mem ? { [k]: mem[k] } : {}),
      set: async (o: Record<string, unknown>) => { Object.assign(mem, structuredClone(o)); },
    } },
  });
});

describe('normalizeBaseUrl', () => {
  it('keeps only the origin of an https URL', () => {
    expect(normalizeBaseUrl(' https://dat.example.workers.dev/ ')).toBe('https://dat.example.workers.dev');
    expect(normalizeBaseUrl('https://dat.example.workers.dev/some/path?x=1')).toBe('https://dat.example.workers.dev');
  });
  it('allows http only for localhost', () => {
    expect(normalizeBaseUrl('http://localhost:8787')).toBe('http://localhost:8787');
    expect(normalizeBaseUrl('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787');
    expect(normalizeBaseUrl('http://example.com')).toBeNull();
  });
  it('rejects junk', () => {
    expect(normalizeBaseUrl('')).toBeNull();
    expect(normalizeBaseUrl('not a url')).toBeNull();
    expect(normalizeBaseUrl('javascript:alert(1)')).toBeNull();
  });
});

describe('config storage', () => {
  it('returns empty defaults, then what was saved', async () => {
    expect(await loadConfig()).toEqual({ apiBase: '', accessKey: '', refreshSelector: '' });
    await saveConfig({ apiBase: 'https://x.example', accessKey: 'k', refreshSelector: '' });
    expect((await loadConfig()).accessKey).toBe('k');
  });
});
