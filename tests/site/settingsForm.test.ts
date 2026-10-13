// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeEach } from 'vitest';
import { settingsToForm, formToSettings, bindRpmSync, previewFor, parseLocationList } from '../../site/src/settingsForm';
import { defaultSettings } from '../../shared/settings';

let form: HTMLFormElement;
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
const here = dirname(fileURLToPath(import.meta.url));

describe('parseLocationList', () => {
  it('keeps "City, ST" together and splits mixed separators', () => {
    expect(parseLocationList('TX, FL')).toEqual(['TX', 'FL']);
    expect(parseLocationList('Dallas, TX')).toEqual(['Dallas, TX']);
    expect(parseLocationList('TX, Dallas, TX; Miami, FL\nGA')).toEqual(['TX', 'Dallas, TX', 'Miami, FL', 'GA']);
  });
  it('passes junk through for the server to reject', () => {
    expect(parseLocationList('Texas')).toEqual(['Texas']);
    expect(parseLocationList('  \n ')).toEqual([]);
  });
});

beforeEach(() => {
  const html = readFileSync(resolve(here, '../../site/public/index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  document.body.innerHTML = html;
  const tpl = document.querySelector('#settings-template') as HTMLTemplateElement;
  form = (tpl.content.cloneNode(true) as DocumentFragment).querySelector('form')!;
  document.body.append(form);
});

describe('settings form', () => {
  it('round-trips the default settings unchanged', () => {
    const d = defaultSettings();
    settingsToForm(form, d);
    expect(formToSettings(form, d)).toEqual(d);
  });

  it('round-trips a fully populated settings object', () => {
    const s = {
      ...defaultSettings(),
      destinations: ['TX', 'Dallas, TX'], origins: ['GA'], maxDeadheadMiles: 75,
      rpmMin: 2.5, rpmMax: 4.25, includeUnpriced: true, minTotalRate: 1200, costPerMile: 1.65, minNetProfit: 500,
      equipment: ['Van', 'Reefer', 'Lowboy'], maxWeight: 44000, maxLength: 53, size: 'full' as const,
      pickupFrom: '2026-10-14', pickupTo: '2026-10-18', blockedBrokers: ['Bad Co', 'MC 123456'],
      minCreditScore: 80, maxDaysToPay: 30, mode: 'auto' as const, scanIntervalMinutes: 3,
      activeHours: { start: '06:00', end: '20:00' }, quietHours: { start: '22:00', end: '06:00' },
      dailySendCap: 10, brokerCooldownMinutes: 30,
      template: { subject: 'Re {loadId}', body: 'Hello {myName}' },
      profile: { name: 'Dan', company: 'DC Freight', mc: '999', phone: '555' },
      alerts: { ntfyTopic: 'dat-monitor-9f3k2m1q', desktop: false },
    };
    settingsToForm(form, s);
    expect(formToSettings(form, s)).toEqual(s);
  });

  it('puts unknown equipment in the "other" box and keeps it on save', () => {
    const s = { ...defaultSettings(), equipment: ['Van', 'Lowboy'] };
    settingsToForm(form, s);
    expect(field('equipmentOther').value).toBe('Lowboy');
    expect(formToSettings(form, s).equipment).toEqual(['Van', 'Lowboy']);
  });

  it('splits list fields on commas and newlines and maps empty numbers to null', () => {
    settingsToForm(form, defaultSettings());
    field('destinations').value = 'tx, Dallas , tx\nFL\n\n';
    field('rpmMin').value = '';
    field('rpmMax').value = '3.5';
    const out = formToSettings(form, defaultSettings());
    expect(out.destinations).toEqual(['tx', 'Dallas, tx', 'FL']); // a city keeps its state; server normalizes/dedupes
    expect(out.rpmMin).toBeNull();
    expect(out.rpmMax).toBe(3.5);
  });

  it('keeps the time window null unless its checkbox is on', () => {
    settingsToForm(form, defaultSettings());
    field('quietStart').value = '22:00';
    field('quietEnd').value = '06:00';
    expect(formToSettings(form, defaultSettings()).quietHours).toBeNull();
    field('quietEnabled').checked = true;
    expect(formToSettings(form, defaultSettings()).quietHours).toEqual({ start: '22:00', end: '06:00' });
  });

  it('keeps RPM sliders and number boxes in sync', () => {
    settingsToForm(form, defaultSettings());
    bindRpmSync(form);
    field('rpmMinRange').value = '3';
    field('rpmMinRange').dispatchEvent(new Event('input'));
    expect(field('rpmMin').value).toBe('3');
    field('rpmMax').value = '4.5';
    field('rpmMax').dispatchEvent(new Event('input'));
    expect(field('rpmMaxRange').value).toBe('4.5');
  });

  it('previews the email from the current form values', () => {
    const base = defaultSettings();
    settingsToForm(form, base);
    field('profileName').value = 'Dan';
    const p = previewFor(form, base);
    expect(p.subject).toContain('Atlanta, GA');
    expect(p.body).toContain('Dan');
  });
});
