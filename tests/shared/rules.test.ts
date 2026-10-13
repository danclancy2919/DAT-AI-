import { describe, it, expect } from 'vitest';
import { isWithinWindow, isActiveNow, nextDelayMs, isValidEmail, decideSend, filterNew } from '../../shared/rules';
import { makeLoad, makeSettings } from '../helpers';
import type { SendLogEntry } from '../../shared/types';

const at = (h: number, m = 0, day = 12) => new Date(2026, 9, day, h, m); // local time

describe('isWithinWindow', () => {
  it('handles a same-day window with an exclusive end', () => {
    const w = { start: '09:00', end: '17:00' };
    expect(isWithinWindow(at(9), w)).toBe(true);
    expect(isWithinWindow(at(16, 59), w)).toBe(true);
    expect(isWithinWindow(at(17), w)).toBe(false);
  });
  it('handles an overnight window (22:00-06:00)', () => {
    const w = { start: '22:00', end: '06:00' };
    expect(isWithinWindow(at(23, 30), w)).toBe(true);
    expect(isWithinWindow(at(0, 0), w)).toBe(true);
    expect(isWithinWindow(at(5, 59), w)).toBe(true);
    expect(isWithinWindow(at(6), w)).toBe(false);
    expect(isWithinWindow(at(12), w)).toBe(false);
    expect(isWithinWindow(at(22), w)).toBe(true);
  });
  it('null window is never inside', () => {
    expect(isWithinWindow(at(12), null)).toBe(false);
  });
});

describe('isActiveNow', () => {
  it('null means always active', () => expect(isActiveNow(at(3), null)).toBe(true));
  it('respects the window', () => {
    expect(isActiveNow(at(10), { start: '08:00', end: '18:00' })).toBe(true);
    expect(isActiveNow(at(19), { start: '08:00', end: '18:00' })).toBe(false);
  });
});

describe('nextDelayMs', () => {
  it('applies ±30% jitter around the interval', () => {
    expect(nextDelayMs(5, 0)).toBeCloseTo(5 * 60000 * 0.7);
    expect(nextDelayMs(5, 0.5)).toBeCloseTo(5 * 60000);
    expect(nextDelayMs(5, 0.999999)).toBeLessThanOrEqual(5 * 60000 * 1.3);
  });
});

describe('isValidEmail', () => {
  it('accepts normal addresses', () => expect(isValidEmail('ops@acme.example')).toBe(true));
  it('rejects null, blanks and malformed', () => {
    expect(isValidEmail(null)).toBe(false);
    expect(isValidEmail('')).toBe(false);
    expect(isValidEmail('no-at-sign')).toBe(false);
    expect(isValidEmail('a@b')).toBe(false);
  });
  it('rejects header-injection attempts and multiple recipients', () => {
    expect(isValidEmail('a@b.com\r\nBcc: x@y.com')).toBe(false);
    expect(isValidEmail('a@b.com\nBcc: x@y.com')).toBe(false);
    expect(isValidEmail('a@b.com, c@d.com')).toBe(false);
    expect(isValidEmail('a@b.com;c@d.com')).toBe(false);
    expect(isValidEmail('Name <a@b.com>')).toBe(false);
  });
});

describe('decideSend', () => {
  const entry = (over: Partial<SendLogEntry> = {}): SendLogEntry => ({
    datLoadId: 'X', loadId: 9, brokerEmail: 'other@x.example', sentAt: at(9).toISOString(), state: 'sent', ...over,
  });
  const base = { now: at(12), settings: makeSettings(), load: makeLoad(), log: [] as SendLogEntry[] };

  it('allows a clean send', () => expect(decideSend(base)).toEqual({ ok: true }));

  it('no_email is terminal for missing or invalid addresses', () => {
    expect(decideSend({ ...base, load: makeLoad({ brokerEmail: null }) })).toEqual({ ok: false, reason: 'no_email', terminal: true });
    expect(decideSend({ ...base, load: makeLoad({ brokerEmail: 'a@b.com\r\nBcc: x@y.com' }) })).toMatchObject({ reason: 'no_email' });
  });

  it('already_sent is terminal (including an in-flight attempt)', () => {
    const log = [entry({ datLoadId: 'L1', state: 'attempting' })];
    expect(decideSend({ ...base, log })).toEqual({ ok: false, reason: 'already_sent', terminal: true });
  });

  it('quiet hours block without being terminal, including overnight', () => {
    const settings = makeSettings({ quietHours: { start: '22:00', end: '06:00' } });
    expect(decideSend({ ...base, settings, now: at(23) })).toEqual({ ok: false, reason: 'quiet_hours', terminal: false });
    expect(decideSend({ ...base, settings, now: at(7) })).toEqual({ ok: true });
  });

  it('daily cap counts only entries from today (local midnight reset); cap 0 blocks everything', () => {
    const settings = makeSettings({ dailySendCap: 2, brokerCooldownMinutes: 0 });
    const today = [entry({ datLoadId: 'a' }), entry({ datLoadId: 'b' })];
    expect(decideSend({ ...base, settings, log: today })).toEqual({ ok: false, reason: 'daily_cap', terminal: false });
    const yesterday = [entry({ datLoadId: 'a', sentAt: at(23, 59, 11).toISOString() }), entry({ datLoadId: 'b', sentAt: at(23, 59, 11).toISOString() })];
    expect(decideSend({ ...base, settings, log: yesterday })).toEqual({ ok: true });
    expect(decideSend({ ...base, settings: makeSettings({ dailySendCap: 0 }) })).toMatchObject({ reason: 'daily_cap' });
  });

  it('broker cooldown is per address, case-insensitive, boundary-exclusive', () => {
    const settings = makeSettings({ brokerCooldownMinutes: 60 });
    const recent = [entry({ brokerEmail: 'OPS@acme.example', sentAt: new Date(at(12).getTime() - 59 * 60000).toISOString() })];
    expect(decideSend({ ...base, settings, log: recent })).toEqual({ ok: false, reason: 'broker_cooldown', terminal: false });
    const exact = [entry({ brokerEmail: 'ops@acme.example', sentAt: new Date(at(12).getTime() - 60 * 60000).toISOString() })];
    expect(decideSend({ ...base, settings, log: exact })).toEqual({ ok: true });
  });
});

describe('filterNew', () => {
  it('drops seen ids and duplicates within the batch', () => {
    const a = makeLoad({ datLoadId: 'A' });
    const b = makeLoad({ datLoadId: 'B' });
    expect(filterNew([a, a, b], new Set(['B'])).map((l) => l.datLoadId)).toEqual(['A']);
  });
});

describe('isValidEmail control characters (final fix)', () => {
  it('rejects C0 and C1 control characters anywhere', () => {
    for (const ch of ['\u0000', '\t', '\u001f', '\u007f', '\u0085', '\u009f']) {
      expect(isValidEmail(`ops${ch}x@acme.example`)).toBe(false);
      expect(isValidEmail(`ops@acme.example${ch}`)).toBe(false);
    }
    expect(isValidEmail('ops@acme.example')).toBe(true);
    expect(isValidEmail('élan@acme.example')).toBe(true);
  });
});
