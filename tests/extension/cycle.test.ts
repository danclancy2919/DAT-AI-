import { describe, it, expect, vi } from 'vitest';
import { runCycle, isCompleteLoad, type CycleDeps } from '../../extension/src/background/cycle';
import { emptyState, type LocalState, type LocalStateStore } from '../../extension/src/background/localState';
import { GmailApiError, GmailAuthError } from '../../extension/src/background/gmail';
import type { AppNotification, DatRead } from '../../extension/src/background/types';
import { makeHarness } from '../harness';
import { makeLoad } from '../helpers';
import { defaultSettings } from '../../shared/settings';
import type { ScannedLoad, Settings } from '../../shared/types';

function memoryState(initial?: Partial<LocalState>): LocalStateStore & { current: () => LocalState } {
  let s: LocalState = { ...emptyState(), ...initial };
  return { get: async () => structuredClone(s), set: async (n) => { s = structuredClone(n); }, current: () => s };
}

interface Opts { settings?: Partial<Settings>; loads?: ScannedLoad[]; state?: Partial<LocalState>; now?: Date }

async function setup(o: Opts = {}) {
  const h = makeHarness();
  await h.api.putSettings({ ...defaultSettings(), ...o.settings });
  const state = memoryState(o.state);
  const sent: Array<{ to: string; subject: string; body: string }> = [];
  const notes: AppNotification[] = [];
  const gmail = {
    sendMessage: vi.fn(async (a: { to: string; subject: string; body: string }) => { sent.push(a); return { messageId: `m${sent.length}`, threadId: `t${sent.length}` }; }),
    getThread: vi.fn(async (_id: string) => [] as any[]),
  };
  const ctx = {
    reading: { loads: o.loads ?? [makeLoad()], payloadsSeen: 1 } as DatRead | null,
    now: o.now ?? new Date(2026, 9, 12, 14, 0),
    api: h.api as CycleDeps['api'],
  };
  const deps: CycleDeps = {
    get api() { return ctx.api; },
    gmail,
    readLoads: async () => ctx.reading,
    notify: async (n) => { notes.push(n); },
    state,
    now: () => ctx.now,
  };
  return { h, state, sent, notes, gmail, ctx, deps };
}

const status = async (t: Awaited<ReturnType<typeof setup>>, id = 1) => (await t.h.api.getLoad(id)).load.status;

describe('isCompleteLoad', () => {
  it('needs an id and parseable origin and destination', () => {
    expect(isCompleteLoad(makeLoad())).toBe(true);
    expect(isCompleteLoad(makeLoad({ datLoadId: ' ' }))).toBe(false);
    expect(isCompleteLoad(makeLoad({ destination: 'Dallas' }))).toBe(false);
    expect(isCompleteLoad(makeLoad({ origin: '' }))).toBe(false);
    expect(isCompleteLoad(makeLoad({ destination: 'TX' }))).toBe(true);
  });
});

describe('scanning and alerts', () => {
  it('review mode: posts a match as queued, alerts once, sends nothing', async () => {
    const t = await setup();
    const r = await runCycle(t.deps);
    expect(r).toMatchObject({ scanned: 1, newMatches: 1, emailed: 0 });
    expect(t.notes.length).toBe(1);
    expect(t.notes[0].path).toBe('#/load/1');
    expect(t.notes[0].title).toContain('Atlanta, GA');
    expect(t.sent).toEqual([]);
    expect(await status(t)).toBe('queued');
    expect(t.state.current().seen).toEqual(['L1']);
    expect((await t.h.api.stats()).lastSeenAt).not.toBeNull();

    const again = await runCycle(t.deps);
    expect(again.newMatches).toBe(0);
    expect(t.notes.length).toBe(1);
  });

  it('does not post loads that fail the filters', async () => {
    const t = await setup({ settings: { destinations: ['FL'] } });
    const r = await runCycle(t.deps);
    expect(r).toMatchObject({ scanned: 1, newMatches: 0 });
    expect(await t.h.api.listLoads()).toEqual([]);
    expect(t.notes).toEqual([]);
  });

  it('re-evaluates unseen non-matching loads after the filters change', async () => {
    const t = await setup({ settings: { destinations: ['FL'] } });
    await runCycle(t.deps);
    await t.h.api.putSettings({ ...defaultSettings(), destinations: ['TX'] });
    expect((await runCycle(t.deps)).newMatches).toBe(1);
  });

  it('posts a duplicate load in the same batch only once', async () => {
    const t = await setup({ loads: [makeLoad(), makeLoad()] });
    expect((await runCycle(t.deps)).newMatches).toBe(1);
    expect(t.notes.length).toBe(1);
  });

  it('rejects loads with an incomplete location even when no filters are set', async () => {
    const t = await setup({ loads: [makeLoad({ destination: 'Dallas' })] });
    const r = await runCycle(t.deps);
    expect(r).toMatchObject({ scanned: 0, rejected: 1, newMatches: 0 });
    expect(await t.h.api.listLoads()).toEqual([]);
    expect(t.state.current().emptyStreak).toBe(1);
  });

  it('does not alert for a load the server already has (e.g. after local state was cleared)', async () => {
    const t = await setup();
    await t.h.api.postLoad({ ...makeLoad(), status: 'queued' });
    const r = await runCycle(t.deps);
    expect(r.newMatches).toBe(0);
    expect(t.notes).toEqual([]);
    expect(t.state.current().seen).toEqual(['L1']);
  });

  it('records no_email (and alerts) when the broker email is missing or unsafe, and never sends', async () => {
    for (const brokerEmail of [null, 'a@b.com\r\nBcc: x@y.com']) {
      const t = await setup({ settings: { mode: 'auto' }, loads: [makeLoad({ brokerEmail })] });
      await runCycle(t.deps);
      expect(await status(t)).toBe('no_email');
      expect(t.notes.length).toBe(1);
      expect(t.sent).toEqual([]);
    }
  });

  it('skips scanning outside active hours', async () => {
    const t = await setup({ settings: { activeHours: { start: '08:00', end: '18:00' } }, now: new Date(2026, 9, 12, 23, 0) });
    const r = await runCycle(t.deps);
    expect(r.skipped).toBe('outside active hours');
    expect(await t.h.api.listLoads()).toEqual([]);
  });

  it('does nothing while paused, and reports when DAT is not open', async () => {
    const t = await setup({ state: { paused: true } });
    const spy = vi.fn(async () => null);
    t.deps.readLoads = spy;
    expect((await runCycle(t.deps)).skipped).toBe('paused');
    expect(spy).not.toHaveBeenCalled();

    const u = await setup();
    u.ctx.reading = null;
    expect((await runCycle(u.deps)).skipped).toBe('no DAT tab');
  });

  it('uses cached settings when the API is down, and stops if there are none', async () => {
    const t = await setup();
    await runCycle(t.deps);
    t.ctx.api = { ...t.h.api, getSettings: async () => { throw new Error('down'); } };
    t.ctx.reading = { loads: [makeLoad({ datLoadId: 'L2' })], payloadsSeen: 1 };
    const r = await runCycle(t.deps);
    expect(r.newMatches).toBe(1);
    expect(r.errors.join()).toContain('settings:');

    const fresh = await setup();
    fresh.ctx.api = { ...fresh.h.api, getSettings: async () => { throw new Error('down'); } };
    expect((await runCycle(fresh.deps)).skipped).toBe('no settings');
  });
});

describe('sending', () => {
  it('auto mode: emails the broker right away and records it', async () => {
    const t = await setup({ settings: { mode: 'auto', profile: { name: 'Dan', company: 'DC Freight', mc: '9', phone: '5' } } });
    const r = await runCycle(t.deps);
    expect(r.emailed).toBe(1);
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0].to).toBe('ops@acme.example');
    expect(t.sent[0].subject).toBe('Load L1: Atlanta, GA to Dallas, TX');
    expect(t.sent[0].body).toContain('Dan');
    const d = await t.h.api.getLoad(1);
    expect(d.load.status).toBe('sent');
    expect(d.emails[0]).toMatchObject({ gmailThreadId: 't1', status: 'sent' });
    expect(t.state.current().sendLog[0]).toMatchObject({ datLoadId: 'L1', loadId: 1, state: 'sent' });
  });

  it('review mode: sends only after the user approves', async () => {
    const t = await setup();
    await runCycle(t.deps);
    await t.h.api.approve(1);
    const r = await runCycle(t.deps);
    expect(r.emailed).toBe(1);
    expect(t.sent).toHaveLength(1);
    expect(await status(t)).toBe('sent');
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(1); // never twice
  });

  it('a Gmail failure marks the load failed, frees the log, and Retry sends it', async () => {
    const t = await setup({ settings: { mode: 'auto' } });
    t.gmail.sendMessage.mockRejectedValueOnce(new GmailApiError(403, 'quota'));
    const r = await runCycle(t.deps);
    expect(r.emailed).toBe(0);
    expect(r.errors.length).toBe(1);
    expect(await status(t)).toBe('failed');
    expect((await t.h.api.getLoad(1)).emails[0].error).toContain('403');
    expect(t.state.current().sendLog).toEqual([]);

    await t.h.api.approve(1); // the dashboard's Retry button
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(1);
    expect(await status(t)).toBe('sent');
  });

  it('a Gmail sign-in problem leaves the load approved, flags it, and sends once signed in', async () => {
    const t = await setup({ settings: { mode: 'auto' } });
    t.gmail.sendMessage.mockRejectedValueOnce(new GmailAuthError('expired'));
    const r = await runCycle(t.deps);
    expect(r.needsGmailSignIn).toBe(true);
    expect(await status(t)).toBe('approved');
    expect(t.state.current().sendLog).toEqual([]);
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(1);
    expect(await status(t)).toBe('sent');
  });

  it('holds approved loads during overnight quiet hours and sends them in the morning', async () => {
    const t = await setup({ settings: { mode: 'auto', quietHours: { start: '22:00', end: '06:00' } }, now: new Date(2026, 9, 12, 23, 0) });
    await runCycle(t.deps);
    expect(t.sent).toEqual([]);
    expect(await status(t)).toBe('approved');
    t.ctx.now = new Date(2026, 9, 13, 7, 0);
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(1);
  });

  it('enforces the daily cap and resets it the next local day', async () => {
    const loads = [makeLoad(), makeLoad({ datLoadId: 'L2', brokerEmail: 'other@broker.example' })];
    const t = await setup({ settings: { mode: 'auto', dailySendCap: 1, brokerCooldownMinutes: 0 }, loads });
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(1);
    expect(await status(t, 2)).toBe('approved');
    t.ctx.now = new Date(2026, 9, 13, 14, 0);
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(2);
  });

  it('waits out the per-broker cooldown', async () => {
    const loads = [makeLoad(), makeLoad({ datLoadId: 'L2' })]; // same broker
    const t = await setup({ settings: { mode: 'auto', brokerCooldownMinutes: 60 }, loads });
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(1);
    t.ctx.now = new Date(2026, 9, 12, 15, 1);
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(2);
  });

  it('if the API is down right after a send, queues the record and never emails twice', async () => {
    const t = await setup({ settings: { mode: 'auto' } });
    t.ctx.api = { ...t.h.api, postEmail: async () => { throw new Error('network down'); } };
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(1);
    expect(t.state.current().outbox).toHaveLength(1);
    expect(await status(t)).toBe('approved'); // the server has not heard yet

    await runCycle(t.deps); // still down: must not send again
    expect(t.sent).toHaveLength(1);

    t.ctx.api = t.h.api; // back online
    await runCycle(t.deps);
    expect(t.sent).toHaveLength(1);
    expect(t.state.current().outbox).toEqual([]);
    expect(await status(t)).toBe('sent');
  });

  it('after a crash mid-send, marks the load failed instead of silently resending', async () => {
    const t = await setup({
      loads: [],
      state: {
        seen: ['L1'],
        sendLog: [{ datLoadId: 'L1', loadId: 1, brokerEmail: 'ops@acme.example', sentAt: new Date(2026, 9, 12, 13, 50).toISOString(), state: 'attempting' }],
      },
    });
    await t.h.api.postLoad({ ...makeLoad(), status: 'approved' });
    await runCycle(t.deps);
    expect(t.sent).toEqual([]);
    expect(await status(t)).toBe('failed');
    expect((await t.h.api.getLoad(1)).emails[0].error).toContain('Sent folder');
    expect(t.state.current().sendLog).toEqual([]);
  });

  it('does not touch a send attempt that is still fresh, and does not resend it', async () => {
    const t = await setup({
      loads: [],
      state: {
        seen: ['L1'],
        sendLog: [{ datLoadId: 'L1', loadId: 1, brokerEmail: 'ops@acme.example', sentAt: new Date(2026, 9, 12, 13, 59, 30).toISOString(), state: 'attempting' }],
      },
    });
    await t.h.api.postLoad({ ...makeLoad(), status: 'approved' });
    await runCycle(t.deps);
    expect(t.sent).toEqual([]);
    expect(await status(t)).toBe('approved');
    expect(t.state.current().sendLog).toHaveLength(1);
  });
});

describe('replies', () => {
  const thread = [
    { id: 'm1', from: 'me@gmail.com', receivedAt: '2026-10-12T18:00:00.000Z', bodyText: 'our email', isFromMe: true },
    { id: 'r1', from: 'Ops <ops@acme.example>', receivedAt: '2026-10-12T19:00:00.000Z', bodyText: 'Rate is $2,400. Pickup 10/14', isFromMe: false },
  ];

  it('reports a broker reply once, marks the load replied and alerts', async () => {
    const t = await setup({ settings: { mode: 'auto' } });
    t.gmail.getThread.mockResolvedValue(thread);
    const r = await runCycle(t.deps);
    expect(r.replies).toBe(1);
    const d = await t.h.api.getLoad(1);
    expect(d.load.status).toBe('replied');
    expect(d.replies).toHaveLength(1);
    expect(d.replies[0]).toMatchObject({ hintRate: 2400, hintPickup: '10/14', gmailMessageId: 'r1' });
    expect(t.notes.some((n) => n.title.startsWith('Reply from'))).toBe(true);

    const again = await runCycle(t.deps);
    expect(again.replies).toBe(0);
    expect((await t.h.api.getLoad(1)).replies).toHaveLength(1);
  });

  it('flags a Gmail sign-in problem while polling without failing the cycle', async () => {
    const t = await setup({ settings: { mode: 'auto' } });
    t.gmail.getThread.mockRejectedValue(new GmailAuthError('expired'));
    const r = await runCycle(t.deps);
    expect(r.needsGmailSignIn).toBe(true);
    expect(r.emailed).toBe(1);
  });
});
