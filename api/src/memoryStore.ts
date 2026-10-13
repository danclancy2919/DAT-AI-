import type { Store } from './store';
import type {
  ApiEvent, EmailRecord, LoadDetail, LoadStatus, NewLoad, ReplyRecord, Settings, Stats, StoredLoad,
} from '../../shared/types';

export class MemoryStore implements Store {
  private settings: Settings | null = null;
  private loads: StoredLoad[] = [];
  private emails: EmailRecord[] = [];
  private replies: ReplyRecord[] = [];
  private events: ApiEvent[] = [];
  private lastSeen: string | null = null;

  async getSettings() { return this.settings; }
  async putSettings(s: Settings) { this.settings = s; }

  async upsertLoad(load: NewLoad, rpm: number | null, nowIso: string) {
    const existing = this.loads.find((l) => l.datLoadId === load.datLoadId);
    if (existing) return { load: existing, created: false };
    const { status, ...rest } = load;
    const stored: StoredLoad = { ...rest, id: this.loads.length + 1, rpm, status, foundAt: nowIso };
    this.loads.push(stored);
    return { load: stored, created: true };
  }

  async listLoads(opts: { status?: LoadStatus; limit: number }) {
    return this.loads.filter((l) => !opts.status || l.status === opts.status).slice().reverse().slice(0, opts.limit);
  }

  async getLoadDetail(id: number): Promise<LoadDetail | null> {
    const load = this.loads.find((l) => l.id === id);
    if (!load) return null;
    const emails = this.emails.filter((e) => e.loadId === id);
    const ids = new Set(emails.map((e) => e.id));
    return { load, emails, replies: this.replies.filter((r) => ids.has(r.emailId)) };
  }

  async setLoadStatus(id: number, status: LoadStatus, onlyFrom?: LoadStatus[]) {
    const load = this.loads.find((l) => l.id === id);
    if (!load || (onlyFrom && !onlyFrom.includes(load.status))) return false;
    load.status = status;
    return true;
  }

  async setLoadContact(id: number, contact: { brokerEmail: string; brokerPhone: string | null }, status: LoadStatus) {
    const load = this.loads.find((l) => l.id === id);
    if (!load || load.status !== 'no_email') return false;
    load.brokerEmail = contact.brokerEmail;
    if (contact.brokerPhone !== null) load.brokerPhone = contact.brokerPhone;
    load.status = status;
    return true;
  }

  async insertEmail(e: Omit<EmailRecord, 'id'>) {
    const rec: EmailRecord = { ...e, id: this.emails.length + 1 };
    this.emails.push(rec);
    return rec;
  }
  async getEmail(id: number) { return this.emails.find((e) => e.id === id) ?? null; }
  async listPollableEmails(sinceIso: string) {
    return this.emails.filter((e) => e.status === 'sent' && e.gmailThreadId !== null && e.sentAt >= sinceIso);
  }

  async insertReply(r: Omit<ReplyRecord, 'id'>) {
    if (this.replies.some((x) => x.gmailMessageId === r.gmailMessageId)) return { created: false };
    this.replies.push({ ...r, id: this.replies.length + 1 });
    return { created: true };
  }

  async addEvent(type: string, detail: string, at: string) {
    this.events.push({ id: this.events.length + 1, at, type, detail });
  }
  async listEvents(limit: number) { return this.events.slice().reverse().slice(0, limit); }

  async stats(sinceIso: string): Promise<Stats> {
    const byStatus: Partial<Record<LoadStatus, number>> = {};
    for (const l of this.loads) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;
    return {
      total: this.loads.length,
      byStatus,
      sentToday: this.emails.filter((e) => e.status === 'sent' && e.sentAt >= sinceIso).length,
      lastSeenAt: this.lastSeen,
    };
  }
  async setLastSeen(at: string) { this.lastSeen = at; }
}
