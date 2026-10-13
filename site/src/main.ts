import { createApiClient } from '../../shared/apiClient';
import { h } from './dom';
import { mountDetail, mountLog, mountMatches, mountSettings, mountStatusBar } from './pages';

const KEY = 'datmon.key';
const keyStore = {
  get: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  set: (k: string) => { try { localStorage.setItem(KEY, k); } catch { /* private mode */ } },
  clear: () => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } },
};

const app = document.getElementById('app')!;

const api = createApiClient({
  baseUrl: '',
  getKey: keyStore.get,
  fetchImpl: async (...args) => {
    const res = await fetch(...args);
    if (res.status === 401) { keyStore.clear(); queueMicrotask(showLogin); }
    return res;
  },
});

function showLogin(message = ''): void {
  routeTo = null; // no page to route while the login form is showing
  const input = h('input', { type: 'password', name: 'key', autocomplete: 'current-password', placeholder: 'Access key', required: true });
  const error = h('p', { class: 'error-text' }, message);
  const form = h('form', { class: 'login' },
    h('h1', {}, 'DAT Load Monitor'),
    h('p', { class: 'muted' }, 'Enter your access key to continue.'),
    input, h('button', { class: 'btn primary', type: 'submit' }, 'Sign in'), error);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    keyStore.set((input as HTMLInputElement).value.trim());
    // A 401 already re-rendered a fresh login form (via the fetch wrapper), so show the message on a new one.
    try { await api.getSettings(); await start(); } catch { keyStore.clear(); showLogin('That key was not accepted.'); }
  });
  app.replaceChildren(form);
}

async function start(): Promise<void> {
  if (!keyStore.get()) return showLogin();
  const status = h('div', { class: 'statusbar' });
  const page = h('main', {});
  const link = (href: string, text: string) => h('a', { href }, text);
  app.replaceChildren(
    h('header', {}, h('strong', {}, 'DAT Load Monitor'),
      h('nav', {}, link('#/matches', 'Loads'), link('#/settings', 'Settings'), link('#/log', 'Log'),
        h('button', { class: 'btn', type: 'button', onclick: () => { keyStore.clear(); showLogin(); } }, 'Sign out'))),
    status, page);
  void mountStatusBar(status, api);

  routeTo = () => {
    const hash = location.hash || '#/matches';
    const m = /^#\/load\/(\d+)$/.exec(hash);
    if (m) void mountDetail(page, api, Number(m[1]));
    else if (hash === '#/settings') void mountSettings(page, api);
    else if (hash === '#/log') void mountLog(page, api);
    else void mountMatches(page, api);
  };
  if (!hashListening) {
    // registered once: signing out and back in only swaps the page the listener renders into
    hashListening = true;
    window.addEventListener('hashchange', () => routeTo?.());
  }
  routeTo();
}

let routeTo: (() => void) | null = null;
let hashListening = false;

void start();
