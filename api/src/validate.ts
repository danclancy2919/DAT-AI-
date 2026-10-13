import type { LoadStatus, NewLoad } from '../../shared/types';
import { isValidEmail } from '../../shared/rules';

export type Parsed<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function str(errors: string[], name: string, v: unknown, max: number, required = false): string | null {
  if (v === null || v === undefined || v === '') {
    if (required) errors.push(`${name} is required`);
    return null;
  }
  if (typeof v !== 'string' || v.length > max) { errors.push(`${name} must be text up to ${max} characters`); return null; }
  const t = v.trim();
  if (t === '') {
    if (required) errors.push(`${name} is required`);
    return null;
  }
  return t;
}

/** Broker email ends up in a To: header, so anything that is not a plain address becomes null (never rejects the load). */
function cleanEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return isValidEmail(t) ? t : null;
}

function num(errors: string[], name: string, v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) { errors.push(`${name} must be a number >= 0 or null`); return null; }
  return v;
}

const NEW_LOAD_STATUSES: LoadStatus[] = ['found', 'queued', 'approved', 'no_email'];

export function parseNewLoad(body: unknown): Parsed<NewLoad> {
  if (!isObj(body)) return { ok: false, errors: ['body must be an object'] };
  const errors: string[] = [];
  const status = body.status as LoadStatus;
  if (!NEW_LOAD_STATUSES.includes(status)) errors.push(`status must be one of: ${NEW_LOAD_STATUSES.join(', ')}`);
  const size = body.size ?? null;
  if (size !== null && size !== 'full' && size !== 'partial') errors.push("size must be 'full', 'partial' or null");
  const pickup = str(errors, 'pickupDate', body.pickupDate, 10);
  if (pickup !== null && !/^\d{4}-\d{2}-\d{2}$/.test(pickup)) errors.push('pickupDate must be YYYY-MM-DD or null');

  let raw: unknown = body.raw ?? null;
  try { if (JSON.stringify(raw).length > 20000) raw = null; } catch { raw = null; }

  const load: NewLoad = {
    datLoadId: str(errors, 'datLoadId', body.datLoadId, 100, true) ?? '',
    origin: str(errors, 'origin', body.origin, 120, true) ?? '',
    destination: str(errors, 'destination', body.destination, 120, true) ?? '',
    miles: num(errors, 'miles', body.miles),
    rate: num(errors, 'rate', body.rate),
    equipment: str(errors, 'equipment', body.equipment, 80),
    weight: num(errors, 'weight', body.weight),
    length: num(errors, 'length', body.length),
    size: size as NewLoad['size'],
    pickupDate: pickup,
    deadheadMiles: num(errors, 'deadheadMiles', body.deadheadMiles),
    brokerName: str(errors, 'brokerName', body.brokerName, 200),
    brokerEmail: cleanEmail(body.brokerEmail),
    brokerPhone: str(errors, 'brokerPhone', body.brokerPhone, 60),
    brokerMc: str(errors, 'brokerMc', body.brokerMc, 40),
    creditScore: num(errors, 'creditScore', body.creditScore),
    daysToPay: num(errors, 'daysToPay', body.daysToPay),
    raw,
    status,
  };
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: load };
}

export interface ContactInput { brokerEmail: string; brokerPhone: string | null; status: 'queued' | 'approved' }

/** Unlike a new load, a contact update exists only to set the email, so an unsafe one is rejected (400). */
export function parseContact(body: unknown): Parsed<ContactInput> {
  if (!isObj(body)) return { ok: false, errors: ['body must be an object'] };
  const errors: string[] = [];
  const email = typeof body.brokerEmail === 'string' ? body.brokerEmail.trim() : '';
  if (!isValidEmail(email)) errors.push('brokerEmail must be a single plain email address');
  const status = body.status ?? 'queued';
  if (status !== 'queued' && status !== 'approved') errors.push("status must be 'queued' or 'approved'");
  const brokerPhone = str(errors, 'brokerPhone', body.brokerPhone, 60);
  const value: ContactInput = { brokerEmail: email, brokerPhone, status: status as ContactInput['status'] };
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

export interface EmailInput {
  loadId: number; gmailMessageId: string | null; gmailThreadId: string | null; subject: string; body: string;
  sentAt: string; status: 'sent' | 'failed'; error: string | null;
}

export function parseEmail(body: unknown): Parsed<EmailInput> {
  if (!isObj(body)) return { ok: false, errors: ['body must be an object'] };
  const errors: string[] = [];
  if (typeof body.loadId !== 'number' || !Number.isInteger(body.loadId) || body.loadId < 1) errors.push('loadId must be a positive integer');
  if (body.status !== 'sent' && body.status !== 'failed') errors.push("status must be 'sent' or 'failed'");
  if (!isIso(body.sentAt)) errors.push('sentAt must be an ISO date');
  const value: EmailInput = {
    loadId: body.loadId as number,
    gmailMessageId: str(errors, 'gmailMessageId', body.gmailMessageId, 200),
    gmailThreadId: str(errors, 'gmailThreadId', body.gmailThreadId, 200),
    subject: typeof body.subject === 'string' && body.subject.length <= 998 ? body.subject : (errors.push('subject must be text up to 998 characters'), ''),
    body: typeof body.body === 'string' && body.body.length <= 20000 ? body.body : (errors.push('body must be text up to 20000 characters'), ''),
    sentAt: body.sentAt as string,
    status: body.status as 'sent' | 'failed',
    error: str(errors, 'error', body.error, 2000),
  };
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

export interface ReplyInput {
  emailId: number; gmailMessageId: string; fromAddress: string; receivedAt: string; bodyText: string;
  hintRate: number | null; hintPickup: string | null;
}

export function parseReply(body: unknown): Parsed<ReplyInput> {
  if (!isObj(body)) return { ok: false, errors: ['body must be an object'] };
  const errors: string[] = [];
  if (typeof body.emailId !== 'number' || !Number.isInteger(body.emailId) || body.emailId < 1) errors.push('emailId must be a positive integer');
  if (!isIso(body.receivedAt)) errors.push('receivedAt must be an ISO date');
  const value: ReplyInput = {
    emailId: body.emailId as number,
    gmailMessageId: str(errors, 'gmailMessageId', body.gmailMessageId, 200, true) ?? '',
    fromAddress: str(errors, 'fromAddress', body.fromAddress, 320, true) ?? '',
    receivedAt: body.receivedAt as string,
    bodyText: typeof body.bodyText === 'string' && body.bodyText.length <= 50000 ? body.bodyText : (errors.push('bodyText must be text up to 50000 characters'), ''),
    hintRate: num(errors, 'hintRate', body.hintRate),
    hintPickup: str(errors, 'hintPickup', body.hintPickup, 60),
  };
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

export function parseEvent(body: unknown): Parsed<{ type: string; detail: string }> {
  if (!isObj(body)) return { ok: false, errors: ['body must be an object'] };
  const errors: string[] = [];
  const type = str(errors, 'type', body.type, 40, true);
  const detail = typeof body.detail === 'string' && body.detail.length <= 2000 ? body.detail : (errors.push('detail must be text up to 2000 characters'), '');
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: { type: type as string, detail } };
}
