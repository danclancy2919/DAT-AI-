import type {
  ApiEvent, EmailRecord, LoadDetail, LoadStatus, NewLoad, ReplyRecord, Settings, Stats, StoredLoad,
} from '../../shared/types';

export interface Store {
  getSettings(): Promise<Settings | null>;
  putSettings(s: Settings): Promise<void>;
  /** Insert unless `datLoadId` already exists. Returns the stored row either way. */
  upsertLoad(load: NewLoad, rpm: number | null, nowIso: string): Promise<{ load: StoredLoad; created: boolean }>;
  /** Newest first. */
  listLoads(opts: { status?: LoadStatus; limit: number }): Promise<StoredLoad[]>;
  getLoadDetail(id: number): Promise<LoadDetail | null>;
  /** Returns true if a row changed. `onlyFrom` restricts which current statuses may transition. */
  setLoadStatus(id: number, status: LoadStatus, onlyFrom?: LoadStatus[]): Promise<boolean>;
  /**
   * Fill in the broker contact of a load that is still `no_email` and move it to `status`.
   * The phone is replaced only when a non-null one is given. True only if a `no_email` row changed.
   */
  setLoadContact(id: number, contact: { brokerEmail: string; brokerPhone: string | null }, status: LoadStatus): Promise<boolean>;
  insertEmail(e: Omit<EmailRecord, 'id'>): Promise<EmailRecord>;
  getEmail(id: number): Promise<EmailRecord | null>;
  /** Sent emails with a Gmail thread id, sent at or after `sinceIso`. */
  listPollableEmails(sinceIso: string): Promise<EmailRecord[]>;
  /** De-duplicated on gmailMessageId. */
  insertReply(r: Omit<ReplyRecord, 'id'>): Promise<{ created: boolean }>;
  addEvent(type: string, detail: string, at: string): Promise<void>;
  /** Newest first. */
  listEvents(limit: number): Promise<ApiEvent[]>;
  stats(sinceIso: string): Promise<Stats>;
  setLastSeen(at: string): Promise<void>;
}
