import type { ScannedLoad, Settings } from '../shared/types';
import { defaultSettings } from '../shared/settings';

export function makeLoad(over: Partial<ScannedLoad> = {}): ScannedLoad {
  return {
    datLoadId: 'L1',
    origin: 'Atlanta, GA',
    destination: 'Dallas, TX',
    miles: 800,
    rate: 2400,
    equipment: 'Van',
    weight: 40000,
    length: 53,
    size: 'full',
    pickupDate: '2026-10-14',
    deadheadMiles: 20,
    brokerName: 'Acme Logistics',
    brokerEmail: 'ops@acme.example',
    brokerPhone: '555-0100',
    brokerMc: '123456',
    creditScore: 90,
    daysToPay: 30,
    raw: null,
    ...over,
  };
}

export function makeSettings(over: Partial<Settings> = {}): Settings {
  return { ...defaultSettings(), ...over };
}
