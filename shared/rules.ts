import type { ScannedLoad, SendLogEntry, Settings, TimeWindow } from './types';

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** True if `now` (local time) is inside the window. Supports overnight windows. null → false. */
export function isWithinWindow(now: Date, w: TimeWindow | null): boolean {
  if (!w) return false;
  const n = now.getHours() * 60 + now.getMinutes();
  const a = toMinutes(w.start);
  const b = toMinutes(w.end);
  if (a === b) return false;
  return a < b ? n >= a && n < b : n >= a || n < b;
}

export function isActiveNow(now: Date, active: TimeWindow | null): boolean {
  return active === null ? true : isWithinWindow(now, active);
}

/** Interval in minutes with ±30% jitter. `rand` is in [0, 1). */
export function nextDelayMs(minutes: number, rand: number): number {
  return minutes * 60000 * (0.7 + rand * 0.6);
}

const EMAIL_RE = /^[^\s@,;<>"()\\]+@[^\s@,;<>"()\\]+\.[^\s@,;<>"()\\]+$/;

/** C0 and C1 control characters (NUL, tab, CR/LF, DEL, NEL, ...): never part of an address we will email. */
const CONTROL_RE = /[\x00-\x1f\x7f-\x9f]/;

export function isValidEmail(s: string | null): s is string {
  return typeof s === 'string' && s.length <= 254 && !CONTROL_RE.test(s) && EMAIL_RE.test(s);
}

export type SendDecision =
  | { ok: true }
  | { ok: false; reason: 'no_email' | 'already_sent' | 'quiet_hours' | 'daily_cap' | 'broker_cooldown'; terminal: boolean };

function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function decideSend(a: { now: Date; settings: Settings; load: ScannedLoad; log: SendLogEntry[] }): SendDecision {
  const { now, settings, load, log } = a;
  if (!isValidEmail(load.brokerEmail)) return { ok: false, reason: 'no_email', terminal: true };
  if (log.some((e) => e.datLoadId === load.datLoadId)) return { ok: false, reason: 'already_sent', terminal: true };
  if (isWithinWindow(now, settings.quietHours)) return { ok: false, reason: 'quiet_hours', terminal: false };

  const sentToday = log.filter((e) => sameLocalDay(new Date(e.sentAt), now)).length;
  if (sentToday >= settings.dailySendCap) return { ok: false, reason: 'daily_cap', terminal: false };

  const email = load.brokerEmail.toLowerCase();
  const cutoff = now.getTime() - settings.brokerCooldownMinutes * 60000;
  if (log.some((e) => e.brokerEmail.toLowerCase() === email && new Date(e.sentAt).getTime() > cutoff)) {
    return { ok: false, reason: 'broker_cooldown', terminal: false };
  }
  return { ok: true };
}

export function filterNew(loads: ScannedLoad[], seen: ReadonlySet<string>): ScannedLoad[] {
  const batch = new Set<string>();
  const out: ScannedLoad[] = [];
  for (const l of loads) {
    if (seen.has(l.datLoadId) || batch.has(l.datLoadId)) continue;
    batch.add(l.datLoadId);
    out.push(l);
  }
  return out;
}
