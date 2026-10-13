import type {
  ApiEvent, EmailRecord, LoadDetail, LoadStatus, NewLoad, ReplyRecord, Settings, Stats, StoredLoad,
} from './types';

export class ApiError extends Error {
  constructor(public status: number, public errors: string[]) {
    super(errors.join('; ') || `HTTP ${status}`);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  getKey: () => string | null | Promise<string | null>;
  fetchImpl?: typeof fetch;
}

export function createApiClient(o: ApiClientOptions) {
  const doFetch: typeof fetch = o.fetchImpl ?? ((...a) => fetch(...a));

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const key = await o.getKey();
    const headers: Record<string, string> = { accept: 'application/json' };
    if (key) headers.authorization = `Bearer ${key}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await doFetch(`${o.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
    if (!res.ok) throw new ApiError(res.status, Array.isArray(data?.errors) ? data.errors : [`HTTP ${res.status}`]);
    return data as T;
  }

  return {
    getSettings: () => call<Settings>('GET', '/api/settings'),
    putSettings: (s: Settings) => call<Settings>('PUT', '/api/settings', s),
    listLoads: (opts: { status?: LoadStatus; limit?: number } = {}) => {
      const q = new URLSearchParams();
      if (opts.status) q.set('status', opts.status);
      if (opts.limit) q.set('limit', String(opts.limit));
      const qs = q.toString();
      return call<StoredLoad[]>('GET', `/api/loads${qs ? `?${qs}` : ''}`);
    },
    getLoad: (id: number) => call<LoadDetail>('GET', `/api/loads/${id}`),
    postLoad: (l: NewLoad) => call<{ load: StoredLoad; created: boolean }>('POST', '/api/loads', l),
    approve: (id: number) => call<StoredLoad>('POST', `/api/loads/${id}/approve`),
    skip: (id: number) => call<StoredLoad>('POST', `/api/loads/${id}/skip`),
    /** approved → queued: takes back auto-approved loads that were not sent in their own cycle. */
    requeue: (id: number) => call<StoredLoad>('POST', `/api/loads/${id}/requeue`),
    /** Fill in the broker email of a `no_email` load and move it to `status` (default queued). */
    setContact: (id: number, c: { brokerEmail: string; brokerPhone?: string | null; status?: 'queued' | 'approved' }) =>
      call<StoredLoad>('POST', `/api/loads/${id}/contact`, c),
    pendingApprovals: () => call<StoredLoad[]>('GET', '/api/pending-approvals'),
    postEmail: (e: Omit<EmailRecord, 'id'>) => call<EmailRecord>('POST', '/api/emails', e),
    pollableEmails: (sinceIso: string) => call<EmailRecord[]>('GET', `/api/emails/pollable?since=${encodeURIComponent(sinceIso)}`),
    postReply: (r: Omit<ReplyRecord, 'id'>) => call<{ created: boolean }>('POST', '/api/replies', r),
    heartbeat: () => call<{ ok: true }>('POST', '/api/heartbeat'),
    postEvent: (type: string, detail: string) => call<{ ok: true }>('POST', '/api/events', { type, detail }),
    listEvents: (limit = 50) => call<ApiEvent[]>('GET', `/api/events?limit=${limit}`),
    stats: (sinceIso?: string) => call<Stats>('GET', `/api/stats${sinceIso ? `?since=${encodeURIComponent(sinceIso)}` : ''}`),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
