import type { Store } from './store';
import { LOAD_STATUSES, type LoadStatus } from '../../shared/types';
import { defaultSettings, validateSettings } from '../../shared/settings';
import { computeRpm } from '../../shared/rpm';
import { parseContact, parseEmail, parseEvent, parseNewLoad, parseReply } from './validate';

export interface Deps {
  store: Store;
  accessKey: string;
  now: () => Date;
}

const MAX_BODY = 1_000_000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, ...errors: string[]) => json(status, { errors });

export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function readJson(req: Request): Promise<{ ok: true; value: unknown } | { ok: false; res: Response }> {
  const text = await req.text();
  if (text.length > MAX_BODY) return { ok: false, res: err(413, 'request body too large') };
  try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false, res: err(400, 'invalid JSON') }; }
}

export async function handleRequest(req: Request, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  if (!url.pathname.startsWith('/api/')) return err(404, 'not found');
  if (!deps.accessKey) return err(500, 'server is missing ACCESS_KEY');
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '');
  if (!m || !safeEqual(m[1], deps.accessKey)) return err(401, 'unauthorized');
  try {
    return await route(req, url, deps);
  } catch (e) {
    console.error('api error', e);
    return err(500, 'internal error');
  }
}

async function route(req: Request, url: URL, deps: Deps): Promise<Response> {
  const { store } = deps;
  const method = req.method;
  const p = url.pathname;
  const nowIso = deps.now().toISOString();

  if (p === '/api/settings') {
    if (method === 'GET') return json(200, (await store.getSettings()) ?? defaultSettings());
    if (method === 'PUT') {
      const b = await readJson(req);
      if (!b.ok) return b.res;
      const r = validateSettings(b.value, nowIso);
      if (!r.ok) return err(400, ...r.errors);
      await store.putSettings(r.settings);
      return json(200, r.settings);
    }
  }

  if (p === '/api/loads') {
    if (method === 'GET') {
      const status = url.searchParams.get('status');
      if (status && !LOAD_STATUSES.includes(status as LoadStatus)) return err(400, 'unknown status');
      const limit = Math.min(500, Math.max(1, parseInt(url.searchParams.get('limit') ?? '100', 10) || 100));
      return json(200, await store.listLoads({ status: (status as LoadStatus) || undefined, limit }));
    }
    if (method === 'POST') {
      const b = await readJson(req);
      if (!b.ok) return b.res;
      const r = parseNewLoad(b.value);
      if (!r.ok) return err(400, ...r.errors);
      const rpm = computeRpm(r.value.rate, r.value.miles);
      const { load, created } = await store.upsertLoad(r.value, rpm, nowIso);
      return json(created ? 201 : 200, { load, created });
    }
  }

  let m = /^\/api\/loads\/(\d+)$/.exec(p);
  if (m && method === 'GET') {
    const d = await store.getLoadDetail(Number(m[1]));
    return d ? json(200, d) : err(404, 'load not found');
  }

  m = /^\/api\/loads\/(\d+)\/(approve|skip|requeue)$/.exec(p);
  if (m && method === 'POST') {
    const id = Number(m[1]);
    const detail = await store.getLoadDetail(id);
    if (!detail) return err(404, 'load not found');
    const [target, from]: [LoadStatus, LoadStatus[]] = m[2] === 'approve'
      ? ['approved', ['queued', 'failed']]
      : m[2] === 'requeue'
        ? ['queued', ['approved']]
        : ['skipped', ['found', 'queued', 'approved', 'failed']];
    if (!(await store.setLoadStatus(id, target, from))) {
      return err(409, `cannot ${m[2]} a load that is ${detail.load.status}`);
    }
    return json(200, (await store.getLoadDetail(id))!.load);
  }

  m = /^\/api\/loads\/(\d+)\/contact$/.exec(p);
  if (m && method === 'POST') {
    const id = Number(m[1]);
    const b = await readJson(req);
    if (!b.ok) return b.res;
    const r = parseContact(b.value);
    if (!r.ok) return err(400, ...r.errors);
    const detail = await store.getLoadDetail(id);
    if (!detail) return err(404, 'load not found');
    const { status, ...contact } = r.value;
    if (!(await store.setLoadContact(id, contact, status))) {
      return err(409, `cannot set the contact of a load that is ${detail.load.status}`);
    }
    return json(200, (await store.getLoadDetail(id))!.load);
  }

  if (p === '/api/pending-approvals' && method === 'GET') {
    return json(200, (await store.listLoads({ status: 'approved', limit: 50 })).reverse());
  }

  if (p === '/api/emails' && method === 'POST') {
    const b = await readJson(req);
    if (!b.ok) return b.res;
    const r = parseEmail(b.value);
    if (!r.ok) return err(400, ...r.errors);
    if (!(await store.getLoadDetail(r.value.loadId))) return err(404, 'load not found');
    const email = await store.insertEmail(r.value);
    if (email.status === 'sent') await store.setLoadStatus(email.loadId, 'sent', ['found', 'queued', 'approved', 'failed']);
    else await store.setLoadStatus(email.loadId, 'failed', ['found', 'queued', 'approved']);
    return json(201, email);
  }

  if (p === '/api/emails/pollable' && method === 'GET') {
    const since = url.searchParams.get('since') ?? new Date(deps.now().getTime() - 7 * 86400000).toISOString();
    return json(200, await store.listPollableEmails(since));
  }

  if (p === '/api/replies' && method === 'POST') {
    const b = await readJson(req);
    if (!b.ok) return b.res;
    const r = parseReply(b.value);
    if (!r.ok) return err(400, ...r.errors);
    const email = await store.getEmail(r.value.emailId);
    if (!email) return err(404, 'email not found');
    const { created } = await store.insertReply(r.value);
    if (created) await store.setLoadStatus(email.loadId, 'replied', ['sent']);
    return json(created ? 201 : 200, { created });
  }

  if (p === '/api/heartbeat' && method === 'POST') {
    await store.setLastSeen(nowIso);
    return json(200, { ok: true });
  }

  if (p === '/api/events') {
    if (method === 'POST') {
      const b = await readJson(req);
      if (!b.ok) return b.res;
      const r = parseEvent(b.value);
      if (!r.ok) return err(400, ...r.errors);
      await store.addEvent(r.value.type, r.value.detail, nowIso);
      return json(201, { ok: true });
    }
    if (method === 'GET') {
      const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') ?? '50', 10) || 50));
      return json(200, await store.listEvents(limit));
    }
  }

  if (p === '/api/stats' && method === 'GET') {
    const since = url.searchParams.get('since') ?? `${nowIso.slice(0, 10)}T00:00:00.000Z`;
    return json(200, await store.stats(since));
  }

  return err(404, 'not found');
}
