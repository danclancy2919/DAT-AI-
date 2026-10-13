// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mountDetail } from '../../site/src/pages';
import { ApiError, type ApiClient } from '../../shared/apiClient';
import { makeLoad } from '../helpers';
import type { LoadDetail, StoredLoad } from '../../shared/types';

const detail = (over: Partial<StoredLoad> = {}): LoadDetail => ({
  load: { ...makeLoad(), id: 7, rpm: 3, status: 'queued', foundAt: '2026-10-12T15:00:00.000Z', ...over },
  emails: [],
  replies: [],
});

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const sendButton = (root: HTMLElement) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === 'Send email')!;

const unhandled: unknown[] = [];
const onUnhandled = (e: unknown) => { unhandled.push(e); };
process.on('unhandledRejection', onUnhandled);
afterEach(() => { unhandled.length = 0; });

describe('mountDetail actions', () => {
  it('shows the error without discarding the load, and does not redraw, when approve fails', async () => {
    const getLoad = vi.fn(async () => detail());
    const approve = vi.fn(async () => { throw new ApiError(409, ['cannot approve a load that is sent']); });
    const api = { getLoad, approve, skip: vi.fn() } as unknown as ApiClient;
    const root = document.createElement('div');
    await mountDetail(root, api, 7);
    expect(getLoad).toHaveBeenCalledTimes(1);

    sendButton(root).click();
    await flush();
    await new Promise((r) => setTimeout(r, 0));

    expect(root.textContent).toContain('cannot approve a load that is sent');
    expect(root.querySelector('h2')!.textContent).toContain('Atlanta, GA');
    expect(sendButton(root)).toBeTruthy();
    expect(getLoad).toHaveBeenCalledTimes(1);
    expect(unhandled).toEqual([]);

    // a second failure replaces the previous error box instead of stacking
    sendButton(root).click();
    await flush();
    expect(root.querySelectorAll('ul.errors')).toHaveLength(1);
  });

  it('redraws the detail after a successful approve', async () => {
    const getLoad = vi.fn(async () => detail());
    const approve = vi.fn(async () => ({}));
    const api = { getLoad, approve, skip: vi.fn() } as unknown as ApiClient;
    const root = document.createElement('div');
    await mountDetail(root, api, 7);

    sendButton(root).click();
    await flush();

    expect(approve).toHaveBeenCalledWith(7);
    expect(getLoad).toHaveBeenCalledTimes(2);
    expect(root.querySelector('ul.errors')).toBeNull();
  });
});
