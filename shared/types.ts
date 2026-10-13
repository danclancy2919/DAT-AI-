export type LoadStatus =
  | 'found' | 'queued' | 'approved' | 'sent' | 'replied' | 'no_email' | 'skipped' | 'failed';

export const LOAD_STATUSES: LoadStatus[] = [
  'found', 'queued', 'approved', 'sent', 'replied', 'no_email', 'skipped', 'failed',
];

/** A load as read from DAT and normalized by the adapter. */
export interface ScannedLoad {
  datLoadId: string;
  origin: string;            // "City, ST"
  destination: string;       // "City, ST"
  miles: number | null;
  rate: number | null;       // total USD
  equipment: string | null;
  weight: number | null;     // lbs
  length: number | null;     // ft
  size: 'full' | 'partial' | null;
  pickupDate: string | null; // YYYY-MM-DD
  deadheadMiles: number | null;
  brokerName: string | null;
  brokerEmail: string | null;
  brokerPhone: string | null;
  brokerMc: string | null;       // broker MC number, digits as DAT shows them
  creditScore: number | null;    // DAT broker credit score
  daysToPay: number | null;      // DAT broker average days-to-pay
  raw: unknown;
}

/** Body of POST /api/loads. */
export interface NewLoad extends ScannedLoad {
  status: LoadStatus;
}

export interface StoredLoad extends ScannedLoad {
  id: number;
  rpm: number | null;
  status: LoadStatus;
  foundAt: string; // ISO
}

export interface EmailRecord {
  id: number;
  loadId: number;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  subject: string;
  body: string;
  sentAt: string; // ISO
  status: 'sent' | 'failed';
  error: string | null;
}

export interface ReplyRecord {
  id: number;
  emailId: number;
  gmailMessageId: string;
  fromAddress: string;
  receivedAt: string; // ISO
  bodyText: string;
  hintRate: number | null;
  hintPickup: string | null;
}

export interface LoadDetail {
  load: StoredLoad;
  emails: EmailRecord[];
  replies: ReplyRecord[];
}

export interface Stats {
  total: number;
  byStatus: Partial<Record<LoadStatus, number>>;
  sentToday: number;
  lastSeenAt: string | null;
}

export interface ApiEvent {
  id: number;
  at: string;
  type: string;
  detail: string;
}

export interface TimeWindow {
  start: string; // 'HH:MM' 24h, local time
  end: string;
}

export interface Settings {
  version: 1;
  updatedAt: string;
  destinations: string[];        // "TX" or "Dallas, TX"; empty = anywhere
  origins: string[];             // same format; empty = anywhere
  maxDeadheadMiles: number | null;
  rpmMin: number | null;
  rpmMax: number | null;
  includeUnpriced: boolean;
  minTotalRate: number | null;
  equipment: string[];           // empty = any
  maxWeight: number | null;
  maxLength: number | null;
  size: 'any' | 'full' | 'partial';
  pickupFrom: string | null;     // YYYY-MM-DD
  pickupTo: string | null;
  blockedBrokers: string[];      // broker names, emails or MC numbers (do-not-use list)
  minCreditScore: number | null; // broker quality filters (DAT credit data)
  maxDaysToPay: number | null;
  costPerMile: number | null;    // your all-in cost per mile (loaded + deadhead)
  minNetProfit: number | null;   // rate - (miles + deadhead) * costPerMile
  mode: 'review' | 'auto';
  scanIntervalMinutes: number;
  activeHours: TimeWindow | null; // null = always scan
  quietHours: TimeWindow | null;  // null = no quiet hours
  dailySendCap: number;
  brokerCooldownMinutes: number;
  template: { subject: string; body: string };
  profile: { name: string; company: string; mc: string; phone: string };
  alerts: { ntfyTopic: string; desktop: boolean };
}

/** Local (extension-side) record of an email attempt, used for caps, cooldowns and crash safety. */
export interface SendLogEntry {
  datLoadId: string;
  loadId: number;
  brokerEmail: string;
  sentAt: string; // ISO
  state: 'attempting' | 'sent' | 'failed';
}
