import type { EmailRecord, ReplyRecord, SendLogEntry, Settings } from '../../../shared/types';
import type { CycleResult } from './types';

export type OutboxItem =
  | { op: 'postEmail'; payload: Omit<EmailRecord, 'id'> }
  | { op: 'postReply'; payload: Omit<ReplyRecord, 'id'> };

export interface LocalState {
  paused: boolean;
  /** DAT load ids that have been posted to the API (so they are never alerted or emailed twice). */
  seen: string[];
  /** Email attempts: used for the daily cap, broker cooldown and crash safety. */
  sendLog: SendLogEntry[];
  /** Gmail message ids of replies already reported. */
  repliesSeen: string[];
  /** API writes that failed after the email was already sent; retried every cycle. */
  outbox: OutboxItem[];
  settingsCache: Settings | null;
  pollCursor: number;
  lastScanAt: string | null;
  lastResult: CycleResult | null;
  /** Consecutive cycles where DAT was reachable but no usable loads were read. */
  emptyStreak: number;
  noDatSince: string | null;
  lastAlertAt: Record<string, string>;
}

export interface LocalStateStore {
  get(): Promise<LocalState>;
  set(s: LocalState): Promise<void>;
}

export function emptyState(): LocalState {
  return {
    paused: false, seen: [], sendLog: [], repliesSeen: [], outbox: [], settingsCache: null,
    pollCursor: 0, lastScanAt: null, lastResult: null, emptyStreak: 0, noDatSince: null, lastAlertAt: {},
  };
}

export const trimTail = <T>(arr: T[], max: number): T[] => (arr.length > max ? arr.slice(arr.length - max) : arr);

export function chromeStateStore(): LocalStateStore {
  return {
    async get() {
      const r = await chrome.storage.local.get('state');
      return { ...emptyState(), ...(r.state ?? {}) };
    },
    async set(s) {
      await chrome.storage.local.set({ state: s });
    },
  };
}
