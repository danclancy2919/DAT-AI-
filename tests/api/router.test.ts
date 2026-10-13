import { describe, it, expect, beforeEach } from 'vitest';
import { makeHarness } from '../harness';
import { makeLoad } from '../helpers';
import { defaultSettings } from '../../shared/settings';

let h: ReturnType<typeof makeHarness>;
beforeEach(() => { h = makeHarness(); });

async function call(method: string, path: string, body?: unknown, key = 'k') {
  const res = await h.fetchImpl(`http://t${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const newLoad = (over: Record<string, unknown> = {}) => ({ ...makeLoad(), status: 'queued', ...over });

describe('auth', () => {
  it('rejects missing and wrong keys with 401', async () => {
    const none = await h.fetchImpl('http://t/api/settings');
    expect(none.status).toBe(401);
    expect((await call('GET', '/api/settings', undefined, 'nope')).status).toBe(401);
    expect((await call('GET', '/api/settings')).status).toBe(200);
  });
  it('returns 500 when the server has no ACCESS_KEY configured', async () => {
    h.deps.accessKey = '';
    expect((await call('GET', '/api/settings')).status).toBe(500);
  });
  it('404s non-api paths and unknown api routes', async () => {
    expect((await h.fetchImpl('http://t/nope')).status).toBe(404);
    expect((await call('GET', '/api/nope')).status).toBe(404);
  });
});

describe('settings', () => {
  it('returns defaults before anything is saved', async () => {
    const r = await call('GET', '/api/settings');
    expect(r.body.mode).toBe('review');
  });
  it('validates and stores, stamping updatedAt', async () => {
    const r = await call('PUT', '/api/settings', { ...defaultSettings(), rpmMin: 2.5, destinations: ['tx'] });
    expect(r.status).toBe(200);
    expect(r.body.destinations).toEqual(['TX']);
    expect(r.body.updatedAt).toBe('2026-10-12T15:00:00.000Z');
    expect((await call('GET', '/api/settings')).body.rpmMin).toBe(2.5);
  });
  it('rejects invalid settings with every error listed', async () => {
    const r = await call('PUT', '/api/settings', { rpmMin: 5, rpmMax: 1, destinations: ['Texas'] });
    expect(r.status).toBe(400);
    expect(r.body.errors.length).toBe(2);
  });
  it('400s on malformed JSON and 413s on huge bodies', async () => {
    const bad = await h.fetchImpl('http://t/api/settings', { method: 'PUT', headers: { authorization: 'Bearer k' }, body: '{nope' });
    expect(bad.status).toBe(400);
    const big = await h.fetchImpl('http://t/api/settings', { method: 'PUT', headers: { authorization: 'Bearer k' }, body: 'x'.repeat(1_000_001) });
    expect(big.status).toBe(413);
  });
});

describe('loads', () => {
  it('creates a load (201) with server-computed rpm, then returns it unchanged on duplicate (200)', async () => {
    const a = await call('POST', '/api/loads', newLoad());
    expect(a.status).toBe(201);
    expect(a.body.created).toBe(true);
    expect(a.body.load.rpm).toBe(3);
    expect(a.body.load.status).toBe('queued');
    expect(a.body.load.brokerMc).toBe('123456');
    expect(a.body.load.creditScore).toBe(90);
    const b = await call('POST', '/api/loads', newLoad({ status: 'approved' }));
    expect(b.status).toBe(200);
    expect(b.body.created).toBe(false);
    expect(b.body.load.status).toBe('queued');
    expect(b.body.load.id).toBe(a.body.load.id);
  });
  it('stores rpm null when miles is 0 and trims oversized raw payloads', async () => {
    const r = await call('POST', '/api/loads', newLoad({ miles: 0, raw: 'x'.repeat(30000) }));
    expect(r.body.load.rpm).toBeNull();
    expect(r.body.load.raw).toBeNull();
  });
  it('accepts loads missing the optional broker-quality fields', async () => {
    const { brokerMc, creditScore, daysToPay, ...rest } = newLoad() as any;
    const r = await call('POST', '/api/loads', rest);
    expect(r.status).toBe(201);
    expect(r.body.load.brokerMc).toBeNull();
    expect(r.body.load.creditScore).toBeNull();
  });
  it('validates the body', async () => {
    expect((await call('POST', '/api/loads', { ...newLoad(), datLoadId: '' })).status).toBe(400);
    expect((await call('POST', '/api/loads', newLoad({ status: 'sent' }))).status).toBe(400);
    expect((await call('POST', '/api/loads', newLoad({ rate: 'lots' }))).status).toBe(400);
    expect((await call('POST', '/api/loads', newLoad({ size: 'huge' }))).status).toBe(400);
    expect((await call('POST', '/api/loads', 'str')).status).toBe(400);
  });
  it('rejects whitespace-only required strings', async () => {
    expect((await call('POST', '/api/loads', newLoad({ datLoadId: '   ' }))).status).toBe(400);
    expect((await call('POST', '/api/loads', newLoad({ origin: ' ' }))).status).toBe(400);
  });
  it('trims datLoadId so padded ids dedupe', async () => {
    const a = await call('POST', '/api/loads', newLoad({ datLoadId: ' L9 ' }));
    expect(a.status).toBe(201);
    expect(a.body.load.datLoadId).toBe('L9');
    const b = await call('POST', '/api/loads', newLoad({ datLoadId: 'L9' }));
    expect(b.body.created).toBe(false);
    expect(b.body.load.id).toBe(a.body.load.id);
  });
  it('sanitises an unsafe brokerEmail to null without rejecting the load', async () => {
    const r = await call('POST', '/api/loads', newLoad({ brokerEmail: 'a@b.com\r\nBcc: x@y.com' }));
    expect(r.status).toBe(201);
    expect(r.body.load.brokerEmail).toBeNull();
  });
  it('keeps a valid brokerEmail (trimmed)', async () => {
    const r = await call('POST', '/api/loads', newLoad({ brokerEmail: '  ops@acme.example ' }));
    expect(r.status).toBe(201);
    expect(r.body.load.brokerEmail).toBe('ops@acme.example');
  });
  it('lists with status filter and rejects unknown statuses', async () => {
    await call('POST', '/api/loads', newLoad({ datLoadId: 'A' }));
    await call('POST', '/api/loads', newLoad({ datLoadId: 'B', status: 'no_email' }));
    expect((await call('GET', '/api/loads')).body.map((l: any) => l.datLoadId)).toEqual(['B', 'A']);
    expect((await call('GET', '/api/loads?status=no_email')).body.length).toBe(1);
    expect((await call('GET', '/api/loads?status=bogus')).status).toBe(400);
  });
  it('gets one load with emails and replies; 404 when missing', async () => {
    const { body } = await call('POST', '/api/loads', newLoad());
    const d = await call('GET', `/api/loads/${body.load.id}`);
    expect(d.body.load.datLoadId).toBe('L1');
    expect(d.body.emails).toEqual([]);
    expect((await call('GET', '/api/loads/999')).status).toBe(404);
  });
});

describe('approval flow', () => {
  it('queued → approved → listed in pending-approvals; skip works', async () => {
    const a = (await call('POST', '/api/loads', newLoad({ datLoadId: 'A' }))).body.load;
    const b = (await call('POST', '/api/loads', newLoad({ datLoadId: 'B' }))).body.load;
    expect((await call('POST', `/api/loads/${a.id}/approve`)).body.status).toBe('approved');
    expect((await call('POST', `/api/loads/${b.id}/skip`)).body.status).toBe('skipped');
    const pending = await call('GET', '/api/pending-approvals');
    expect(pending.body.map((l: any) => l.datLoadId)).toEqual(['A']);
  });
  it('pending-approvals is oldest first', async () => {
    await call('POST', '/api/loads', newLoad({ datLoadId: 'A', status: 'approved' }));
    await call('POST', '/api/loads', newLoad({ datLoadId: 'B', status: 'approved' }));
    expect((await call('GET', '/api/pending-approvals')).body.map((l: any) => l.datLoadId)).toEqual(['A', 'B']);
  });
  it('409s when the status does not allow it, 404s unknown ids', async () => {
    const a = (await call('POST', '/api/loads', newLoad({ status: 'no_email' }))).body.load;
    expect((await call('POST', `/api/loads/${a.id}/approve`)).status).toBe(409);
    expect((await call('POST', '/api/loads/999/approve')).status).toBe(404);
  });
});

describe('emails and replies', () => {
  const emailBody = (loadId: number, over: Record<string, unknown> = {}) => ({
    loadId, gmailMessageId: 'm1', gmailThreadId: 't1', subject: 'Hi', body: 'Body',
    sentAt: '2026-10-12T14:00:00.000Z', status: 'sent', error: null, ...over,
  });

  it('a sent email moves the load to sent; a failed one to failed', async () => {
    const a = (await call('POST', '/api/loads', newLoad({ datLoadId: 'A', status: 'approved' }))).body.load;
    const b = (await call('POST', '/api/loads', newLoad({ datLoadId: 'B', status: 'approved' }))).body.load;
    expect((await call('POST', '/api/emails', emailBody(a.id))).status).toBe(201);
    expect((await call('POST', '/api/emails', emailBody(b.id, { status: 'failed', error: 'boom', gmailMessageId: null, gmailThreadId: null }))).status).toBe(201);
    expect((await call('GET', `/api/loads/${a.id}`)).body.load.status).toBe('sent');
    expect((await call('GET', `/api/loads/${b.id}`)).body.load.status).toBe('failed');
  });
  it('404s an email for an unknown load and validates the body', async () => {
    expect((await call('POST', '/api/emails', emailBody(999))).status).toBe(404);
    expect((await call('POST', '/api/emails', emailBody(1, { status: 'maybe' }))).status).toBe(400);
  });
  it('lists pollable emails (with thread id, recent)', async () => {
    const a = (await call('POST', '/api/loads', newLoad({ status: 'approved' }))).body.load;
    await call('POST', '/api/emails', emailBody(a.id));
    const r = await call('GET', '/api/emails/pollable?since=2026-10-01T00:00:00.000Z');
    expect(r.body.length).toBe(1);
    expect((await call('GET', '/api/emails/pollable?since=2026-11-01T00:00:00.000Z')).body.length).toBe(0);
  });
  it('stores a reply once, marks the load replied, and dedupes by gmailMessageId', async () => {
    const a = (await call('POST', '/api/loads', newLoad({ status: 'approved' }))).body.load;
    const email = (await call('POST', '/api/emails', emailBody(a.id))).body;
    const reply = { emailId: email.id, gmailMessageId: 'r1', fromAddress: 'ops@acme.example', receivedAt: '2026-10-12T14:30:00.000Z', bodyText: 'Rate $2,400', hintRate: 2400, hintPickup: null };
    const first = await call('POST', '/api/replies', reply);
    expect(first.status).toBe(201);
    const second = await call('POST', '/api/replies', reply);
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(false);
    const d = (await call('GET', `/api/loads/${a.id}`)).body;
    expect(d.load.status).toBe('replied');
    expect(d.replies.length).toBe(1);
    expect((await call('POST', '/api/replies', { ...reply, emailId: 999 })).status).toBe(404);
  });
  it('rejects a reply with a whitespace-only fromAddress', async () => {
    const a = (await call('POST', '/api/loads', newLoad({ status: 'approved' }))).body.load;
    const email = (await call('POST', '/api/emails', emailBody(a.id))).body;
    const reply = { emailId: email.id, gmailMessageId: 'r1', fromAddress: '   ', receivedAt: '2026-10-12T14:30:00.000Z', bodyText: 'x', hintRate: null, hintPickup: null };
    expect((await call('POST', '/api/replies', reply)).status).toBe(400);
  });
});

describe('heartbeat, events, stats', () => {
  it('records last seen and counts by status', async () => {
    await call('POST', '/api/loads', newLoad({ datLoadId: 'A' }));
    await call('POST', '/api/loads', newLoad({ datLoadId: 'B', status: 'no_email' }));
    expect((await call('POST', '/api/heartbeat')).body).toEqual({ ok: true });
    const s = (await call('GET', '/api/stats?since=2026-10-12T00:00:00.000Z')).body;
    expect(s.total).toBe(2);
    expect(s.byStatus).toEqual({ queued: 1, no_email: 1 });
    expect(s.lastSeenAt).toBe('2026-10-12T15:00:00.000Z');
    expect(s.sentToday).toBe(0);
  });
  it('stores and lists events newest first', async () => {
    await call('POST', '/api/events', { type: 'scan', detail: 'one' });
    await call('POST', '/api/events', { type: 'error', detail: 'two' });
    const r = await call('GET', '/api/events?limit=10');
    expect(r.body.map((e: any) => e.detail)).toEqual(['two', 'one']);
    expect((await call('POST', '/api/events', { type: '', detail: 'x' })).status).toBe(400);
  });
});

describe('requeue', () => {
  it('moves an approved load back to queued', async () => {
    const a = (await call('POST', '/api/loads', newLoad({ status: 'approved' }))).body.load;
    const r = await call('POST', `/api/loads/${a.id}/requeue`);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('queued');
    expect((await call('GET', '/api/pending-approvals')).body).toEqual([]);
  });
  it('409s from any status other than approved, 404s unknown ids', async () => {
    const a = (await call('POST', '/api/loads', newLoad({ status: 'queued' }))).body.load;
    const r = await call('POST', `/api/loads/${a.id}/requeue`);
    expect(r.status).toBe(409);
    expect(r.body.errors[0]).toBe('cannot requeue a load that is queued');
    expect((await call('POST', '/api/loads/999/requeue')).status).toBe(404);
  });
});

describe('contact', () => {
  const noEmailLoad = async (over: Record<string, unknown> = {}) =>
    (await call('POST', '/api/loads', newLoad({ status: 'no_email', brokerEmail: null, ...over }))).body.load;

  it('sets the broker email (trimmed) and moves no_email to queued by default', async () => {
    const a = await noEmailLoad();
    const r = await call('POST', `/api/loads/${a.id}/contact`, { brokerEmail: '  ops@acme.example ', brokerPhone: '555-0199' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('queued');
    expect(r.body.brokerEmail).toBe('ops@acme.example');
    expect(r.body.brokerPhone).toBe('555-0199');
  });
  it('can move straight to approved', async () => {
    const a = await noEmailLoad();
    const r = await call('POST', `/api/loads/${a.id}/contact`, { brokerEmail: 'ops@acme.example', status: 'approved' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('approved');
  });
  it('keeps the existing phone when none is given', async () => {
    const a = await noEmailLoad({ brokerPhone: '555-0100' });
    const r = await call('POST', `/api/loads/${a.id}/contact`, { brokerEmail: 'ops@acme.example', brokerPhone: null });
    expect(r.body.brokerPhone).toBe('555-0100');
    const b = await noEmailLoad({ datLoadId: 'L2', brokerPhone: '555-0101' });
    const r2 = await call('POST', `/api/loads/${b.id}/contact`, { brokerEmail: 'ops@acme.example' });
    expect(r2.body.brokerPhone).toBe('555-0101');
  });
  it('400s an unsafe or missing email and leaves the load alone', async () => {
    const a = await noEmailLoad();
    expect((await call('POST', `/api/loads/${a.id}/contact`, { brokerEmail: 'a@b.com\r\nBcc: x@y.com' })).status).toBe(400);
    expect((await call('POST', `/api/loads/${a.id}/contact`, { brokerEmail: 'not an email' })).status).toBe(400);
    expect((await call('POST', `/api/loads/${a.id}/contact`, {})).status).toBe(400);
    expect((await call('POST', `/api/loads/${a.id}/contact`, 'str')).status).toBe(400);
    const d = (await call('GET', `/api/loads/${a.id}`)).body.load;
    expect(d.status).toBe('no_email');
    expect(d.brokerEmail).toBeNull();
  });
  it('400s a status other than queued or approved', async () => {
    const a = await noEmailLoad();
    expect((await call('POST', `/api/loads/${a.id}/contact`, { brokerEmail: 'ops@acme.example', status: 'sent' })).status).toBe(400);
    expect((await call('POST', `/api/loads/${a.id}/contact`, { brokerEmail: 'ops@acme.example', status: 'no_email' })).status).toBe(400);
  });
  it('404s unknown ids and 409s when the load is not no_email', async () => {
    expect((await call('POST', '/api/loads/999/contact', { brokerEmail: 'ops@acme.example' })).status).toBe(404);
    const q = (await call('POST', '/api/loads', newLoad({ datLoadId: 'Q', status: 'queued', brokerEmail: 'old@acme.example' }))).body.load;
    const r = await call('POST', `/api/loads/${q.id}/contact`, { brokerEmail: 'new@acme.example' });
    expect(r.status).toBe(409);
    expect((await call('GET', `/api/loads/${q.id}`)).body.load.brokerEmail).toBe('old@acme.example');
    const a = await noEmailLoad();
    expect((await call('POST', `/api/loads/${a.id}/contact`, { brokerEmail: 'ops@acme.example' })).status).toBe(200);
    expect((await call('POST', `/api/loads/${a.id}/contact`, { brokerEmail: 'ops@acme.example' })).status).toBe(409);
  });
});
