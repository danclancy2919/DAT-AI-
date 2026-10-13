// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { defaultSettings } from '../../shared/settings';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('dashboard routing', () => {
  it('registers the hashchange listener once, even after signing out and back in', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    localStorage.setItem('datmon.key', 'k');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const body = url.startsWith('/api/settings') ? defaultSettings()
        : url.startsWith('/api/stats') ? { total: 0, byStatus: {}, sentToday: 0, lastSeenAt: null }
          : [];
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const add = vi.spyOn(window, 'addEventListener');
    const hashListeners = () => add.mock.calls.filter(([type]) => type === 'hashchange').length;

    await import('../../site/src/main');
    await vi.waitFor(() => expect(hashListeners()).toBe(1));

    for (let i = 0; i < 2; i++) {
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'Sign out')!.click();
      const form = document.querySelector('form')!;
      (form.querySelector('input') as HTMLInputElement).value = 'k';
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.waitFor(() => expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Sign out')).toBe(true));
    }
    expect(hashListeners()).toBe(1);
  });
});
