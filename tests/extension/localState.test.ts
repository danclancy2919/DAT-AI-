import { describe, it, expect, vi, beforeEach } from 'vitest';
import { emptyState, trimTail, chromeStateStore } from '../../extension/src/background/localState';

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
});
