import { createApiClient } from '../../../shared/apiClient';
import type { ScannedLoad } from '../../../shared/types';
import { loadConfig } from '../config';
import { chromeTokenProvider } from './chromeTokens';
import { runCycle } from './cycle';
import { createGmailClient } from './gmail';
import { chromeStateStore, setPausedFlag } from './localState';
import { createNotifier } from './notifier';
import { createScheduler } from './schedule';
import { buildStatus } from './status';
import { blankResult, type CycleResult, type DatRead } from './types';

const SCAN_ALARM = 'scan';
const state = chromeStateStore();
let running = false;

async function datTabs(): Promise<chrome.tabs.Tab[]> {
  const matches = chrome.runtime.getManifest().content_scripts?.[0]?.matches ?? [];
  return matches.length > 0 ? chrome.tabs.query({ url: matches }) : [];
}

/** Ask each open DAT tab's content script for what it has captured. null = no tab answered. */
export async function readFromDat(refreshSelector: string): Promise<DatRead | null> {
  const loads = new Map<string, ScannedLoad>();
  let payloadsSeen = 0;
  let reached = false;
  for (const tab of await datTabs()) {
    if (tab.id === undefined) continue;
    if (refreshSelector) {
      // separate from the read below: a failed refresh click must never stop us reading what the tab already has
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'REFRESH', selector: refreshSelector });
        await new Promise((r) => setTimeout(r, 4000)); // let DAT's own refresh finish
      } catch { /* no content script yet, or the page could not click: read anyway */ }
    }
    try {
      const r = (await chrome.tabs.sendMessage(tab.id, { type: 'READ_LOADS' })) as DatRead | undefined;
      if (!r) continue;
      reached = true;
      payloadsSeen += r.payloadsSeen;
      for (const l of r.loads) loads.set(l.datLoadId, l);
    } catch { /* content script not there yet: reload the DAT tab */ }
  }
  return reached ? { loads: [...loads.values()], payloadsSeen } : null;
}

/** One-shot alarm, re-armed at the start AND end of every run, so a worker killed mid-cycle still has a pending alarm. */
const scheduleNext = createScheduler({
  getMinutes: async () => (await state.get()).settingsCache?.scanIntervalMinutes,
  createAlarm: (when) => chrome.alarms.create(SCAN_ALARM, { when }),
  now: Date.now,
  rand: Math.random,
});

async function ensureAlarm(): Promise<void> {
  if (!(await chrome.alarms.get(SCAN_ALARM))) chrome.alarms.create(SCAN_ALARM, { delayInMinutes: 1 });
}

export async function runScan(): Promise<CycleResult> {
  await scheduleNext();
  if (running) return blankResult({ skipped: 'already running' });
  running = true;
  try {
    const cfg = await loadConfig();
    if (!cfg.apiBase || !cfg.accessKey) return blankResult({ skipped: 'not configured: open the extension options' });
    return await runCycle({
      api: createApiClient({ baseUrl: cfg.apiBase, getKey: () => cfg.accessKey }),
      gmail: createGmailClient(chromeTokenProvider),
      readLoads: () => readFromDat(cfg.refreshSelector),
      notify: createNotifier({
        siteBase: () => cfg.apiBase,
        desktop: (title, message) => { void chrome.notifications.create({ type: 'basic', iconUrl: 'icon128.png', title, message, priority: 2 }); },
      }),
      state,
      now: () => new Date(),
    });
  } catch (e) {
    return blankResult({ skipped: 'error', errors: [e instanceof Error ? e.message : String(e)] });
  } finally {
    running = false;
    await scheduleNext();
  }
}

async function popupStatus() {
  const [s, cfg] = await Promise.all([state.get(), loadConfig()]);
  let gmail: 'signed-in' | 'needs-sign-in' = 'needs-sign-in';
  try { await chromeTokenProvider.getToken(false); gmail = 'signed-in'; } catch { /* not signed in */ }
  return buildStatus(s, cfg, gmail, new Date());
}

async function calibrate() {
  const tab = (await datTabs()).find((t) => t.id !== undefined);
  if (!tab) return { error: 'Open your DAT search in a tab first.' };
  try {
    return (await chrome.tabs.sendMessage(tab.id!, { type: 'CALIBRATE' })) ?? { error: 'The page did not answer.' };
  } catch {
    return { error: 'The DAT page did not respond. Reload the DAT tab and try again.' };
  }
}

chrome.runtime.onInstalled.addListener(() => { void ensureAlarm(); });
chrome.runtime.onStartup.addListener(() => { void ensureAlarm(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === SCAN_ALARM) void runScan(); });
void ensureAlarm();

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      switch (msg?.type) {
        case 'STATUS': return sendResponse(await popupStatus());
        case 'SCAN_NOW': return sendResponse(await runScan());
        case 'SET_PAUSED': {
          // Write only the dedicated `paused` key: never read-modify-write the whole state, which a running cycle may be updating.
          const paused = Boolean(msg.paused);
          await setPausedFlag(paused);
          return sendResponse({ paused });
        }
        case 'SIGN_IN': {
          try { await chromeTokenProvider.getToken(true); return sendResponse({ ok: true }); }
          catch (e) { return sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
        }
        case 'CALIBRATE': return sendResponse(await calibrate());
        default: return sendResponse({ error: 'unknown message' });
      }
    } catch (e) {
      // always answer, so the popup shows the problem instead of waiting forever
      sendResponse({ error: e instanceof Error ? e.message : String(e) });
    }
  })();
  return true; // keep the channel open for the async response
});
