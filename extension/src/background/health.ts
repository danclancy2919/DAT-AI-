import type { LocalState } from './localState';
import type { CycleResult } from './types';

export interface HealthAlert { key: string; title: string; message: string }

const COOLDOWN_MS = 6 * 3600_000;
const NO_DAT_AFTER_MS = 30 * 60_000;
const EMPTY_AFTER_CYCLES = 6;

/** Decide which "something needs your attention" alerts to send now. Mutates the alert bookkeeping in `state`. */
export function healthAlerts(a: { now: Date; result: CycleResult; state: LocalState }): HealthAlert[] {
  const { now, result, state } = a;
  const alerts: HealthAlert[] = [];
  const due = (key: string) => {
    const last = state.lastAlertAt[key];
    return !last || now.getTime() - new Date(last).getTime() >= COOLDOWN_MS;
  };
  const raise = (key: string, title: string, message: string) => {
    if (!due(key)) return;
    state.lastAlertAt[key] = now.toISOString();
    alerts.push({ key, title, message });
  };

  if (result.needsGmailSignIn) {
    raise('gmail', 'Gmail sign-in needed', 'Sending is paused until you open the DAT Load Monitor popup and choose "Sign in to Gmail". Matches the extension could not send are left as "Needs approval" on the dashboard.');
  }

  if (result.skipped === 'no DAT tab') {
    state.noDatSince ??= now.toISOString();
    if (now.getTime() - new Date(state.noDatSince).getTime() >= NO_DAT_AFTER_MS) {
      raise('no-dat', 'DAT is not open', 'No DAT search tab has been open for 30+ minutes, so nothing is being scanned.');
    }
  } else if (result.skipped !== 'paused' && result.skipped !== 'outside active hours') {
    state.noDatSince = null;
  }

  if (state.emptyStreak >= EMPTY_AFTER_CYCLES) {
    raise('scraper', 'No loads could be read from DAT', 'DAT is open but no usable loads were read for several scans. Is a search open, or did DAT change its page? Run Calibrate in the popup.');
  }
  return alerts;
}
