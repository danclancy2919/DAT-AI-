import type { PopupStatus } from '../background/status';
import type { CycleResult } from '../background/types';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const send = <T>(msg: object) => chrome.runtime.sendMessage(msg) as Promise<T>;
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

$('scan').addEventListener('click', async () => {
  show('Scanning…');
  const r = await send<CycleResult>({ type: 'SCAN_NOW' });
  show(r.errors.length > 0 ? r.errors.join('\n') : summarize(r));
  await refresh();
});
$('pause').addEventListener('click', async () => {
  await send({ type: 'SET_PAUSED', paused: !current?.paused });
  await refresh();
});
$('signin').addEventListener('click', async () => {
  const r = await send<{ ok: boolean; error?: string }>({ type: 'SIGN_IN' });
  show(r.ok ? 'Signed in to Gmail.' : `Sign-in failed: ${r.error}`);
  await refresh();
});
$('calibrate').addEventListener('click', async () => {
  show('Reading the DAT page…');
  show(JSON.stringify(await send({ type: 'CALIBRATE' }), null, 2));
});
$('dashboard').addEventListener('click', () => { if (current?.apiBase) void chrome.tabs.create({ url: current.apiBase }); });
$('options').addEventListener('click', () => { void chrome.runtime.openOptionsPage(); });

void refresh();
