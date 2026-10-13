import { describe, it, expect } from 'vitest';
import { makeHarness } from '../harness';
import { makeLoad } from '../helpers';
import { createApiClient, ApiError } from '../../shared/apiClient';
import { defaultSettings } from '../../shared/settings';

describe('api client against the real router', () => {
  it('round-trips settings and surfaces validation errors as ApiError', async () => {
    const { api } = makeHarness();
    expect((await api.getSettings()).mode).toBe('review');
    const saved = await api.putSettings({ ...defaultSettings(), rpmMin: 2 });
    expect(saved.rpmMin).toBe(2);
    await expect(api.putSettings({ ...defaultSettings(), rpmMin: 9, rpmMax: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(api.putSettings({ ...defaultSettings(), rpmMin: 9, rpmMax: 1 })).rejects.toBeInstanceOf(ApiError);
  });

  it('runs the whole load lifecycle', async () => {
    const { api } = makeHarness();
    const { load, created } = await api.postLoad({ ...makeLoad(), status: 'queued' });
    expect(created).toBe(true);
    await api.approve(load.id);
    expect((await api.pendingApprovals()).map((l) => l.id)).toEqual([load.id]);
    const email = await api.postEmail({ loadId: load.id, gmailMessageId: 'm1', gmailThreadId: 't1', subject: 's', body: 'b', sentAt: '2026-10-12T14:00:00.000Z', status: 'sent', error: null });
    expect((await api.pollableEmails('2026-10-01T00:00:00.000Z')).length).toBe(1);
    await api.postReply({ emailId: email.id, gmailMessageId: 'r1', fromAddress: 'a@b.example', receivedAt: '2026-10-12T14:30:00.000Z', bodyText: 'hi', hintRate: null, hintPickup: null });
    expect((await api.getLoad(load.id)).load.status).toBe('replied');
    expect((await api.listLoads({ status: 'replied' })).length).toBe(1);
    await api.heartbeat();
    await api.postEvent('scan', 'ok');
    expect((await api.listEvents(5)).length).toBe(1);
    expect((await api.stats('2026-10-12T00:00:00.000Z')).total).toBe(1);
  });

  it('throws ApiError(401) for a wrong key', async () => {
    const h = makeHarness();
    const bad = createApiClient({ baseUrl: 'http://t', getKey: () => 'wrong', fetchImpl: h.fetchImpl });
    await expect(bad.getSettings()).rejects.toMatchObject({ status: 401 });
  });
});

describe('api client: requeue and contact', () => {
  it('requeues an approved load and sets contact on a no_email load', async () => {
    const { api } = makeHarness();
    const a = (await api.postLoad({ ...makeLoad({ datLoadId: 'A' }), status: 'approved' })).load;
    expect((await api.requeue(a.id)).status).toBe('queued');
    await expect(api.requeue(a.id)).rejects.toMatchObject({ status: 409 });
    const b = (await api.postLoad({ ...makeLoad({ datLoadId: 'B', brokerEmail: null }), status: 'no_email' })).load;
    const up = await api.setContact(b.id, { brokerEmail: 'ops@acme.example', brokerPhone: null, status: 'approved' });
    expect(up.status).toBe('approved');
    expect(up.brokerEmail).toBe('ops@acme.example');
    await expect(api.setContact(b.id, { brokerEmail: 'ops@acme.example' })).rejects.toMatchObject({ status: 409 });
  });
});
