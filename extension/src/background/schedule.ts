import { nextDelayMs } from '../../../shared/rules';

const DEFAULT_MINUTES = 5;
const MIN_MINUTES = 2;

/** Scan interval in minutes: at least 2; anything missing, negative or non-numeric falls back to 5. */
export function intervalMinutes(raw: unknown): number {
  if (typeof raw !== 'number' && !(typeof raw === 'string' && raw.trim() !== '')) return DEFAULT_MINUTES;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.max(MIN_MINUTES, n) : DEFAULT_MINUTES;
}

export interface SchedulerDeps {
  getMinutes: () => Promise<number | undefined | null>;
  createAlarm: (whenMs: number) => void | Promise<void>;
  now: () => number;
  rand: () => number;
}

/** Returns a function that arms the next one-shot scan alarm. It never rejects: a failure here must not stop the schedule from being retried on the next run. */
export function createScheduler(deps: SchedulerDeps): () => Promise<void> {
  return async () => {
    let minutes: number | undefined | null;
    try { minutes = await deps.getMinutes(); } catch { minutes = DEFAULT_MINUTES; }
    try {
      await deps.createAlarm(deps.now() + nextDelayMs(intervalMinutes(minutes), deps.rand()));
    } catch { /* swallow: the next runScan re-arms again */ }
  };
}
