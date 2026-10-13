import { describe, it, expect } from 'vitest';
import { healthAlerts } from '../../extension/src/background/health';
import { emptyState } from '../../extension/src/background/localState';
import { blankResult } from '../../extension/src/background/types';

const at = (min: number) => new Date(2026, 9, 12, 12, min);

describe('healthAlerts', () => {
  it('alerts about Gmail sign-in, then stays quiet for 6 hours', () => {
    const state = emptyState();
    const r = blankResult({ needsGmailSignIn: true });
    expect(healthAlerts({ now: at(0), result: r, state }).map((a) => a.key)).toEqual(['gmail']);
    expect(healthAlerts({ now: at(30), result: r, state })).toEqual([]);
    expect(healthAlerts({ now: new Date(2026, 9, 12, 18, 1), result: r, state }).map((a) => a.key)).toEqual(['gmail']);
  });

  it('alerts when DAT has not been open for 30 minutes, and resets when it comes back', () => {
    const state = emptyState();
    const gone = blankResult({ skipped: 'no DAT tab' });
    expect(healthAlerts({ now: at(0), result: gone, state })).toEqual([]);
    expect(healthAlerts({ now: at(29), result: gone, state })).toEqual([]);
    expect(healthAlerts({ now: at(30), result: gone, state }).map((a) => a.key)).toEqual(['no-dat']);
    healthAlerts({ now: at(35), result: blankResult(), state });
    expect(state.noDatSince).toBeNull();
  });

  it('keeps the no-DAT timer running while paused or outside active hours', () => {
    const state = emptyState();
    healthAlerts({ now: at(0), result: blankResult({ skipped: 'no DAT tab' }), state });
    healthAlerts({ now: at(10), result: blankResult({ skipped: 'paused' }), state });
    expect(state.noDatSince).not.toBeNull();
  });

  it('alerts when DAT is reachable but no usable loads were read for 6 cycles', () => {
    const state = emptyState();
    state.emptyStreak = 5;
    expect(healthAlerts({ now: at(0), result: blankResult(), state })).toEqual([]);
    state.emptyStreak = 6;
    expect(healthAlerts({ now: at(0), result: blankResult(), state }).map((a) => a.key)).toEqual(['scraper']);
  });
});

describe('healthAlerts wording (final fix)', () => {
  it('the Gmail sign-in alert says unsent matches are left as Needs approval', () => {
    const [a] = healthAlerts({ now: at(0), result: blankResult({ needsGmailSignIn: true }), state: emptyState() });
    expect(a.message).toContain('Needs approval');
    expect(a.message).not.toContain('on hold');
  });
});
