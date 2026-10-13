import type { ScannedLoad, Settings } from './types';
import { computeRpm } from './rpm';

/** Collapse control characters (incl. CR/LF, line separators) and whitespace into single spaces. */
export function singleLine(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function templateVars(load: ScannedLoad, settings: Settings): Record<string, string> {
  const rpm = computeRpm(load.rate, load.miles);
  const raw: Record<string, string> = {
    origin: load.origin,
    destination: load.destination,
    rate: load.rate === null ? 'not posted' : `$${Math.round(load.rate).toLocaleString('en-US')}`,
    rpm: rpm === null ? 'n/a' : `$${rpm.toFixed(2)}/mi`,
    pickup: load.pickupDate ?? 'the posted date',
    equipment: load.equipment ?? 'the posted equipment',
    loadId: load.datLoadId,
    myName: settings.profile.name,
    myCompany: settings.profile.company,
    myMC: settings.profile.mc,
    myPhone: settings.profile.phone,
  };
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, singleLine(v)]));
}

export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m));
}

export function renderEmail(load: ScannedLoad, settings: Settings): { subject: string; body: string } {
  const vars = templateVars(load, settings);
  return {
    subject: singleLine(renderTemplate(settings.template.subject, vars)),
    body: renderTemplate(settings.template.body, vars),
  };
}
