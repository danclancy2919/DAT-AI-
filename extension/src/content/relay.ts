import { calibrationReport, parseDomRows } from './adapter';
import { LoadCollector, classifyPayload } from './collector';
import { DOM_SELECTORS } from './fieldMap';

const collector = new LoadCollector();

window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== window || ev.origin !== window.location.origin) return;
  const d = ev.data as { __datMonitor?: boolean; url?: unknown; text?: unknown } | null;
  if (!d || d.__datMonitor !== true || typeof d.url !== 'string' || typeof d.text !== 'string') return;
  const kind = classifyPayload(d.url, d.text);
  if (!kind) return;
  let payload: unknown;
  try { payload = JSON.parse(d.text); } catch { return; }
  if (kind === 'loads') collector.ingestLoads(payload, Date.now());
  else collector.ingestDetails(payload, Date.now());
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'READ_LOADS') {
    let loads = collector.read(Date.now());
    if (loads.length === 0) loads = parseDomRows(document, DOM_SELECTORS);
    sendResponse({ loads, payloadsSeen: collector.payloadsSeen });
  } else if (msg?.type === 'REFRESH') {
    try {
      const el = typeof msg.selector === 'string' && msg.selector ? document.querySelector<HTMLElement>(msg.selector) : null;
      el?.click();
      sendResponse({ clicked: el !== null });
    } catch (e) {
      // e.g. an invalid CSS selector in Options: answer anyway so the background is not left waiting
      sendResponse({ clicked: false, error: e instanceof Error ? e.message : String(e) });
    }
  } else if (msg?.type === 'CALIBRATE') {
    const domLoads = parseDomRows(document, DOM_SELECTORS);
    const network = collector.report(Date.now());
    sendResponse({ network, domFallback: calibrationReport(domLoads, 0) });
  }
  return false;
});
