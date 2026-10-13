import type { ScannedLoad, Settings } from './types';
import { parseLocation, locationMatches, type ParsedLocation } from './location';
import { computeRpm, computeNetProfit } from './rpm';

export interface MatchResult {
  matched: boolean;
  failed: string[];
}

function anyLocation(entries: string[], loc: ParsedLocation | null): boolean {
  return entries.some((e) => {
    const p = parseLocation(e);
    return p !== null && locationMatches(p, loc);
  });
}

export function matchLoad(load: ScannedLoad, s: Settings): MatchResult {
  const failed: string[] = [];

  if (s.destinations.length > 0 && !anyLocation(s.destinations, parseLocation(load.destination))) failed.push('destination');
  if (s.origins.length > 0 && !anyLocation(s.origins, parseLocation(load.origin))) failed.push('origin');
  if (s.maxDeadheadMiles !== null && (load.deadheadMiles === null || load.deadheadMiles > s.maxDeadheadMiles)) failed.push('deadhead');

  const unpricedOk = s.includeUnpriced && load.rate === null;
  if (s.rpmMin !== null || s.rpmMax !== null) {
    const rpm = computeRpm(load.rate, load.miles);
    if (rpm === null) {
      if (!unpricedOk) failed.push('rpm');
    } else if ((s.rpmMin !== null && rpm < s.rpmMin) || (s.rpmMax !== null && rpm > s.rpmMax)) {
      failed.push('rpm');
    }
  }
  if (s.minTotalRate !== null) {
    if (load.rate === null) {
      if (!unpricedOk) failed.push('minTotalRate');
    } else if (load.rate < s.minTotalRate) {
      failed.push('minTotalRate');
    }
  }

  if (s.equipment.length > 0) {
    const eq = (load.equipment ?? '').toLowerCase();
    if (!eq || !s.equipment.some((w) => eq.includes(w.toLowerCase()))) failed.push('equipment');
  }
  if (s.maxWeight !== null && (load.weight === null || load.weight > s.maxWeight)) failed.push('weight');
  if (s.maxLength !== null && (load.length === null || load.length > s.maxLength)) failed.push('length');
  if (s.size !== 'any' && load.size !== s.size) failed.push('size');

  if (s.pickupFrom !== null || s.pickupTo !== null) {
    const d = load.pickupDate;
    if (d === null || (s.pickupFrom !== null && d < s.pickupFrom) || (s.pickupTo !== null && d > s.pickupTo)) failed.push('pickup');
  }

  if (s.minCreditScore !== null && (load.creditScore === null || load.creditScore < s.minCreditScore)) failed.push('creditScore');
  if (s.maxDaysToPay !== null && (load.daysToPay === null || load.daysToPay > s.maxDaysToPay)) failed.push('daysToPay');

  if (s.minNetProfit !== null) {
    const profit = computeNetProfit(load.rate, load.miles, load.deadheadMiles, s.costPerMile);
    if (profit === null) {
      if (!unpricedOk) failed.push('netProfit');
    } else if (profit < s.minNetProfit) {
      failed.push('netProfit');
    }
  }

  const mcKey = (v: string) => v.toLowerCase().replace(/^mc[\s#:-]*/, '').trim();
  const blocked = new Set(s.blockedBrokers.map((b) => b.toLowerCase()));
  const blockedMcs = new Set(s.blockedBrokers.map(mcKey));
  if (
    (load.brokerName && blocked.has(load.brokerName.toLowerCase())) ||
    (load.brokerEmail && blocked.has(load.brokerEmail.toLowerCase())) ||
    (load.brokerMc && blockedMcs.has(mcKey(load.brokerMc)))
  ) {
    failed.push('broker');
  }

  return { matched: failed.length === 0, failed };
}
