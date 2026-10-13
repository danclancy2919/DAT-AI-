import type { ScannedLoad } from '../../../shared/types';
import { isValidEmail } from '../../../shared/rules';
import { calibrationReport, extractContacts, extractLoadsFromPayload, type CalibrationReport } from './adapter';
import { DAT_GRAPHQL } from './fieldMap';

export function classifyPayload(url: string, text: string): 'loads' | 'details' | null {
  if (!url.includes(DAT_GRAPHQL.urlIncludes)) return null;
  if (text.includes(DAT_GRAPHQL.loadsMarker)) return 'loads';
  if (text.includes(DAT_GRAPHQL.detailsMarker)) return 'details';
  return null;
}

/** Holds recently seen loads and their contact details, for the content script to hand to the extension. */
export class LoadCollector {
  payloadsSeen = 0;
  private loads = new Map<string, { load: ScannedLoad; at: number }>();
  private contacts = new Map<string, { email: string | null; phone: string | null; at: number }>();

  constructor(private ttlMs = 60 * 60 * 1000) {}

  ingestLoads(payload: unknown, nowMs: number): number {
    this.payloadsSeen++;
    const found = extractLoadsFromPayload(payload);
    for (const load of found) this.loads.set(load.datLoadId, { load, at: nowMs });
    return found.length;
  }

  ingestDetails(payload: unknown, nowMs: number): number {
    this.payloadsSeen++;
    const found = extractContacts(payload);
    for (const c of found) {
      // field by field: a later response without a (valid) email or phone never erases one seen earlier
      const prev = this.contacts.get(c.id);
      this.contacts.set(c.id, { email: c.email ?? prev?.email ?? null, phone: c.phone ?? prev?.phone ?? null, at: nowMs });
    }
    return found.length;
  }

  read(nowMs: number): ScannedLoad[] {
    const cutoff = nowMs - this.ttlMs;
    for (const [id, v] of this.loads) if (v.at < cutoff) this.loads.delete(id);
    for (const [id, v] of this.contacts) if (v.at < cutoff) this.contacts.delete(id);
    return [...this.loads.values()].map(({ load }) => {
      const c = this.contacts.get(load.datLoadId);
      if (!c) return { ...load };
      const email = load.brokerEmail ?? (c.email !== null && isValidEmail(c.email) ? c.email : null);
      return { ...load, brokerEmail: email, brokerPhone: load.brokerPhone ?? c.phone };
    });
  }

  report(nowMs: number): CalibrationReport {
    return calibrationReport(this.read(nowMs), this.payloadsSeen);
  }
}
