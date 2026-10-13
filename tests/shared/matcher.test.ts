import { describe, it, expect } from 'vitest';
import { matchLoad } from '../../shared/matcher';
import { makeLoad, makeSettings } from '../helpers';

describe('matchLoad', () => {
  it('matches everything when no filters are set', () => {
    expect(matchLoad(makeLoad(), makeSettings())).toEqual({ matched: true, failed: [] });
  });

  describe('destination', () => {
    it('matches by state, case-insensitively', () => {
      expect(matchLoad(makeLoad(), makeSettings({ destinations: ['TX'] })).matched).toBe(true);
    });
    it('matches by city', () => {
      expect(matchLoad(makeLoad(), makeSettings({ destinations: ['dallas, TX'] })).matched).toBe(true);
      expect(matchLoad(makeLoad(), makeSettings({ destinations: ['Austin, TX'] })).matched).toBe(false);
    });
    it('matches if any entry matches', () => {
      expect(matchLoad(makeLoad(), makeSettings({ destinations: ['FL', 'TX'] })).matched).toBe(true);
    });
    it('fails when the state differs and names the failed filter', () => {
      expect(matchLoad(makeLoad(), makeSettings({ destinations: ['FL'] }))).toEqual({ matched: false, failed: ['destination'] });
    });
    it('fails when the load destination cannot be parsed', () => {
      expect(matchLoad(makeLoad({ destination: 'Dallas' }), makeSettings({ destinations: ['TX'] })).matched).toBe(false);
    });
  });

  describe('rpm', () => {
    const load = makeLoad({ miles: 800, rate: 2000 }); // 2.50
    it('is inclusive at both boundaries', () => {
      expect(matchLoad(load, makeSettings({ rpmMin: 2.5, rpmMax: 2.5 })).matched).toBe(true);
    });
    it('fails below min and above max', () => {
      expect(matchLoad(makeLoad({ miles: 800, rate: 1960 }), makeSettings({ rpmMin: 2.5 })).matched).toBe(false);
      expect(matchLoad(load, makeSettings({ rpmMax: 2.4 })).matched).toBe(false);
    });
    it('treats a missing rate as failing unless includeUnpriced is on', () => {
      const unpriced = makeLoad({ rate: null });
      expect(matchLoad(unpriced, makeSettings({ rpmMin: 2 })).failed).toEqual(['rpm']);
      expect(matchLoad(unpriced, makeSettings({ rpmMin: 2, includeUnpriced: true })).matched).toBe(true);
    });
    it('fails (never crashes) when miles is 0 or missing but a rate is posted, even with includeUnpriced', () => {
      for (const miles of [0, null]) {
        const l = makeLoad({ miles, rate: 1000 });
        expect(matchLoad(l, makeSettings({ rpmMin: 1, includeUnpriced: true })).failed).toEqual(['rpm']);
      }
    });
  });

  it('minTotalRate: fails below, passes at, handles unpriced', () => {
    expect(matchLoad(makeLoad({ rate: 999 }), makeSettings({ minTotalRate: 1000 })).failed).toEqual(['minTotalRate']);
    expect(matchLoad(makeLoad({ rate: 1000 }), makeSettings({ minTotalRate: 1000 })).matched).toBe(true);
    expect(matchLoad(makeLoad({ rate: null }), makeSettings({ minTotalRate: 1000 })).matched).toBe(false);
    expect(matchLoad(makeLoad({ rate: null }), makeSettings({ minTotalRate: 1000, includeUnpriced: true })).matched).toBe(true);
  });

  it('origin and deadhead', () => {
    expect(matchLoad(makeLoad(), makeSettings({ origins: ['GA'] })).matched).toBe(true);
    expect(matchLoad(makeLoad(), makeSettings({ origins: ['FL'] })).failed).toEqual(['origin']);
    expect(matchLoad(makeLoad({ deadheadMiles: 50 }), makeSettings({ maxDeadheadMiles: 50 })).matched).toBe(true);
    expect(matchLoad(makeLoad({ deadheadMiles: 51 }), makeSettings({ maxDeadheadMiles: 50 })).failed).toEqual(['deadhead']);
    expect(matchLoad(makeLoad({ deadheadMiles: null }), makeSettings({ maxDeadheadMiles: 50 })).failed).toEqual(['deadhead']);
  });

  it('equipment is a case-insensitive substring match; unknown fails', () => {
    expect(matchLoad(makeLoad({ equipment: 'Dry Van' }), makeSettings({ equipment: ['van'] })).matched).toBe(true);
    expect(matchLoad(makeLoad({ equipment: 'Reefer' }), makeSettings({ equipment: ['Van'] })).failed).toEqual(['equipment']);
    expect(matchLoad(makeLoad({ equipment: null }), makeSettings({ equipment: ['Van'] })).failed).toEqual(['equipment']);
  });

  it('weight, length, size', () => {
    expect(matchLoad(makeLoad({ weight: 45000 }), makeSettings({ maxWeight: 44000 })).failed).toEqual(['weight']);
    expect(matchLoad(makeLoad({ weight: null }), makeSettings({ maxWeight: 44000 })).failed).toEqual(['weight']);
    expect(matchLoad(makeLoad({ length: 60 }), makeSettings({ maxLength: 53 })).failed).toEqual(['length']);
    expect(matchLoad(makeLoad({ size: 'partial' }), makeSettings({ size: 'full' })).failed).toEqual(['size']);
    expect(matchLoad(makeLoad({ size: null }), makeSettings({ size: 'full' })).failed).toEqual(['size']);
    expect(matchLoad(makeLoad({ size: 'partial' }), makeSettings({ size: 'any' })).matched).toBe(true);
  });

  it('pickup window is inclusive; unknown date fails', () => {
    const s = makeSettings({ pickupFrom: '2026-10-14', pickupTo: '2026-10-16' });
    expect(matchLoad(makeLoad({ pickupDate: '2026-10-14' }), s).matched).toBe(true);
    expect(matchLoad(makeLoad({ pickupDate: '2026-10-16' }), s).matched).toBe(true);
    expect(matchLoad(makeLoad({ pickupDate: '2026-10-13' }), s).failed).toEqual(['pickup']);
    expect(matchLoad(makeLoad({ pickupDate: '2026-10-17' }), s).failed).toEqual(['pickup']);
    expect(matchLoad(makeLoad({ pickupDate: null }), s).failed).toEqual(['pickup']);
  });

  it('blocked brokers by name or email, case-insensitive', () => {
    expect(matchLoad(makeLoad({ brokerName: 'ACME Logistics' }), makeSettings({ blockedBrokers: ['acme logistics'] })).failed).toEqual(['broker']);
    expect(matchLoad(makeLoad({ brokerEmail: 'Ops@Acme.example' }), makeSettings({ blockedBrokers: ['ops@acme.example'] })).failed).toEqual(['broker']);
  });

  it('broker credit score and days-to-pay (unknown fails)', () => {
    expect(matchLoad(makeLoad({ creditScore: 70 }), makeSettings({ minCreditScore: 80 })).failed).toEqual(['creditScore']);
    expect(matchLoad(makeLoad({ creditScore: 80 }), makeSettings({ minCreditScore: 80 })).matched).toBe(true);
    expect(matchLoad(makeLoad({ creditScore: null }), makeSettings({ minCreditScore: 80 })).failed).toEqual(['creditScore']);
    expect(matchLoad(makeLoad({ daysToPay: 45 }), makeSettings({ maxDaysToPay: 30 })).failed).toEqual(['daysToPay']);
    expect(matchLoad(makeLoad({ daysToPay: 30 }), makeSettings({ maxDaysToPay: 30 })).matched).toBe(true);
    expect(matchLoad(makeLoad({ daysToPay: null }), makeSettings({ maxDaysToPay: 30 })).failed).toEqual(['daysToPay']);
  });

  it('net profit uses loaded + deadhead miles', () => {
    const s = makeSettings({ costPerMile: 1.5, minNetProfit: 1000 }); // default load nets 1170
    expect(matchLoad(makeLoad(), s).matched).toBe(true);
    expect(matchLoad(makeLoad({ rate: 2000 }), s).failed).toEqual(['netProfit']); // 2000 - 1230 = 770
    expect(matchLoad(makeLoad({ deadheadMiles: null }), s).failed).toEqual(['netProfit']);
    expect(matchLoad(makeLoad({ rate: null }), s).failed).toEqual(['netProfit']);
    expect(matchLoad(makeLoad({ rate: null }), { ...s, includeUnpriced: true }).matched).toBe(true);
  });

  it('blocks brokers by MC number however it is typed', () => {
    for (const entry of ['123456', 'MC 123456', 'mc#123456', 'MC123456']) {
      expect(matchLoad(makeLoad({ brokerMc: '123456' }), makeSettings({ blockedBrokers: [entry] })).failed).toEqual(['broker']);
    }
    expect(matchLoad(makeLoad({ brokerMc: '999999' }), makeSettings({ blockedBrokers: ['123456'] })).matched).toBe(true);
    expect(matchLoad(makeLoad({ brokerMc: null }), makeSettings({ blockedBrokers: ['123456'] })).matched).toBe(true);
  });

  it('reports every failed filter', () => {
    const r = matchLoad(makeLoad(), makeSettings({ destinations: ['FL'], rpmMin: 5 }));
    expect(r.failed).toEqual(['destination', 'rpm']);
  });
});
