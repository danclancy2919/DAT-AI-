import { describe, it, expect } from 'vitest';
import { money, rpmText, relativeTime, localMidnightIso } from '../../site/src/format';

describe('format', () => {
  it('formats money and rpm, with a dash for unknown', () => {
    expect(money(2400)).toBe('$2,400');
    expect(money(null)).toBe('—');
    expect(rpmText(3)).toBe('$3.00/mi');
    expect(rpmText(null)).toBe('—');
  });
  it('relativeTime', () => {
    const now = new Date('2026-10-12T15:00:00Z');
    expect(relativeTime(null, now)).toBe('never');
    expect(relativeTime('2026-10-12T14:59:50Z', now)).toBe('just now');
    expect(relativeTime('2026-10-12T14:55:00Z', now)).toBe('5 min ago');
    expect(relativeTime('2026-10-12T12:00:00Z', now)).toBe('3 h ago');
    expect(relativeTime('2026-10-09T15:00:00Z', now)).toBe('3 d ago');
  });
  it('localMidnightIso is the start of the local day', () => {
    const now = new Date(2026, 9, 12, 15, 30);
    expect(localMidnightIso(now)).toBe(new Date(2026, 9, 12).toISOString());
  });
});
