import { describe, it, expect } from 'vitest';
import { renderEmail, renderTemplate, singleLine, templateVars } from '../../shared/template';
import { makeLoad, makeSettings } from '../helpers';

describe('renderTemplate', () => {
  it('replaces known variables and leaves unknown ones', () => {
    expect(renderTemplate('Hi {a} {b}', { a: 'X' })).toBe('Hi X {b}');
  });
});

describe('templateVars', () => {
  const settings = makeSettings({ profile: { name: 'Dan', company: 'DC Freight', mc: '123456', phone: '555-0199' } });
  it('formats money, rpm and fallbacks', () => {
    const v = templateVars(makeLoad({ rate: 2400, miles: 800 }), settings);
    expect(v.rate).toBe('$2,400');
    expect(v.rpm).toBe('$3.00/mi');
    expect(v.myMC).toBe('123456');
  });
  it('uses readable fallbacks for missing data', () => {
    const v = templateVars(makeLoad({ rate: null, pickupDate: null, equipment: null }), settings);
    expect(v.rate).toBe('not posted');
    expect(v.rpm).toBe('n/a');
    expect(v.pickup).toBe('the posted date');
    expect(v.equipment).toBe('the posted equipment');
  });
  it('strips CR/LF and control characters from broker-supplied values', () => {
    const v = templateVars(makeLoad({ origin: 'Atlanta, GA\r\nBcc: evil@x.com', datLoadId: 'L1\nSubject: hacked' }), settings);
    expect(v.origin).not.toMatch(/[\r\n]/);
    expect(v.loadId).not.toMatch(/[\r\n]/);
  });
});

describe('renderEmail', () => {
  it('renders subject and body from the default template', () => {
    const e = renderEmail(makeLoad(), makeSettings({ profile: { name: 'Dan', company: 'DC Freight', mc: '1', phone: '2' } }));
    expect(e.subject).toBe('Load L1: Atlanta, GA to Dallas, TX');
    expect(e.body).toContain('from Atlanta, GA to Dallas, TX (ref L1)');
    expect(e.body).toContain('Dan');
  });
  it('keeps the subject on one line even when broker data contains newlines', () => {
    const e = renderEmail(makeLoad({ destination: 'Dallas, TX\r\nBcc: evil@x.com' }), makeSettings());
    expect(e.subject).not.toMatch(/[\r\n]/);
  });
});

describe('singleLine', () => {
  it('collapses control characters and whitespace', () => {
    expect(singleLine(' a\r\n\tb\u2028c ')).toBe('a b c');
  });
});
