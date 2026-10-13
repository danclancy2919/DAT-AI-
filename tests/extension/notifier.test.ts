import { describe, it, expect, vi } from 'vitest';
import { createNotifier, ntfyPayload } from '../../extension/src/background/notifier';
import { makeSettings } from '../helpers';

const n = { title: 'Load match: Atlanta, GA to Dallas, TX', message: '$2,400 · $3.00/mi', path: '#/load/5' };

describe('ntfyPayload', () => {
  it('builds a JSON publish body with a click link to the load', () => {
    expect(ntfyPayload('topic-123456', n, 'https://dat.example.workers.dev')).toEqual({
      topic: 'topic-123456', title: n.title, message: n.message, priority: 4, tags: ['truck'],
      click: 'https://dat.example.workers.dev/#/load/5',
    });
  });
});

describe('createNotifier', () => {
  const settings = (desktop: boolean, ntfyTopic: string) => makeSettings({ alerts: { desktop, ntfyTopic } });

  it('sends a desktop notification and a ntfy push when both are on', async () => {
    const desktop = vi.fn();
    const fetchImpl = vi.fn(async () => new Response('ok'));
    await createNotifier({ siteBase: () => 'https://x.example', fetchImpl: fetchImpl as any, desktop })(n, settings(true, 'topic-123456'));
    expect(desktop).toHaveBeenCalledWith(n.title, n.message);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://ntfy.sh/');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string).topic).toBe('topic-123456');
  });
  it('does nothing for channels that are off', async () => {
    const desktop = vi.fn();
    const fetchImpl = vi.fn();
    await createNotifier({ siteBase: () => 'https://x.example', fetchImpl: fetchImpl as any, desktop })(n, settings(false, ''));
    expect(desktop).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('never throws when a channel fails, and still tries the other', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('offline'); });
    const desktop = vi.fn(() => { throw new Error('no permission'); });
    await expect(createNotifier({ siteBase: () => 'https://x.example', fetchImpl: fetchImpl as any, desktop })(n, settings(true, 'topic-123456'))).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalled();
  });
});
