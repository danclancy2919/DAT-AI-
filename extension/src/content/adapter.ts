import type { ScannedLoad } from '../../../shared/types';
import { formatLocation, parseLocation } from '../../../shared/location';
import { isValidEmail } from '../../../shared/rules';
import { FIELD_PATHS, type DomSelectors } from './fieldMap';

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function pick(rec: Rec, paths: string[]): unknown {
  for (const p of paths) {
    const v = getPath(rec, p);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /\d/.test(v)) {
    const n = Number(v.replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  if (isRec(v)) return toNumber(v.amount ?? v.value ?? v.rateUsd);
  return null;
}

export function toText(v: unknown): string | null {
  if (typeof v === 'string') { const t = v.trim(); return t || null; }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (Array.isArray(v)) return v.length > 0 ? toText(v[0]) : null;
  return null;
}

export function toDate(v: unknown): string | null {
  const t = toText(v);
  if (!t) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
  if (us) return `${us[3].length === 2 ? `20${us[3]}` : us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  return null;
}

export function toSize(v: unknown): 'full' | 'partial' | null {
  const t = toText(v)?.toLowerCase();
  if (!t) return null;
  if (t.includes('part') || t.includes('ltl')) return 'partial';
  if (t.includes('full') || t === 'tl') return 'full';
  return null;
}

function readLocation(rec: Rec, p: { text: string[]; city: string[]; state: string[] }): string | null {
  const text = pick(rec, p.text);
  if (typeof text === 'string' && text.trim()) {
    const parsed = parseLocation(text);
    return parsed ? formatLocation(parsed) : text.trim();
  }
  const city = toText(pick(rec, p.city));
  const state = toText(pick(rec, p.state));
  if (city && state) return `${city}, ${state}`;
  return city ?? state ?? null;
}

const safeEmail = (v: unknown): string | null => {
  const t = toText(v);
  return t !== null && isValidEmail(t) ? t : null;
};

const noZero = (n: number | null): number | null => (n === 0 ? null : n);

export function normalizeRecord(rec: Rec): ScannedLoad | null {
  const id = toText(pick(rec, FIELD_PATHS.id));
  const origin = readLocation(rec, FIELD_PATHS.origin);
  const destination = readLocation(rec, FIELD_PATHS.destination);
  if (!id || !origin || !destination) return null;
  return {
    datLoadId: id,
    origin,
    destination,
    miles: toNumber(pick(rec, FIELD_PATHS.miles)),
    rate: noZero(toNumber(pick(rec, FIELD_PATHS.rate))), // DAT shows 0 for "no rate posted"
    equipment: toText(pick(rec, FIELD_PATHS.equipment)),
    weight: toNumber(pick(rec, FIELD_PATHS.weight)),
    length: toNumber(pick(rec, FIELD_PATHS.length)),
    size: toSize(pick(rec, FIELD_PATHS.size)),
    pickupDate: toDate(pick(rec, FIELD_PATHS.pickup)),
    deadheadMiles: toNumber(pick(rec, FIELD_PATHS.deadhead)),
    brokerName: toText(pick(rec, FIELD_PATHS.company)),
    brokerEmail: safeEmail(pick(rec, FIELD_PATHS.email)),
    brokerPhone: toText(pick(rec, FIELD_PATHS.phone)),
    brokerMc: toText(pick(rec, FIELD_PATHS.mc)),
    creditScore: toNumber(pick(rec, FIELD_PATHS.creditScore)),
    daysToPay: toNumber(pick(rec, FIELD_PATHS.daysToPay)),
    raw: rec,
  };
}

/** Find every load-shaped record anywhere in a (GraphQL) response. */
export function extractLoadsFromPayload(payload: unknown): ScannedLoad[] {
  const found = new Map<string, ScannedLoad>();
  const visit = (node: unknown, depth: number): void => {
    if (depth > 8 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      const loads = node.map((n) => (isRec(n) ? normalizeRecord(n) : null)).filter((l): l is ScannedLoad => l !== null);
      if (loads.length > 0) { for (const l of loads) found.set(l.datLoadId, l); return; }
      node.forEach((n) => visit(n, depth + 1));
      return;
    }
    const single = normalizeRecord(node as Rec);
    if (single) { found.set(single.datLoadId, single); return; }
    Object.values(node as Rec).forEach((v) => visit(v, depth + 1));
  };
  visit(payload, 0);
  return [...found.values()];
}

export interface Contact { id: string; email: string | null; phone: string | null }

/** Read broker contact details from a load-details response. */
export function extractContacts(payload: unknown): Contact[] {
  const out: Contact[] = [];
  const visit = (node: unknown, depth: number): void => {
    if (depth > 8 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((n) => visit(n, depth + 1)); return; }
    const rec = node as Rec;
    const id = toText(pick(rec, FIELD_PATHS.id));
    const email = safeEmail(pick(rec, FIELD_PATHS.email));
    const phone = toText(pick(rec, FIELD_PATHS.phone));
    if (id && (email || phone)) { out.push({ id, email, phone }); return; }
    Object.values(rec).forEach((v) => visit(v, depth + 1));
  };
  visit(payload, 0);
  return out;
}

/** Fallback: read the visible results table. */
export function parseDomRows(doc: Document, sel: DomSelectors): ScannedLoad[] {
  const out: ScannedLoad[] = [];
  doc.querySelectorAll(sel.row).forEach((row) => {
    const text = (s: string) => row.querySelector(s)?.textContent?.trim() || null;
    const id = row.getAttribute(sel.idAttr)?.trim();
    const origin = text(sel.origin);
    const destination = text(sel.destination);
    if (!id || !origin || !destination) return;

    let email: string | null = null;
    const mailto = row.querySelector(sel.mailto)?.getAttribute('href') ?? '';
    if (/^mailto:/i.test(mailto)) {
      try { email = safeEmail(decodeURIComponent(mailto.slice(7).split('?')[0])); } catch { email = null; }
    }
    const tel = row.querySelector(sel.tel)?.getAttribute('href') ?? '';
    const o = parseLocation(origin);
    const d = parseLocation(destination);
    out.push({
      datLoadId: id,
      origin: o ? formatLocation(o) : origin,
      destination: d ? formatLocation(d) : destination,
      miles: toNumber(text(sel.miles)),
      rate: toNumber(text(sel.rate)),
      equipment: text(sel.equipment),
      weight: null, length: null, size: null,
      pickupDate: toDate(text(sel.pickup)),
      deadheadMiles: null,
      brokerName: text(sel.company),
      brokerEmail: email,
      brokerPhone: /^tel:/i.test(tel) ? tel.slice(4) : null,
      brokerMc: null, creditScore: null, daysToPay: null,
      raw: null,
    });
  });
  return out;
}

export interface CalibrationReport {
  payloadsSeen: number;
  loadCount: number;
  recognized: Record<string, number>;
  sampleRawKeys: string[];
  sample: Omit<ScannedLoad, 'raw'> | null;
}

const REPORT_FIELDS = [
  'miles', 'rate', 'equipment', 'weight', 'length', 'size', 'pickupDate', 'deadheadMiles',
  'brokerName', 'brokerEmail', 'brokerPhone', 'brokerMc', 'creditScore', 'daysToPay',
] as const;

const KEY_DEPTH = 4;
const MAX_KEYS = 300;

/** Dotted paths of a record down to KEY_DEPTH levels (e.g. "rateInfo.rate.rateUsd"), de-duplicated, at most MAX_KEYS. */
function rawKeyPaths(raw: Rec): string[] {
  const out = new Set<string>();
  const walk = (rec: Rec, prefix: string, depth: number): void => {
    for (const [k, v] of Object.entries(rec)) {
      if (out.size >= MAX_KEYS) return;
      const path = prefix ? `${prefix}.${k}` : k;
      out.add(path);
      if (depth < KEY_DEPTH && isRec(v)) walk(v, path, depth + 1);
    }
  };
  walk(raw, '', 1);
  return [...out];
}

export function calibrationReport(loads: ScannedLoad[], payloadsSeen: number): CalibrationReport {
  const recognized = Object.fromEntries(REPORT_FIELDS.map((f) => [f, loads.filter((l) => l[f] !== null).length]));
  const raw = loads[0]?.raw;
  const sampleRawKeys = isRec(raw) ? rawKeyPaths(raw) : [];
  const first = loads[0];
  const sample = first ? (({ raw: _raw, ...rest }) => rest)(first) : null;
  return { payloadsSeen, loadCount: loads.length, recognized, sampleRawKeys, sample };
}
