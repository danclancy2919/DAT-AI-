import { describe, it, expect, vi } from 'vitest';
import { createScheduler, intervalMinutes } from '../../extension/src/background/schedule';

describe('intervalMinutes', () => {
  it.each([[0, 2], [1, 2], [2, 2], [7, 7], [120, 120], ['7', 7]])('%s -> %s', (raw, want) => {
    expect(intervalMinutes(raw)).toBe(want);
  });
  it.each([[NaN], [undefined], [null], ['x'], [-5], [Infinity]])('%s -> 5', (raw) => {
    expect(intervalMinutes(raw)).toBe(5);
  });
});

describe('createScheduler', () => {
  const base = { now: () => 1_000_000, rand: () => 0.5 };
  it('uses the clamped interval with +/-30% jitter relative to now', async () => {
    const createAlarm = vi.fn();
    await createScheduler({ ...base, getMinutes: async () => 10, createAlarm, rand: () => 0 })();
    expect(createAlarm).toHaveBeenLastCalledWith(1_000_000 + 10 * 60000 * 0.7);
    await createScheduler({ ...base, getMinutes: async () => 10, createAlarm })();
    expect(createAlarm).toHaveBeenLastCalledWith(1_000_000 + 10 * 60000);
    await createScheduler({ ...base, getMinutes: async () => 0, createAlarm })();
    expect(createAlarm).toHaveBeenLastCalledWith(1_000_000 + 2 * 60000);
  });
  it('falls back to 5 minutes when reading the interval fails, and still sets the alarm once', async () => {
    const createAlarm = vi.fn();
    await createScheduler({ ...base, getMinutes: async () => { throw new Error('storage'); }, createAlarm })();
    expect(createAlarm).toHaveBeenCalledTimes(1);
    expect(createAlarm).toHaveBeenCalledWith(1_000_000 + 5 * 60000);
  });
  it('never rejects, even if creating the alarm throws or rejects', async () => {
    const getMinutes = async () => 5;
    await expect(createScheduler({ ...base, getMinutes, createAlarm: () => { throw new Error('x'); } })()).resolves.toBeUndefined();
    await expect(createScheduler({ ...base, getMinutes, createAlarm: async () => { throw new Error('x'); } })()).resolves.toBeUndefined();
    await expect(createScheduler({ ...base, getMinutes: () => { throw new Error('sync'); }, createAlarm: vi.fn() })()).resolves.toBeUndefined();
  });
});
