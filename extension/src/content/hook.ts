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

  /** The URL a fetch went to: the response's own URL, else what the page passed in. */
  const requestUrl = (res: Response, input: unknown): string => {
    if (res.url) return res.url;
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.href;
    if (input instanceof Request) return input.url;
    return '';
  };

  const origFetch = window.fetch;
  window.fetch = async function (this: unknown, ...args: Parameters<typeof fetch>) {
    const res = await origFetch.apply(this, args);
    try {
      // decide on the URL first: only GraphQL responses are ever cloned and read
      const url = requestUrl(res, args[0]);
      const type = res.headers.get('content-type') ?? '';
      if (url.includes('/graphql') && (type.includes('json') || type.includes('graphql'))) {
        res.clone().text().then((t) => post(url, t)).catch(() => {});
      }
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
