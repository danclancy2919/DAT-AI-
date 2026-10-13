export interface ParsedLocation {
  city: string | null;
  state: string;
}

export function parseLocation(input: string): ParsedLocation | null {
  const s = input.trim().replace(/\s+/g, ' ');
  const stateOnly = /^([A-Za-z]{2})$/.exec(s);
  if (stateOnly) return { city: null, state: stateOnly[1].toUpperCase() };
  const cityState = /^(.+?)\s*,\s*([A-Za-z]{2})$/.exec(s);
  if (cityState) return { city: cityState[1].trim(), state: cityState[2].toUpperCase() };
  return null;
}

export function formatLocation(p: ParsedLocation): string {
  return p.city ? `${p.city}, ${p.state}` : p.state;
}

export function locationMatches(entry: ParsedLocation, loc: ParsedLocation | null): boolean {
  if (!loc) return false;
  if (entry.state !== loc.state) return false;
  if (entry.city === null) return true;
  return loc.city !== null && entry.city.toLowerCase() === loc.city.toLowerCase();
}
