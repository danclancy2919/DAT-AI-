import { describe, it, expect } from 'vitest';
import { defaultSettings, validateSettings } from '../../shared/settings';

const NOW = '2026-10-12T12:00:00.000Z';

describe('validateSettings', () => {
  it('accepts the defaults unchanged apart from updatedAt', () => {
    const r = validateSettings(defaultSettings(), NOW);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.settings).toEqual({ ...defaultSettings(), updatedAt: NOW });
  });

  it('defaults match the spec', () => {
    const d = defaultSettings();
    expect(d.mode).toBe('review');
    expect(d.scanIntervalMinutes).toBe(5);
    expect(d.dailySendCap).toBe(20);
    expect(d.brokerCooldownMinutes).toBe(60);
    expect(d.destinations).toEqual([]);
  });

  it('fills missing keys from defaults', () => {
    const r = validateSettings({ rpmMin: 2.5 }, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.settings.rpmMin).toBe(2.5);
      expect(r.settings.mode).toBe('review');
    }
  });

  it('normalizes and de-duplicates locations', () => {
    const r = validateSettings({ destinations: ['tx', ' Dallas ,  tx', 'TX', 'dallas, TX', ''] }, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.settings.destinations).toEqual(['TX', 'Dallas, TX']);
  });

  it('reports bad locations with their index', () => {
    const r = validateSettings({ destinations: ['TX', 'Texas'] }, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain('destinations[1]');
  });

  it('rejects rpmMin greater than rpmMax', () => {
    const r = validateSettings({ rpmMin: 3, rpmMax: 2 }, NOW);
    expect(r.ok).toBe(false);
  });

  it('rejects negative or absurd numbers and non-numbers', () => {
    expect(validateSettings({ rpmMin: -1 }, NOW).ok).toBe(false);
    expect(validateSettings({ rpmMax: 99 }, NOW).ok).toBe(false);
    expect(validateSettings({ maxWeight: 'heavy' }, NOW).ok).toBe(false);
  });

  it('treats empty string numbers as no limit', () => {
    const r = validateSettings({ rpmMin: '', maxWeight: null }, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.settings.rpmMin).toBeNull(); expect(r.settings.maxWeight).toBeNull(); }
  });

  it('enforces scan interval 2..120 and cap 0..500 (0 allowed)', () => {
    expect(validateSettings({ scanIntervalMinutes: 1 }, NOW).ok).toBe(false);
    expect(validateSettings({ scanIntervalMinutes: 2 }, NOW).ok).toBe(true);
    expect(validateSettings({ scanIntervalMinutes: 2.5 }, NOW).ok).toBe(false);
    expect(validateSettings({ dailySendCap: 0 }, NOW).ok).toBe(true);
    expect(validateSettings({ dailySendCap: 501 }, NOW).ok).toBe(false);
  });

  it('validates pickup dates (real calendar dates, from <= to)', () => {
    expect(validateSettings({ pickupFrom: '2026-02-31' }, NOW).ok).toBe(false);
    expect(validateSettings({ pickupFrom: '2026-10-20', pickupTo: '2026-10-10' }, NOW).ok).toBe(false);
    expect(validateSettings({ pickupFrom: '2026-10-10', pickupTo: '2026-10-20' }, NOW).ok).toBe(true);
  });

  it('validates time windows (HH:MM, start != end)', () => {
    expect(validateSettings({ quietHours: { start: '22:00', end: '06:00' } }, NOW).ok).toBe(true);
    expect(validateSettings({ quietHours: { start: '25:00', end: '06:00' } }, NOW).ok).toBe(false);
    expect(validateSettings({ activeHours: { start: '08:00', end: '08:00' } }, NOW).ok).toBe(false);
  });

  it('only allows known template variables and a single-line subject', () => {
    const base = defaultSettings().template;
    expect(validateSettings({ template: { ...base, body: 'Hi {nope}' } }, NOW).ok).toBe(false);
    expect(validateSettings({ template: { ...base, subject: 'a\nb' } }, NOW).ok).toBe(false);
    expect(validateSettings({ template: { subject: 'Load {loadId}', body: 'Hi {myName}' } }, NOW).ok).toBe(true);
  });

  it('validates the ntfy topic', () => {
    expect(validateSettings({ alerts: { ntfyTopic: 'x', desktop: true } }, NOW).ok).toBe(false);
    expect(validateSettings({ alerts: { ntfyTopic: 'dat-monitor-9f3k2m1q', desktop: true } }, NOW).ok).toBe(true);
    expect(validateSettings({ alerts: { ntfyTopic: '', desktop: false } }, NOW).ok).toBe(true);
  });

  it('validates broker-quality and profit settings', () => {
    expect(validateSettings({ minCreditScore: 80, maxDaysToPay: 35 }, NOW).ok).toBe(true);
    expect(validateSettings({ minCreditScore: -1 }, NOW).ok).toBe(false);
    expect(validateSettings({ maxDaysToPay: 'soon' }, NOW).ok).toBe(false);
    expect(validateSettings({ costPerMile: 1.6, minNetProfit: 500 }, NOW).ok).toBe(true);
    expect(validateSettings({ minNetProfit: 500 }, NOW).ok).toBe(false); // needs costPerMile
    expect(validateSettings({ costPerMile: 1.6 }, NOW).ok).toBe(true);   // cost alone is fine
  });

  it('rejects non-objects', () => {
    expect(validateSettings(null, NOW).ok).toBe(false);
    expect(validateSettings([], NOW).ok).toBe(false);
    expect(validateSettings('x', NOW).ok).toBe(false);
  });
});

describe('template placeholders must be exact (final fix)', () => {
  const base = () => defaultSettings().template;
  const errorsFor = (body: string) => {
    const r = validateSettings({ template: { ...base(), body } }, NOW);
    return r.ok ? [] : r.errors;
  };
  it('rejects padded, punctuated and empty placeholders', () => {
    expect(errorsFor('Hi { loadId }')).toEqual(['template uses unknown variable { loadId }']);
    expect(errorsFor('Hi {my-name}')).toEqual(['template uses unknown variable {my-name}']);
    expect(errorsFor('Hi {}')).toEqual(['template uses unknown variable {}']);
  });
  it('reports each distinct bad placeholder once and accepts exact ones', () => {
    expect(errorsFor('{x} {x} {y} {loadId}')).toEqual(['template uses unknown variable {x}', 'template uses unknown variable {y}']);
    expect(errorsFor('{myName} {myMC} {loadId}')).toEqual([]);
  });
});
