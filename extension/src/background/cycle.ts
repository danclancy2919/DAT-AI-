import type { ApiClient } from '../../../shared/apiClient';
import { ApiError } from '../../../shared/apiClient';
import type { EmailRecord, ReplyRecord, ScannedLoad, SendLogEntry, Settings, StoredLoad } from '../../../shared/types';
import { parseLocation } from '../../../shared/location';
import { matchLoad } from '../../../shared/matcher';
import { decideSend, filterNew, isActiveNow, isValidEmail } from '../../../shared/rules';
import { renderEmail } from '../../../shared/template';
import { GmailApiError, GmailAuthError, type GmailClient } from './gmail';
import { healthAlerts } from './health';
import { extractHints } from './hints';
import { trimTail, type LocalState, type LocalStateStore, type OutboxItem } from './localState';
import { blankResult, type AppNotification, type CycleResult, type DatRead } from './types';

export type CycleApi = Pick<
  ApiClient,
  'getSettings' | 'postLoad' | 'skip' | 'pendingApprovals' | 'postEmail' | 'pollableEmails' | 'postReply' | 'heartbeat' | 'postEvent'
>;

export interface CycleDeps {
  api: CycleApi;
  gmail: Pick<GmailClient, 'sendMessage' | 'getThread'>;
  /** null = no usable DAT tab. */
  readLoads: () => Promise<DatRead | null>;
  notify: (n: AppNotification, settings: Settings) => Promise<void>;
  state: LocalStateStore;
  now: () => Date;
}

const STALE_ATTEMPT_MS = 2 * 60_000;
const POLL_BATCH = 25;
const MAX_SEEN = 5000;

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A 4xx that retrying will never fix (401, 408 and 429 are treated as temporary). */
const isPermanent = (e: unknown) =>
  e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);

export function isCompleteLoad(l: ScannedLoad): boolean {
  return l.datLoadId.trim() !== '' && parseLocation(l.origin) !== null && parseLocation(l.destination) !== null;
}

async function safeNotify(deps: CycleDeps, n: AppNotification, settings: Settings): Promise<void> {
  try { await deps.notify(n, settings); } catch { /* alerts are best-effort */ }
}

function matchNotification(l: StoredLoad): AppNotification {
  const parts = [
    l.rate !== null ? `$${Math.round(l.rate).toLocaleString('en-US')}` : 'no rate posted',
    l.rpm !== null ? `$${l.rpm.toFixed(2)}/mi` : null,
    l.brokerName,
    l.status === 'no_email' ? 'no email - call the broker' : null,
  ].filter(Boolean);
  return { title: `Load match: ${l.origin} to ${l.destination}`, message: parts.join(' | '), path: `#/load/${l.id}` };
}

/** Save the cycle's state, keeping a Pause the popup wrote while the cycle was running. */
async function persist(deps: CycleDeps, state: LocalState): Promise<void> {
  const cur = await deps.state.get();
  state.paused = cur.paused;
  await deps.state.set(state);
}

/** Best-effort save for places where the work is already done and a storage failure must not undo it. */
async function persistQuietly(deps: CycleDeps, state: LocalState): Promise<void> {
  try { await persist(deps, state); } catch { /* the earlier saved state is still safe: see the stale-attempt reconcile */ }
}

/**
 * Record an email with the API. Returns true only if the API accepted it.
 * If the API is unreachable the record goes to the outbox (saved immediately) so it is never lost or re-sent.
 */
async function recordEmail(deps: CycleDeps, state: LocalState, result: CycleResult, payload: Omit<EmailRecord, 'id'>): Promise<boolean> {
  try {
    await deps.api.postEmail(payload);
    return true;
  } catch (e) {
    if (isPermanent(e)) result.errors.push(`could not record email: ${msg(e)}`);
    else { state.outbox.push({ op: 'postEmail', payload }); await persistQuietly(deps, state); }
    return false;
  }
}

async function reconcileStale(deps: CycleDeps, state: LocalState, now: Date, result: CycleResult): Promise<void> {
  const stale = state.sendLog.filter((e) => e.state === 'attempting' && now.getTime() - new Date(e.sentAt).getTime() > STALE_ATTEMPT_MS);
  for (const e of stale) {
    e.state = 'failed'; // keep it as the guard until the server has recorded the failure
    result.errors.push(`send interrupted for ${e.datLoadId}`);
    const acked = await recordEmail(deps, state, result, {
      loadId: e.loadId, gmailMessageId: null, gmailThreadId: null, subject: '(send interrupted)', body: '', sentAt: e.sentAt,
      status: 'failed', error: 'The send was interrupted before it was confirmed. Check your Gmail Sent folder before retrying.',
    });
    if (acked) state.sendLog = state.sendLog.filter((x) => x !== e);
  }
  if (stale.length > 0) await persist(deps, state);
}

async function flushOutbox(deps: CycleDeps, state: LocalState, result: CycleResult): Promise<void> {
  const remaining: OutboxItem[] = [];
  let blocked = false;
  for (const item of state.outbox) {
    if (blocked) { remaining.push(item); continue; }
    try {
      if (item.op === 'postEmail') {
        await deps.api.postEmail(item.payload);
        if (item.payload.status === 'failed') {
          // the server now says "failed", so nothing will resend this load: release its guard
          state.sendLog = state.sendLog.filter((x) => !(x.loadId === item.payload.loadId && x.state === 'failed'));
        }
      } else await deps.api.postReply(item.payload);
    } catch (e) {
      if (isPermanent(e)) { result.errors.push(`dropped unsendable ${item.op}: ${msg(e)}`); continue; }
      blocked = true;
      remaining.push(item);
    }
  }
  state.outbox = remaining;
}

async function scanStage(deps: CycleDeps, state: LocalState, settings: Settings, result: CycleResult): Promise<void> {
  let read: DatRead | null;
  try { read = await deps.readLoads(); } catch (e) { result.errors.push(`read DAT: ${msg(e)}`); result.skipped = 'no DAT tab'; return; }
  if (!read) { result.skipped = 'no DAT tab'; return; }

  const complete = read.loads.filter(isCompleteLoad);
  result.scanned = complete.length;
  result.rejected = read.loads.length - complete.length;
  state.emptyStreak = complete.length === 0 ? state.emptyStreak + 1 : 0;

  for (const load of filterNew(complete, new Set(state.seen))) {
    if (!matchLoad(load, settings).matched) continue;
    const status = !isValidEmail(load.brokerEmail) ? 'no_email' : settings.mode === 'auto' ? 'approved' : 'queued';
    try {
      const { load: stored, created } = await deps.api.postLoad({ ...load, status });
      state.seen = trimTail([...state.seen, load.datLoadId], MAX_SEEN); // only after the server has it
      if (created) {
        result.newMatches++;
        await safeNotify(deps, matchNotification(stored), settings);
      }
    } catch (e) {
      result.errors.push(`post ${load.datLoadId}: ${msg(e)}`);
    }
  }
}

async function sendStage(deps: CycleDeps, state: LocalState, settings: Settings, now: Date, result: CycleResult): Promise<void> {
  let pending: StoredLoad[];
  try { pending = await deps.api.pendingApprovals(); } catch (e) { result.errors.push(`approvals: ${msg(e)}`); return; }

  for (const load of pending) {
    const decision = decideSend({ now, settings, load, log: state.sendLog });
    if (!decision.ok) {
      if (decision.reason === 'no_email') { try { await deps.api.skip(load.id); } catch { /* retry next cycle */ } }
      continue; // other reasons: leave it approved; it is retried every cycle
    }

    if ((await deps.state.get()).paused) break; // the popup's Pause applies immediately, even mid-cycle

    const { subject, body } = renderEmail(load, settings);
    const entry: SendLogEntry = { datLoadId: load.datLoadId, loadId: load.id, brokerEmail: load.brokerEmail!, sentAt: now.toISOString(), state: 'attempting' };
    state.sendLog.push(entry);
    await persist(deps, state); // written BEFORE calling Gmail so a crash can never cause a second email

    let sent: { messageId: string; threadId: string };
    try {
      sent = await deps.gmail.sendMessage({ to: load.brokerEmail!, subject, body });
    } catch (e) {
      if (e instanceof GmailAuthError) {
        // nothing was sent: free the guard, leave the load approved and stop
        state.sendLog = state.sendLog.filter((x) => x !== entry);
        result.needsGmailSignIn = true;
        result.errors.push('Gmail sign-in needed');
        break;
      }
      // A 4xx from Gmail is a definite refusal. Anything else (network error, 5xx, unreadable reply) may have delivered the email.
      const definitive = e instanceof GmailApiError && e.status >= 400 && e.status < 500;
      const error = definitive
        ? msg(e).slice(0, 500)
        : `Not confirmed — Gmail may have delivered it. Check your Gmail Sent folder before retrying. (${msg(e)})`.slice(0, 500);
      result.errors.push(`email ${load.datLoadId}: ${msg(e)}`);
      entry.state = 'failed'; // stays as the guard until the server has recorded the failure
      const acked = await recordEmail(deps, state, result, {
        loadId: load.id, gmailMessageId: null, gmailThreadId: null, subject, body, sentAt: entry.sentAt, status: 'failed', error,
      });
      if (acked) state.sendLog = state.sendLog.filter((x) => x !== entry);
      continue;
    }

    // The email is out. From here on nothing may remove the guard or record a failure.
    entry.state = 'sent';
    result.emailed++;
    await persistQuietly(deps, state);
    await recordEmail(deps, state, result, {
      loadId: load.id, gmailMessageId: sent.messageId, gmailThreadId: sent.threadId, subject, body, sentAt: entry.sentAt, status: 'sent', error: null,
    });
  }
}

async function replyStage(deps: CycleDeps, state: LocalState, settings: Settings, now: Date, result: CycleResult): Promise<void> {
  let emails: EmailRecord[];
  try { emails = await deps.api.pollableEmails(new Date(now.getTime() - 7 * 86400000).toISOString()); } catch (e) { result.errors.push(`replies: ${msg(e)}`); return; }

  const byThread = new Map<string, EmailRecord[]>();
  for (const e of emails) if (e.gmailThreadId) byThread.set(e.gmailThreadId, [...(byThread.get(e.gmailThreadId) ?? []), e]);
  const ids = [...byThread.keys()].sort();
  if (ids.length === 0) return;

  const start = state.pollCursor % ids.length;
  const batch = Array.from({ length: Math.min(POLL_BATCH, ids.length) }, (_, i) => ids[(start + i) % ids.length]);
  state.pollCursor = (start + batch.length) % ids.length;

  for (const threadId of batch) {
    let messages;
    try { messages = await deps.gmail.getThread(threadId); } catch (e) {
      if (e instanceof GmailAuthError) { result.needsGmailSignIn = true; break; }
      result.errors.push(`thread ${threadId}: ${msg(e)}`);
      continue;
    }
    const ours = byThread.get(threadId)!;
    const ourIds = new Set(ours.map((x) => x.gmailMessageId));
    const email = ours[0];
    for (const m of messages) {
      if (m.isFromMe || ourIds.has(m.id) || state.repliesSeen.includes(m.id)) continue;
      const hints = extractHints(m.bodyText);
      const payload: Omit<ReplyRecord, 'id'> = {
        emailId: email.id, gmailMessageId: m.id, fromAddress: m.from.slice(0, 300) || 'unknown', receivedAt: m.receivedAt,
        bodyText: m.bodyText.slice(0, 20000), hintRate: hints.rate, hintPickup: hints.pickup,
      };
      try { await deps.api.postReply(payload); } catch (e) {
        if (isPermanent(e)) result.errors.push(`could not record reply: ${msg(e)}`);
        else { state.outbox.push({ op: 'postReply', payload }); await persistQuietly(deps, state); }
      }
      state.repliesSeen = trimTail([...state.repliesSeen, m.id], 2000);
      result.replies++;
      const who = m.from.replace(/<.*>/, '').trim() || m.from;
      await safeNotify(deps, { title: `Reply from ${who}`, message: m.bodyText.replace(/\s+/g, ' ').slice(0, 120), path: `#/load/${email.loadId}` }, settings);
    }
  }
}

/** One full pass. Never throws: problems are reported in the returned result. */
export async function runCycle(deps: CycleDeps): Promise<CycleResult> {
  const result = blankResult();
  const state = await deps.state.get();
  const now = deps.now();
  const finish = async (): Promise<CycleResult> => {
    state.lastScanAt = now.toISOString();
    state.lastResult = result;
    await persist(deps, state);
    return result;
  };

  let settings: Settings;
  try {
    settings = await deps.api.getSettings();
    state.settingsCache = settings;
    await deps.api.heartbeat().catch(() => undefined);
  } catch (e) {
    result.errors.push(`settings: ${msg(e)}`);
    if (!state.settingsCache) { result.skipped = 'no settings'; return finish(); }
    settings = state.settingsCache;
  }

  if (state.paused) { result.skipped = 'paused'; return finish(); }

  await reconcileStale(deps, state, now, result);
  await flushOutbox(deps, state, result);

  if (isActiveNow(now, settings.activeHours)) await scanStage(deps, state, settings, result);
  else result.skipped = 'outside active hours';

  await sendStage(deps, state, settings, now, result);
  await replyStage(deps, state, settings, now, result);

  for (const a of healthAlerts({ now, result, state })) {
    await safeNotify(deps, { title: a.title, message: a.message, path: '#/log' }, settings);
  }
  if (result.newMatches || result.emailed || result.replies || result.errors.length > 0) {
    const detail = `${result.scanned} read, ${result.newMatches} new, ${result.emailed} emailed, ${result.replies} replies${result.errors.length ? `; ${result.errors.join('; ')}` : ''}`;
    await deps.api.postEvent(result.errors.length > 0 ? 'error' : 'scan', detail.slice(0, 1900)).catch(() => undefined);
  }
  return finish();
}
