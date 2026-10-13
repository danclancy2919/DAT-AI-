export function computeRpm(rate: number | null, miles: number | null): number | null {
  if (rate === null || miles === null) return null;
  if (!Number.isFinite(rate) || !Number.isFinite(miles) || miles <= 0 || rate < 0) return null;
  return Math.round((rate / miles) * 100) / 100;
}

/** rate - (loaded + deadhead miles) * costPerMile, rounded to cents. null if any input is unknown. */
export function computeNetProfit(
  rate: number | null, miles: number | null, deadheadMiles: number | null, costPerMile: number | null,
): number | null {
  if (rate === null || miles === null || deadheadMiles === null || costPerMile === null) return null;
  if (![rate, miles, deadheadMiles, costPerMile].every(Number.isFinite) || rate < 0 || miles < 0 || deadheadMiles < 0 || costPerMile < 0) return null;
  return Math.round((rate - (miles + deadheadMiles) * costPerMile) * 100) / 100;
}
