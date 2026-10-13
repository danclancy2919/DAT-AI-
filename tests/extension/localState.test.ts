import { describe, it, expect, vi, beforeEach } from 'vitest';
import { emptyState, trimTail, chromeStateStore, setPausedFlag, withNoEmail, withoutNoEmail } from '../../extension/src/background/localState';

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

describe('local state', () => {
  it('starts empty and unpaused', () => {
    const s = emptyState();
    expect(s.paused).toBe(false);
    expect(s.seen).toEqual([]);
    expect(s.sendLog).toEqual([]);
    expect(s.outbox).toEqual([]);
    expect(s.settingsCache).toBeNull();
  });
  it('trimTail keeps the newest entries', () => {
    expect(trimTail([1, 2, 3, 4, 5], 3)).toEqual([3, 4, 5]);
    expect(trimTail([1, 2], 3)).toEqual([1, 2]);
  });
  it('persists and reloads, filling in fields added in later versions', async () => {
    const store = chromeStateStore();
    expect((await store.get()).paused).toBe(false);
    await store.set({ ...emptyState(), paused: true });
    expect((await store.get()).paused).toBe(true);
    mem.state = { paused: true }; // an older saved shape
    const s = await store.get();
    expect(s.paused).toBe(true);
    expect(s.outbox).toEqual([]);
  });
  it('get() prefers the separate paused key over state.paused', async () => {
    mem.state = { ...emptyState(), paused: false };
    mem.paused = true;
    expect((await chromeStateStore().get()).paused).toBe(true);
    mem.state = { ...emptyState(), paused: true };
    mem.paused = false;
    expect((await chromeStateStore().get()).paused).toBe(false);
  });
  it('setPausedFlag writes only the paused key and leaves the state object untouched', async () => {
    const store = chromeStateStore();
    await store.set({ ...emptyState(), seen: ['a'], paused: false });
    const before = JSON.stringify(mem.state);
    await setPausedFlag(true);
    expect(JSON.stringify(mem.state)).toBe(before);
    expect(mem.paused).toBe(true);
    expect((await store.get()).paused).toBe(true);
    expect((await store.get()).seen).toEqual(['a']);
  });
  it('set() writes both the state and the paused key in one call', async () => {
    const setSpy = vi.fn(async (o: Record<string, unknown>) => { Object.assign(mem, structuredClone(o)); });
    (chrome.storage.local as any).set = setSpy;
    await chromeStateStore().set({ ...emptyState(), paused: true });
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(Object.keys(setSpy.mock.calls[0][0]).sort()).toEqual(['paused', 'state']);
    expect(mem.paused).toBe(true);
    expect((mem.state as any).paused).toBe(true);
  });
});

describe('noEmail bookkeeping (final fix)', () => {
  it('starts empty, with no remembered error', () => {
    expect(emptyState().noEmail).toEqual({});
    expect(emptyState().lastErrorKey).toBe('');
  });
  it('keeps the newest entries by server id, whatever the DAT id looks like', () => {
    let m: Record<string, number> = {};
    for (let i = 1; i <= 5; i++) m = withNoEmail(m, String(100 - i), i, 3);
    expect(m).toEqual({ '97': 3, '96': 4, '95': 5 });
    m = withNoEmail(m, '__proto__', 6, 3);
    expect(Object.hasOwn(m, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(m)).toBe(Object.prototype);
    expect(Object.keys(m)).toHaveLength(3);
    expect(withoutNoEmail(m, '96')).not.toHaveProperty('96');
  });
  it('fills the new fields in for state saved by an older version', async () => {
    mem.state = { paused: false, seen: ['a'] };
    const s = await chromeStateStore().get();
    expect(s.noEmail).toEqual({});
    expect(s.lastErrorKey).toBe('');
  });
});
