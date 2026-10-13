import { describe, it, expect } from 'vitest';
import { parseLocation, formatLocation, locationMatches } from '../../shared/location';

describe('parseLocation', () => {
  it('parses a state code', () => {
    expect(parseLocation('tx')).toEqual({ city: null, state: 'TX' });
  });
  it('parses "City, ST" with messy spacing and case', () => {
    expect(parseLocation('  Dallas ,  tx ')).toEqual({ city: 'Dallas', state: 'TX' });
  });
  it('rejects anything else', () => {
    expect(parseLocation('Texas')).toBeNull();
    expect(parseLocation('Dallas TX')).toBeNull();
    expect(parseLocation('')).toBeNull();
    expect(parseLocation('T')).toBeNull();
  });
});

describe('formatLocation', () => {
  it('formats both shapes', () => {
    expect(formatLocation({ city: 'Dallas', state: 'TX' })).toBe('Dallas, TX');
    expect(formatLocation({ city: null, state: 'TX' })).toBe('TX');
  });
});

describe('locationMatches', () => {
  const dallas = { city: 'Dallas', state: 'TX' };
  it('state entry matches any city in that state', () => {
    expect(locationMatches({ city: null, state: 'TX' }, dallas)).toBe(true);
    expect(locationMatches({ city: null, state: 'FL' }, dallas)).toBe(false);
  });
  it('city entry needs the same city (case-insensitive)', () => {
    expect(locationMatches({ city: 'dallas', state: 'TX' }, dallas)).toBe(true);
    expect(locationMatches({ city: 'Austin', state: 'TX' }, dallas)).toBe(false);
  });
  it('a missing load location never matches', () => {
    expect(locationMatches({ city: null, state: 'TX' }, null)).toBe(false);
  });
});
