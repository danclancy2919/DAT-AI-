import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { LoadCollector } from '../../extension/src/content/collector';

const fixture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}`, 'utf8'));
const T0 = 1_000_000;

describe('LoadCollector', () => {
  it('collects loads from search payloads and counts payloads seen', () => {
    const c = new LoadCollector();
    expect(c.ingestLoads(fixture('dat-find-loads.json'), T0)).toBe(3);
    expect(c.payloadsSeen).toBe(1);
    expect(c.read(T0 + 1000).map((l) => l.datLoadId)).toEqual(['r-1001', 'r-1002', 'r-1003']);
  });
  it('merges contact details onto the matching load', () => {
    const c = new LoadCollector();
    c.ingestLoads(fixture('dat-find-loads.json'), T0);
    c.ingestDetails(fixture('dat-load-details.json'), T0 + 10);
    const l = c.read(T0 + 20).find((x) => x.datLoadId === 'r-1001')!;
    expect(l.brokerEmail).toBe('dispatch@acme.example');
    expect(l.brokerPhone).toBe('(555) 010-0100');
    expect(c.read(T0 + 20).find((x) => x.datLoadId === 'r-1002')!.brokerEmail).toBeNull();
  });
  it('merges contacts that arrive before the load', () => {
    const c = new LoadCollector();
    c.ingestDetails(fixture('dat-load-details.json'), T0);
    c.ingestLoads(fixture('dat-find-loads.json'), T0 + 10);
    expect(c.read(T0 + 20)[0].brokerEmail).toBe('dispatch@acme.example');
  });
  it('never merges an unsafe email', () => {
    const c = new LoadCollector();
    c.ingestLoads(fixture('dat-find-loads.json'), T0);
    c.ingestDetails({ getLoadDetails: { resultId: 'r-1001', contact: { email: 'a@b.com\nBcc: x@y.com' } } }, T0 + 1);
    expect(c.read(T0 + 2)[0].brokerEmail).toBeNull();
  });
  it('forgets loads older than the TTL', () => {
    const c = new LoadCollector(60_000);
    c.ingestLoads(fixture('dat-find-loads.json'), T0);
    expect(c.read(T0 + 59_000).length).toBe(3);
    expect(c.read(T0 + 61_000).length).toBe(0);
  });
  it('a newer sighting replaces an older one and refreshes its age', () => {
    const c = new LoadCollector(60_000);
    c.ingestLoads(fixture('dat-find-loads.json'), T0);
    c.ingestLoads(fixture('dat-find-loads.json'), T0 + 50_000);
    expect(c.read(T0 + 100_000).length).toBe(3);
  });
  it('report summarizes what is currently held', () => {
    const c = new LoadCollector();
    c.ingestLoads(fixture('dat-find-loads.json'), T0);
    expect(c.report(T0 + 1)).toMatchObject({ payloadsSeen: 1, loadCount: 3 });
  });
});

describe('LoadCollector contact merge (final fix)', () => {
  it('a later details payload without a valid email keeps the earlier email, and vice versa for the phone', () => {
    const c = new LoadCollector();
    c.ingestLoads(fixture('dat-find-loads.json'), T0);
    c.ingestDetails(fixture('dat-load-details.json'), T0 + 1);
    c.ingestDetails({ getLoadDetails: { resultId: 'r-1001', contact: { email: null, phone: '555-0199' } } }, T0 + 2);
    let l = c.read(T0 + 3).find((x) => x.datLoadId === 'r-1001')!;
    expect(l.brokerEmail).toBe('dispatch@acme.example');
    expect(l.brokerPhone).toBe('555-0199');
    c.ingestDetails({ getLoadDetails: { resultId: 'r-1001', contact: { email: 'bad@x.com\r\nBcc: y@z.com', phone: '555-0200' } } }, T0 + 4);
    c.ingestDetails({ getLoadDetails: { resultId: 'r-1001', contact: { email: 'new@acme.example' } } }, T0 + 5);
    l = c.read(T0 + 6).find((x) => x.datLoadId === 'r-1001')!;
    expect(l.brokerEmail).toBe('new@acme.example');
    expect(l.brokerPhone).toBe('555-0200');
  });
});
