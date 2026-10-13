import { describe, it, expect } from 'vitest';
import { extractHints, stripQuoted } from '../../extension/src/background/hints';

describe('stripQuoted', () => {
  it('drops quoted lines and everything after "On ... wrote:"', () => {
    const t = 'Rate is $2,400\n> What is the rate?\n\nOn Mon, Oct 12, 2026 at 6:00 PM Dan <d@x.com> wrote:\n> Hi\n> $999';
    expect(stripQuoted(t)).toBe('Rate is $2,400');
  });
});

describe('extractHints', () => {
  it('finds a dollar amount of 3-6 digits, with or without commas', () => {
    expect(extractHints('We can do $2,400 all in').rate).toBe(2400);
    expect(extractHints('rate: $1850').rate).toBe(1850);
    expect(extractHints('$2,400.50 flat').rate).toBe(2400.5);
  });
  it('does not mistake per-mile rates or small numbers for the rate', () => {
    expect(extractHints('That is $2.50/mi').rate).toBeNull();
    expect(extractHints('call me at 555-0100').rate).toBeNull();
  });
  it('ignores amounts that only appear in quoted text', () => {
    expect(extractHints('Sure\n> our rate was $999').rate).toBeNull();
  });
  it('finds a pickup date mention', () => {
    expect(extractHints('Pickup 10/14 at 8am').pickup).toBe('10/14');
    expect(extractHints('picks up Oct 14').pickup).toBe('Oct 14');
    expect(extractHints('no date here').pickup).toBeNull();
  });
});
