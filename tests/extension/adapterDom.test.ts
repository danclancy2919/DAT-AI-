// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { parseDomRows } from '../../extension/src/content/adapter';
import { DOM_SELECTORS } from '../../extension/src/content/fieldMap';

const page = (rows: string) => { document.body.innerHTML = `<div id="results">${rows}</div>`; return document; };

describe('parseDomRows', () => {
  it('reads rows, including a mailto link and a tel link', () => {
    const doc = page(`
      <div data-load-id="D1">
        <span data-field="origin">Atlanta, GA</span><span data-field="destination">Dallas, TX</span>
        <span data-field="miles">800 mi</span><span data-field="rate">$2,400</span>
        <span data-field="equipment">Van</span><span data-field="pickup">10/14/2026</span>
        <span data-field="company">Acme Logistics</span>
        <a href="mailto:ops@acme.example?subject=Load%20D1">email</a><a href="tel:+15550100">call</a>
      </div>`);
    const [l] = parseDomRows(doc, DOM_SELECTORS);
    expect(l).toMatchObject({
      datLoadId: 'D1', origin: 'Atlanta, GA', destination: 'Dallas, TX', miles: 800, rate: 2400, equipment: 'Van',
      pickupDate: '2026-10-14', brokerName: 'Acme Logistics', brokerEmail: 'ops@acme.example', brokerPhone: '+15550100',
    });
  });
  it('skips rows without an id or route, and rejects an unsafe mailto', () => {
    const doc = page(`
      <div data-load-id=""><span data-field="origin">A, GA</span><span data-field="destination">B, TX</span></div>
      <div data-load-id="D2"><span data-field="origin">Atlanta, GA</span></div>
      <div data-load-id="D3"><span data-field="origin">Atlanta, GA</span><span data-field="destination">Dallas, TX</span>
        <a href="mailto:a@b.com%0D%0ABcc:%20evil@x.com">x</a></div>`);
    const loads = parseDomRows(doc, DOM_SELECTORS);
    expect(loads.map((l) => l.datLoadId)).toEqual(['D3']);
    expect(loads[0].brokerEmail).toBeNull();
  });
  it('returns [] when nothing matches', () => {
    expect(parseDomRows(page('<p>nothing</p>'), DOM_SELECTORS)).toEqual([]);
  });
});
