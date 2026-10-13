import type { Settings, TimeWindow } from './types';
import { parseLocation, formatLocation } from './location';

export const TEMPLATE_VARS = [
  'origin', 'destination', 'rate', 'rpm', 'pickup', 'equipment', 'loadId',
  'myName', 'myCompany', 'myMC', 'myPhone',
] as const;
export type TemplateVar = (typeof TEMPLATE_VARS)[number];

export function defaultSettings(): Settings {
  return {
    version: 1,
    updatedAt: new Date(0).toISOString(),
    destinations: [],
    origins: [],
    maxDeadheadMiles: null,
    rpmMin: null,
    rpmMax: null,
    includeUnpriced: false,
    minTotalRate: null,
    equipment: [],
    maxWeight: null,
    maxLength: null,
    size: 'any',
    pickupFrom: null,
    pickupTo: null,
    blockedBrokers: [],
    minCreditScore: null,
    maxDaysToPay: null,
    costPerMile: null,
    minNetProfit: null,
    mode: 'review',
    scanIntervalMinutes: 5,
    activeHours: null,
    quietHours: null,
    dailySendCap: 20,
    brokerCooldownMinutes: 60,
    template: {
      subject: 'Load {loadId}: {origin} to {destination}',
      body: [
        'Hi,',
        '',
        "I'm interested in your load from {origin} to {destination} (ref {loadId}), pickup {pickup}, {equipment}.",
        '',
        'Is it still available? Please send the rate, pickup/delivery times and any special requirements.',
        '',
        'Thanks,',
        '{myName}',
        '{myCompany}',
        'MC# {myMC}',
        '{myPhone}',
      ].join('\n'),
    },
    profile: { name: '', company: '', mc: '', phone: '' },
    alerts: { ntfyTopic: '', desktop: true },
  };
}

export type SettingsResult = { ok: true; settings: Settings } | { ok: false; errors: string[] };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TOPIC_RE = /^[A-Za-z0-9_-]{8,64}$/;

function nullableNumber(errors: string[], name: string, v: unknown, min: number, max: number): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    errors.push(`${name} must be a number between ${min} and ${max}, or empty`);
    return null;
  }
  return v;
}

function intIn(errors: string[], name: string, v: unknown, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    errors.push(`${name} must be a whole number between ${min} and ${max}`);
    return min;
  }
  return v;
}

function bool(errors: string[], name: string, v: unknown): boolean {
  if (typeof v !== 'boolean') { errors.push(`${name} must be true or false`); return false; }
  return v;
}

function oneOf<T extends string>(errors: string[], name: string, v: unknown, allowed: readonly T[]): T {
  if (typeof v !== 'string' || !allowed.includes(v as T)) {
    errors.push(`${name} must be one of: ${allowed.join(', ')}`);
    return allowed[0];
  }
  return v as T;
}

function strings(errors: string[], name: string, v: unknown, maxLen: number): string[] {
  if (!Array.isArray(v)) { errors.push(`${name} must be a list`); return []; }
  const out: string[] = [];
  v.forEach((item, i) => {
    if (typeof item !== 'string') { errors.push(`${name}[${i}] must be text`); return; }
    const t = item.trim().replace(/\s+/g, ' ');
    if (!t) return;
    if (t.length > maxLen) { errors.push(`${name}[${i}] is longer than ${maxLen} characters`); return; }
    if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  });
  return out;
}

function locations(errors: string[], name: string, v: unknown): string[] {
  if (!Array.isArray(v)) { errors.push(`${name} must be a list`); return []; }
  const out: string[] = [];
  v.forEach((item, i) => {
    if (typeof item !== 'string') { errors.push(`${name}[${i}] must be text`); return; }
    const t = item.trim();
    if (!t) return;
    const p = parseLocation(t);
    if (!p) { errors.push(`${name}[${i}] "${t}" must be a 2-letter state (TX) or "City, ST"`); return; }
    const f = formatLocation(p);
    if (!out.some((o) => o.toLowerCase() === f.toLowerCase())) out.push(f);
  });
  return out;
}

function realDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function nullableDate(errors: string[], name: string, v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !realDate(v)) { errors.push(`${name} must be a real date as YYYY-MM-DD`); return null; }
  return v;
}

function timeWindow(errors: string[], name: string, v: unknown): TimeWindow | null {
  if (v === null || v === undefined) return null;
  const w = v as Record<string, unknown>;
  if (typeof v !== 'object' || typeof w.start !== 'string' || typeof w.end !== 'string'
    || !TIME_RE.test(w.start) || !TIME_RE.test(w.end)) {
    errors.push(`${name} needs start and end times as HH:MM`);
    return null;
  }
  if (w.start === w.end) { errors.push(`${name} start and end must differ`); return null; }
  return { start: w.start, end: w.end };
}

/** Every {placeholder} whose text is not exactly a known variable ({ loadId }, {my-name} and {} included). */
function unknownVars(text: string): string[] {
  const bad: string[] = [];
  for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
    if (!(TEMPLATE_VARS as readonly string[]).includes(m[1]) && !bad.includes(m[1])) bad.push(m[1]);
  }
  return bad;
}

function template(errors: string[], v: unknown): { subject: string; body: string } {
  const t = (v ?? {}) as Record<string, unknown>;
  const subject = typeof t.subject === 'string' ? t.subject.trim() : '';
  const body = typeof t.body === 'string' ? t.body : '';
  if (!subject || subject.length > 200) errors.push('template.subject must be 1-200 characters');
  if (/[\r\n]/.test(subject)) errors.push('template.subject must be a single line');
  if (!body.trim() || body.length > 5000) errors.push('template.body must be 1-5000 characters');
  for (const name of new Set([...unknownVars(subject), ...unknownVars(body)])) {
    errors.push(`template uses unknown variable {${name}}`);
  }
  return { subject, body };
}

function profile(errors: string[], v: unknown): Settings['profile'] {
  const p = (v ?? {}) as Record<string, unknown>;
  const field = (k: string): string => {
    const x = p[k] ?? '';
    if (typeof x !== 'string' || x.length > 200) { errors.push(`profile.${k} must be text up to 200 characters`); return ''; }
    return x.trim();
  };
  return { name: field('name'), company: field('company'), mc: field('mc'), phone: field('phone') };
}

function alerts(errors: string[], v: unknown): Settings['alerts'] {
  const a = (v ?? {}) as Record<string, unknown>;
  const topic = typeof a.ntfyTopic === 'string' ? a.ntfyTopic.trim() : '';
  if (topic && !TOPIC_RE.test(topic)) errors.push('alerts.ntfyTopic must be 8-64 letters, numbers, - or _');
  return { ntfyTopic: topic, desktop: bool(errors, 'alerts.desktop', a.desktop) };
}

export function validateSettings(input: unknown, now: string = new Date().toISOString()): SettingsResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, errors: ['settings must be an object'] };
  }
  const errors: string[] = [];
  const r: Record<string, unknown> = { ...defaultSettings(), ...(input as Record<string, unknown>) };

  const s: Settings = {
    version: 1,
    updatedAt: now,
    destinations: locations(errors, 'destinations', r.destinations),
    origins: locations(errors, 'origins', r.origins),
    maxDeadheadMiles: nullableNumber(errors, 'maxDeadheadMiles', r.maxDeadheadMiles, 0, 5000),
    rpmMin: nullableNumber(errors, 'rpmMin', r.rpmMin, 0, 20),
    rpmMax: nullableNumber(errors, 'rpmMax', r.rpmMax, 0, 20),
    includeUnpriced: bool(errors, 'includeUnpriced', r.includeUnpriced),
    minTotalRate: nullableNumber(errors, 'minTotalRate', r.minTotalRate, 0, 100000),
    equipment: strings(errors, 'equipment', r.equipment, 40),
    maxWeight: nullableNumber(errors, 'maxWeight', r.maxWeight, 0, 200000),
    maxLength: nullableNumber(errors, 'maxLength', r.maxLength, 0, 200),
    size: oneOf(errors, 'size', r.size, ['any', 'full', 'partial'] as const),
    pickupFrom: nullableDate(errors, 'pickupFrom', r.pickupFrom),
    pickupTo: nullableDate(errors, 'pickupTo', r.pickupTo),
    blockedBrokers: strings(errors, 'blockedBrokers', r.blockedBrokers, 120),
    minCreditScore: nullableNumber(errors, 'minCreditScore', r.minCreditScore, 0, 1000),
    maxDaysToPay: nullableNumber(errors, 'maxDaysToPay', r.maxDaysToPay, 0, 365),
    costPerMile: nullableNumber(errors, 'costPerMile', r.costPerMile, 0, 20),
    minNetProfit: nullableNumber(errors, 'minNetProfit', r.minNetProfit, -100000, 100000),
    mode: oneOf(errors, 'mode', r.mode, ['review', 'auto'] as const),
    scanIntervalMinutes: intIn(errors, 'scanIntervalMinutes', r.scanIntervalMinutes, 2, 120),
    activeHours: timeWindow(errors, 'activeHours', r.activeHours),
    quietHours: timeWindow(errors, 'quietHours', r.quietHours),
    dailySendCap: intIn(errors, 'dailySendCap', r.dailySendCap, 0, 500),
    brokerCooldownMinutes: intIn(errors, 'brokerCooldownMinutes', r.brokerCooldownMinutes, 0, 1440),
    template: template(errors, r.template),
    profile: profile(errors, r.profile),
    alerts: alerts(errors, r.alerts),
  };

  if (s.rpmMin !== null && s.rpmMax !== null && s.rpmMin > s.rpmMax) errors.push('rpmMin must not be greater than rpmMax');
  if (s.pickupFrom !== null && s.pickupTo !== null && s.pickupFrom > s.pickupTo) errors.push('pickupFrom must not be after pickupTo');
  if (s.minNetProfit !== null && s.costPerMile === null) errors.push('costPerMile is required when minNetProfit is set');

  return errors.length > 0 ? { ok: false, errors } : { ok: true, settings: s };
}
