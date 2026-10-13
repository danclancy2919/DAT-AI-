import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  calibrationReport, extractContacts, extractLoadsFromPayload, getPath, toDate, toNumber, toSize, toText,
} from '../../extension/src/content/adapter';
import { classifyPayload } from '../../extension/src/content/collector';

const fixture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}`, 'utf8'));

describe('extractLoadsFromPayload', () => {
  const loads = extractLoadsFromPayload(fixture('dat-find-loads.json'));

  it('finds every record in a nested GraphQL response', () => {
    expect(loads.map((l) => l.datLoadId)).toEqual(['r-1001', 'r-1002', 'r-1003']);
  });
  it('normalizes a complete record', () => {
    expect(loads[0]).toMatchObject({
      datLoadId: 'r-1001', origin: 'Atlanta, GA', destination: 'Dallas, TX', miles: 800, deadheadMiles: 20,
      rate: 2400, equipment: 'VAN', weight: 40000, length: 53, size: 'full', pickupDate: '2026-10-14',
      brokerName: 'Acme Logistics', brokerMc: '123456', creditScore: 92, daysToPay: 28,
      brokerEmail: null, brokerPhone: null, // contact details come from the details response, not search results
    });
    expect(loads[0].raw).toBeTruthy();
  });
  it('uses null for missing optional fields', () => {
    expect(loads[1]).toMatchObject({ rate: null, deadheadMiles: null, weight: null, size: 'partial', brokerMc: null, creditScore: null });
  });
  it('keeps an unparseable location as-is so the caller can reject the load', () => {
    expect(loads[2].destination).toBe('Dallas');
  });
  it('returns nothing for payloads without loads', () => {
    expect(extractLoadsFromPayload({ data: { marketConditions: { x: 1 } } })).toEqual([]);
    expect(extractLoadsFromPayload(null)).toEqual([]);
    expect(extractLoadsFromPayload('text')).toEqual([]);
    expect(extractLoadsFromPayload([1, 2, 3])).toEqual([]);
  });
  it('de-duplicates by id within a payload', () => {
    const one = fixture('dat-find-loads.json').data.findLoads.results[0];
    expect(extractLoadsFromPayload({ results: [one, one] }).length).toBe(1);
  });
});

describe('extractContacts', () => {
  it('reads email and phone for a load id from a details response', () => {
    expect(extractContacts(fixture('dat-load-details.json'))).toEqual([
      { id: 'r-1001', email: 'dispatch@acme.example', phone: '(555) 010-0100' },
    ]);
  });
  it('drops an invalid or header-injecting email but keeps the phone', () => {
    const c = extractContacts({ getLoadDetails: { resultId: 'x', contact: { email: 'a@b.com\r\nBcc: e@x.com', phone: '555' } } });
    expect(c).toEqual([{ id: 'x', email: null, phone: '555' }]);
  });
});

describe('value coercion', () => {
  it('toNumber handles currency strings and nested amount objects', () => {
    expect(toNumber('$1,850')).toBe(1850);
    expect(toNumber('1,200 mi')).toBe(1200);
    expect(toNumber({ amount: 99 })).toBe(99);
    expect(toNumber('n/a')).toBeNull();
    expect(toNumber(NaN)).toBeNull();
    expect(toNumber(undefined)).toBeNull();
  });
  it('toText', () => {
    expect(toText('  hi ')).toBe('hi');
    expect(toText('   ')).toBeNull();
    expect(toText(42)).toBe('42');
    expect(toText(['VAN', 'REEFER'])).toBe('VAN');
    expect(toText({})).toBeNull();
  });
  it('toDate accepts ISO and US formats', () => {
    expect(toDate('2026-10-14T08:00:00Z')).toBe('2026-10-14');
    expect(toDate('10/4/2026')).toBe('2026-10-04');
    expect(toDate('10/4/26')).toBe('2026-10-04');
    expect(toDate('soon')).toBeNull();
  });
  it('toSize', () => {
    expect(toSize('FULL')).toBe('full');
    expect(toSize('Partial')).toBe('partial');
    expect(toSize('LTL')).toBe('partial');
    expect(toSize('x')).toBeNull();
  });
  it('getPath follows dotted paths and array indexes', () => {
    expect(getPath({ a: { b: [10, 20] } }, 'a.b.1')).toBe(20);
    expect(getPath({ a: null }, 'a.b')).toBeUndefined();
  });
});

describe('classifyPayload', () => {
  const url = 'https://freight.api.dat.com/one-web-bff/graphql';
  it('recognizes search results and details by URL and marker', () => {
    expect(classifyPayload(url, '{"data":{"findLoads":{}}}')).toBe('loads');
    expect(classifyPayload(url, '{"data":{"getLoadDetails":{}}}')).toBe('details');
  });
  it('ignores everything else', () => {
    expect(classifyPayload(url, '{"data":{"marketConditions":{}}}')).toBeNull();
    expect(classifyPayload('https://example.com/other', '{"data":{"findLoads":{}}}')).toBeNull();
  });
});

describe('calibrationReport', () => {
  it('counts which fields were recognized and lists the raw keys of the first record', () => {
    const loads = extractLoadsFromPayload(fixture('dat-find-loads.json'));
    const r = calibrationReport(loads, 4);
    expect(r.payloadsSeen).toBe(4);
    expect(r.loadCount).toBe(3);
    expect(r.recognized.rate).toBe(1);
    expect(r.recognized.brokerMc).toBe(1);
    expect(r.sampleRawKeys).toEqual(expect.arrayContaining(['resultId', 'posterInfo', 'posterInfo.companyName', 'origin.city']));
    expect(r.sample).not.toHaveProperty('raw');
  });
  it('handles no loads', () => {
    expect(calibrationReport([], 0)).toMatchObject({ loadCount: 0, sample: null, sampleRawKeys: [] });
  });
});

describe('final fix: calibration depth and rate 0', () => {
  it('lists raw keys down to four levels, de-duplicated', () => {
    const loads = extractLoadsFromPayload(fixture('dat-find-loads.json'));
    const keys = calibrationReport(loads, 1).sampleRawKeys;
    expect(keys).toEqual(expect.arrayContaining(['rateInfo.rate.rateUsd', 'posterInfo.credit.creditScore', 'posterInfo.credit', 'capacity.fullPartial']));
    expect(new Set(keys).size).toBe(keys.length);
    const deep = { resultId: 'd', origin: 'Atlanta, GA', destination: 'Dallas, TX', a: { b: { c: { d: { e: 1 } } } } };
    const dk = calibrationReport(extractLoadsFromPayload({ results: [{ ...deep, originText: 'Atlanta, GA', destinationText: 'Dallas, TX' }] }), 1).sampleRawKeys;
    expect(dk).toEqual(expect.arrayContaining(['a', 'a.b', 'a.b.c', 'a.b.c.d']));
    expect(dk).not.toContain('a.b.c.d.e');
  });
  it('caps the key list at 300', () => {
    const wide: Record<string, unknown> = { resultId: 'w', originText: 'Atlanta, GA', destinationText: 'Dallas, TX' };
    for (let i = 0; i < 400; i++) wide[`k${i}`] = { x: i };
    const keys = calibrationReport(extractLoadsFromPayload({ results: [wide] }), 1).sampleRawKeys;
    expect(keys.length).toBe(300);
  });
  it('treats a rate of 0 as no rate', () => {
    const one = fixture('dat-find-loads.json').data.findLoads.results[0];
    const [l] = extractLoadsFromPayload({ results: [{ ...one, rateInfo: { rate: { rateUsd: 0 } } }] });
    expect(l.rate).toBeNull();
  });
});
