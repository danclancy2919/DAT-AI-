import type { Settings } from '../../../shared/types';
import type { AppNotification } from './types';

export interface NotifierOptions {
  siteBase: () => string;
  fetchImpl?: typeof fetch;
  desktop: (title: string, message: string) => void;
}

export function ntfyPayload(topic: string, n: AppNotification, siteBase: string) {
  return { topic, title: n.title, message: n.message, priority: 4, tags: ['truck'], click: `${siteBase}/${n.path}` };
}

/** Sends a Chrome desktop notification and/or a ntfy phone push. Never throws; one channel failing does not stop the other. */
export function createNotifier(o: NotifierOptions) {
  const doFetch: typeof fetch = o.fetchImpl ?? ((...a) => fetch(...a));
  return async (n: AppNotification, settings: Settings): Promise<void> => {
    if (settings.alerts.desktop) {
      try { o.desktop(n.title, n.message); } catch { /* notifications may be blocked */ }
    }
    const topic = settings.alerts.ntfyTopic;
    if (topic) {
      try {
        await doFetch('https://ntfy.sh/', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(ntfyPayload(topic, n, o.siteBase())),
        });
      } catch { /* offline: the Chrome notification and the dashboard still have it */ }
    }
  };
}
