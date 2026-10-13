import { describe, it, expect } from 'vitest';
import { computeRpm, computeNetProfit } from '../../shared/rpm';

describe('computeRpm', () => {
  it('divides rate by miles and rounds to cents', () => {
    expect(computeRpm(1200, 400)).toBe(3);
    expect(computeRpm(1000, 333)).toBe(3);
    expect(computeRpm(1850, 700)).toBe(2.64);
  });
  it('returns null when rate or miles is missing', () => {
    expect(computeRpm(null, 400)).toBeNull();
    expect(computeRpm(1200, null)).toBeNull();
  });
  it('returns null (never NaN/Infinity) for zero, negative or non-finite inputs', () => {
    expect(computeRpm(1200, 0)).toBeNull();
    expect(computeRpm(1200, -5)).toBeNull();
    expect(computeRpm(-100, 400)).toBeNull();
    expect(computeRpm(NaN, 400)).toBeNull();
    expect(computeRpm(1200, Infinity)).toBeNull();
  });
});

describe('computeNetProfit', () => {
  it('subtracts cost for loaded plus deadhead miles', () => {
    expect(computeNetProfit(2400, 800, 20, 1.5)).toBe(1170); // 2400 - 820*1.5
  });
  it('can be negative', () => {
    expect(computeNetProfit(1000, 800, 0, 1.5)).toBe(-200);
  });
  it('returns null when any input is unknown, negative or non-finite', () => {
    expect(computeNetProfit(null, 800, 20, 1.5)).toBeNull();
    expect(computeNetProfit(2400, null, 20, 1.5)).toBeNull();
    expect(computeNetProfit(2400, 800, null, 1.5)).toBeNull();
    expect(computeNetProfit(2400, 800, 20, null)).toBeNull();
    expect(computeNetProfit(2400, -1, 20, 1.5)).toBeNull();
    expect(computeNetProfit(2400, 800, 20, NaN)).toBeNull();
  });
});
