import type { PopupStatus } from '../background/status';
import type { CycleResult } from '../background/types';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ask the background worker. Throws if it does not answer or answers only with `{ error }`. */
async function send<T>(msg: object): Promise<T> {
  const r = (await chrome.runtime.sendMessage(msg)) as unknown;
  if (r === undefined || r === null) throw new Error('The extension did not answer. Try again.');
  if (typeof r === 'object' && !('ok' in r) && typeof (r as { error?: unknown }).error === 'string') {
    throw new Error((r as { error: string }).error);
  }
  return r as T;
}

let current: PopupStatus | null = null;

const summarize = (r: CycleResult) =>
  r.skipped ? `skipped (${r.skipped})` : `${r.scanned} read, ${r.newMatches} new, ${r.emailed} emailed${r.errors.length ? `, ${r.errors.length} error(s)` : ''}`;

function row(label: string, value: string): [HTMLElement, HTMLElement] {
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = value;
  return [dt, dd];
}

async function refresh(): Promise<void> {
  const s = await send<PopupStatus>({ type: 'STATUS' });
  current = s;
  const rows: [string, string][] = [
    ['State', !s.configured ? 'Not configured — open Options' : s.paused ? 'Paused' : 'Running'],
    ['Gmail', s.gmail === 'signed-in' ? 'Signed in' : 'Needs sign-in'],
    ['Mode', s.mode ?? '—'],
    ['Emails today', s.cap === null ? String(s.sentToday) : `${s.sentToday} / ${s.cap}`],
    ['Last scan', s.lastScanAt ? new Date(s.lastScanAt).toLocaleTimeString() : 'never'],
    ['Last result', s.lastResult ? summarize(s.lastResult) : '—'],
  ];
  if (s.outbox > 0) rows.push(['Unsynced records', String(s.outbox)]);
  $('status').replaceChildren(...rows.flatMap(([l, v]) => row(l, v)));
  $('pause').textContent = s.paused ? 'Resume' : 'Pause';
}

const show = (text: string) => { $('msg').textContent = text; };

/** Every button: a failure is shown in the popup instead of being lost. */
const handle = (fn: () => Promise<void>) => async () => {
  try { await fn(); } catch (e) { show(`Error: ${errText(e)}`); }
};

/** The latest status, asking again if the first refresh failed. */
async function status(): Promise<PopupStatus> {
  return current ?? send<PopupStatus>({ type: 'STATUS' });
}

$('scan').addEventListener('click', handle(async () => {
  show('Scanning…');
  const r = await send<CycleResult>({ type: 'SCAN_NOW' });
  show(r.errors.length > 0 ? r.errors.join('\n') : summarize(r));
  await refresh();
}));
$('pause').addEventListener('click', handle(async () => {
  const { paused } = await status();
  await send({ type: 'SET_PAUSED', paused: !paused });
  await refresh();
}));
$('signin').addEventListener('click', handle(async () => {
  const r = await send<{ ok: boolean; error?: string }>({ type: 'SIGN_IN' });
  show(r.ok ? 'Signed in to Gmail.' : `Sign-in failed: ${r.error}`);
  await refresh();
}));
$('calibrate').addEventListener('click', handle(async () => {
  show('Reading the DAT page…');
  show(JSON.stringify(await send({ type: 'CALIBRATE' }), null, 2));
}));
$('dashboard').addEventListener('click', handle(async () => {
  const { apiBase } = await status();
  if (apiBase) await chrome.tabs.create({ url: apiBase });
}));
$('options').addEventListener('click', handle(async () => { await chrome.runtime.openOptionsPage(); }));

void handle(refresh)();
