import { describe, it, expect } from 'vitest';
import { buildStatus } from '../../extension/src/background/status';
import { emptyState } from '../../extension/src/background/localState';
import { makeSettings } from '../helpers';

const now = new Date(2026, 9, 12, 14, 0);
const cfg = { apiBase: 'https://x.example', accessKey: 'k', refreshSelector: '' };

describe('buildStatus', () => {
  it('counts only today\'s send attempts and reports the cached settings', () => {
    const s = emptyState();
    s.settingsCache = makeSettings({ mode: 'auto', dailySendCap: 7 });
    s.sendLog = [
      { datLoadId: 'a', loadId: 1, brokerEmail: 'a@b.example', sentAt: new Date(2026, 9, 12, 9, 0).toISOString(), state: 'sent' },
      { datLoadId: 'b', loadId: 2, brokerEmail: 'a@b.example', sentAt: new Date(2026, 9, 11, 23, 59).toISOString(), state: 'sent' },
    ];
    s.outbox = [{ op: 'postEmail', payload: {} as any }];
    expect(buildStatus(s, cfg, 'signed-in', now)).toMatchObject({
      configured: true, mode: 'auto', cap: 7, sentToday: 1, outbox: 1, gmail: 'signed-in', paused: false,
    });
  });
  it('is not configured without an address or key, and tolerates no cached settings', () => {
    expect(buildStatus(emptyState(), { ...cfg, accessKey: '' }, 'needs-sign-in', now)).toMatchObject({
      configured: false, mode: null, cap: null, sentToday: 0, gmail: 'needs-sign-in',
    });
  });
});
