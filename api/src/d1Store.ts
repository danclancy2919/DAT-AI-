import type { Store } from './store';
import type {
  ApiEvent, EmailRecord, LoadDetail, LoadStatus, NewLoad, ReplyRecord, Settings, Stats, StoredLoad,
} from '../../shared/types';

interface LoadRow {
  id: number; dat_load_id: string; origin: string; destination: string;
  miles: number | null; rate: number | null; rpm: number | null; equipment: string | null;
  weight: number | null; length: number | null; size: string | null; pickup_date: string | null;
  deadhead_miles: number | null; broker_name: string | null; broker_email: string | null;
  broker_phone: string | null; broker_mc: string | null; credit_score: number | null; days_to_pay: number | null;
  raw_json: string | null; status: string; found_at: string;
}
interface EmailRow {
  id: number; load_id: number; gmail_message_id: string | null; gmail_thread_id: string | null;
  subject: string; body: string; sent_at: string; status: string; error: string | null;
}
interface ReplyRow {
  id: number; email_id: number; gmail_message_id: string; from_address: string; received_at: string;
  body_text: string; hint_rate: number | null; hint_pickup: string | null;
}

function toLoad(r: LoadRow): StoredLoad {
  let raw: unknown = null;
  try { raw = r.raw_json ? JSON.parse(r.raw_json) : null; } catch { /* keep null */ }
  return {
    id: r.id, datLoadId: r.dat_load_id, origin: r.origin, destination: r.destination,
    miles: r.miles, rate: r.rate, rpm: r.rpm, equipment: r.equipment, weight: r.weight, length: r.length,
    size: r.size as StoredLoad['size'], pickupDate: r.pickup_date, deadheadMiles: r.deadhead_miles,
    brokerName: r.broker_name, brokerEmail: r.broker_email, brokerPhone: r.broker_phone,
    brokerMc: r.broker_mc, creditScore: r.credit_score, daysToPay: r.days_to_pay,
    raw, status: r.status as LoadStatus, foundAt: r.found_at,
  };
}
const toEmail = (r: EmailRow): EmailRecord => ({
  id: r.id, loadId: r.load_id, gmailMessageId: r.gmail_message_id, gmailThreadId: r.gmail_thread_id,
  subject: r.subject, body: r.body, sentAt: r.sent_at, status: r.status as EmailRecord['status'], error: r.error,
});
const toReply = (r: ReplyRow): ReplyRecord => ({
  id: r.id, emailId: r.email_id, gmailMessageId: r.gmail_message_id, fromAddress: r.from_address,
  receivedAt: r.received_at, bodyText: r.body_text, hintRate: r.hint_rate, hintPickup: r.hint_pickup,
});

export class D1Store implements Store {
  constructor(private db: D1Database) {}

  async getSettings() {
    const row = await this.db.prepare('SELECT json FROM settings WHERE id = 1').first<{ json: string }>();
    return row ? (JSON.parse(row.json) as Settings) : null;
  }

  async putSettings(s: Settings) {
    await this.db
      .prepare('INSERT INTO settings (id, json, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at')
      .bind(JSON.stringify(s), s.updatedAt)
      .run();
  }

  async upsertLoad(l: NewLoad, rpm: number | null, nowIso: string) {
    const res = await this.db
      .prepare(`INSERT INTO loads (dat_load_id, origin, destination, miles, rate, rpm, equipment, weight, length, size,
                  pickup_date, deadhead_miles, broker_name, broker_email, broker_phone, broker_mc, credit_score, days_to_pay,
                  raw_json, status, found_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(dat_load_id) DO NOTHING`)
      .bind(l.datLoadId, l.origin, l.destination, l.miles, l.rate, rpm, l.equipment, l.weight, l.length, l.size,
        l.pickupDate, l.deadheadMiles, l.brokerName, l.brokerEmail, l.brokerPhone, l.brokerMc, l.creditScore, l.daysToPay,
        JSON.stringify(l.raw ?? null), l.status, nowIso)
      .run();
    const row = await this.db.prepare('SELECT * FROM loads WHERE dat_load_id = ?').bind(l.datLoadId).first<LoadRow>();
    return { load: toLoad(row!), created: (res.meta.changes ?? 0) > 0 };
  }

  async listLoads(opts: { status?: LoadStatus; limit: number }) {
    const status = opts.status ?? null;
    const { results } = await this.db
      .prepare('SELECT * FROM loads WHERE (? IS NULL OR status = ?) ORDER BY id DESC LIMIT ?')
      .bind(status, status, opts.limit)
      .all<LoadRow>();
    return results.map(toLoad);
  }

  async getLoadDetail(id: number): Promise<LoadDetail | null> {
    const row = await this.db.prepare('SELECT * FROM loads WHERE id = ?').bind(id).first<LoadRow>();
    if (!row) return null;
    const emails = await this.db.prepare('SELECT * FROM emails WHERE load_id = ? ORDER BY id').bind(id).all<EmailRow>();
    const replies = await this.db
      .prepare('SELECT r.* FROM replies r JOIN emails e ON e.id = r.email_id WHERE e.load_id = ? ORDER BY r.received_at')
      .bind(id)
      .all<ReplyRow>();
    return { load: toLoad(row), emails: emails.results.map(toEmail), replies: replies.results.map(toReply) };
  }

  async setLoadStatus(id: number, status: LoadStatus, onlyFrom?: LoadStatus[]) {
    let sql = 'UPDATE loads SET status = ? WHERE id = ?';
    const args: unknown[] = [status, id];
    if (onlyFrom) {
      sql += ` AND status IN (${onlyFrom.map(() => '?').join(',')})`;
      args.push(...onlyFrom);
    }
    const res = await this.db.prepare(sql).bind(...args).run();
    return (res.meta.changes ?? 0) > 0;
  }

  async setLoadContact(id: number, contact: { brokerEmail: string; brokerPhone: string | null }, status: LoadStatus) {
    const res = await this.db
      .prepare("UPDATE loads SET broker_email = ?, broker_phone = COALESCE(?, broker_phone), status = ? WHERE id = ? AND status = 'no_email'")
      .bind(contact.brokerEmail, contact.brokerPhone, status, id)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async insertEmail(e: Omit<EmailRecord, 'id'>) {
    const res = await this.db
      .prepare('INSERT INTO emails (load_id, gmail_message_id, gmail_thread_id, subject, body, sent_at, status, error) VALUES (?,?,?,?,?,?,?,?)')
      .bind(e.loadId, e.gmailMessageId, e.gmailThreadId, e.subject, e.body, e.sentAt, e.status, e.error)
      .run();
    return { ...e, id: Number(res.meta.last_row_id) };
  }

  async getEmail(id: number) {
    const row = await this.db.prepare('SELECT * FROM emails WHERE id = ?').bind(id).first<EmailRow>();
    return row ? toEmail(row) : null;
  }

  async listPollableEmails(sinceIso: string) {
    const { results } = await this.db
      .prepare("SELECT * FROM emails WHERE status = 'sent' AND gmail_thread_id IS NOT NULL AND sent_at >= ? ORDER BY id")
      .bind(sinceIso)
      .all<EmailRow>();
    return results.map(toEmail);
  }

  async insertReply(r: Omit<ReplyRecord, 'id'>) {
    const res = await this.db
      .prepare('INSERT INTO replies (email_id, gmail_message_id, from_address, received_at, body_text, hint_rate, hint_pickup) VALUES (?,?,?,?,?,?,?) ON CONFLICT(gmail_message_id) DO NOTHING')
      .bind(r.emailId, r.gmailMessageId, r.fromAddress, r.receivedAt, r.bodyText, r.hintRate, r.hintPickup)
      .run();
    return { created: (res.meta.changes ?? 0) > 0 };
  }

  async addEvent(type: string, detail: string, at: string) {
    await this.db.prepare('INSERT INTO events (at, type, detail) VALUES (?,?,?)').bind(at, type, detail).run();
  }

  async listEvents(limit: number): Promise<ApiEvent[]> {
    const { results } = await this.db.prepare('SELECT id, at, type, detail FROM events ORDER BY id DESC LIMIT ?').bind(limit).all<ApiEvent>();
    return results;
  }

  async stats(sinceIso: string): Promise<Stats> {
    const grouped = await this.db.prepare('SELECT status, COUNT(*) AS c FROM loads GROUP BY status').all<{ status: LoadStatus; c: number }>();
    const byStatus: Partial<Record<LoadStatus, number>> = {};
    let total = 0;
    for (const g of grouped.results) { byStatus[g.status] = g.c; total += g.c; }
    const sent = await this.db.prepare("SELECT COUNT(*) AS c FROM emails WHERE status = 'sent' AND sent_at >= ?").bind(sinceIso).first<{ c: number }>();
    const seen = await this.db.prepare("SELECT value FROM kv WHERE key = 'last_seen'").first<{ value: string }>();
    return { total, byStatus, sentToday: sent?.c ?? 0, lastSeenAt: seen?.value ?? null };
  }

  async setLastSeen(at: string) {
    await this.db.prepare("INSERT INTO kv (key, value) VALUES ('last_seen', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(at).run();
  }
}
