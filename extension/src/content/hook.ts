// Runs in the page's own JavaScript world (manifest "world": "MAIN") so it can observe DAT's own network
// responses. It only listens; it never changes a request or a response, and it never throws into the page.
(() => {
  const w = window as unknown as { __datMonitorHooked?: boolean };
  if (w.__datMonitorHooked) return;
  w.__datMonitorHooked = true;

  const MAX_CHARS = 3_000_000;
  const post = (url: string, text: string) => {
    if (!url.includes('/graphql') || text.length > MAX_CHARS) return; // cheap prefilter; the relay classifies precisely
    try { window.postMessage({ __datMonitor: true, url, text }, window.location.origin); } catch { /* never break the page */ }
  };

  const origFetch = window.fetch;
  window.fetch = async function (this: unknown, ...args: Parameters<typeof fetch>) {
    const res = await origFetch.apply(this, args);
    try {
      const type = res.headers.get('content-type') ?? '';
      if (type.includes('json') || type.includes('graphql')) res.clone().text().then((t) => post(res.url, t)).catch(() => {});
    } catch { /* ignore */ }
    return res;
  } as typeof fetch;

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
    try {
      this.addEventListener('load', () => {
        try { if (this.responseType === '' || this.responseType === 'text') post(this.responseURL, this.responseText); } catch { /* ignore */ }
      });
    } catch { /* ignore */ }
    return (origOpen as (...a: unknown[]) => void).apply(this, args);
  } as typeof XMLHttpRequest.prototype.open;
})();
