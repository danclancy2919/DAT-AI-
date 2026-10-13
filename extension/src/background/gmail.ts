import { isValidEmail } from '../../../shared/rules';

export interface TokenProvider {
  getToken(interactive: boolean): Promise<string>;
  invalidate(token: string): Promise<void>;
}

export class GmailAuthError extends Error {
  constructor(message: string) { super(message); this.name = 'GmailAuthError'; }
}

export class GmailApiError extends Error {
  constructor(public status: number, message: string) { super(`Gmail ${status}: ${message}`); this.name = 'GmailApiError'; }
}

export interface GmailThreadMessage {
  id: string;
  from: string;
  receivedAt: string;
  bodyText: string;
  isFromMe: boolean;
}

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
const toBase64Url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function fromBase64Url(data: string): string {
  const b = data.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const encodeHeaderText = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${toBase64(new TextEncoder().encode(s))}?=`);

/** Build a base64url RFC 2822 plain-text message. Throws rather than ever emitting an unsafe header. */
export function buildRawMessage(a: { to: string; subject: string; body: string }): string {
  if (/[\r\n]/.test(a.to) || /[\r\n]/.test(a.subject)) throw new Error('refusing to build a message with a line break in a header');
  if (!isValidEmail(a.to)) throw new Error('invalid recipient address');
  const body = toBase64(new TextEncoder().encode(a.body.replace(/\r\n|\r|\n/g, '\r\n'))).replace(/.{1,76}/g, '$&\r\n');
  const headers = [
    `To: ${a.to}`,
    `Subject: ${encodeHeaderText(a.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ];
  return toBase64Url(new TextEncoder().encode(`${headers.join('\r\n')}\r\n\r\n${body}`));
}

interface GmailPart { mimeType?: string; body?: { data?: string }; parts?: GmailPart[]; headers?: { name: string; value: string }[] }

function findPart(p: GmailPart, mime: string): string | null {
  if (p.mimeType === mime && p.body?.data) return fromBase64Url(p.body.data);
  for (const c of p.parts ?? []) {
    const r = findPart(c, mime);
    if (r !== null) return r;
  }
  return null;
}

function stripHtml(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function bodyText(payload: GmailPart): string {
  const plain = findPart(payload, 'text/plain');
  if (plain !== null) return plain;
  const html = findPart(payload, 'text/html');
  return html === null ? '' : stripHtml(html);
}

export function createGmailClient(tokens: TokenProvider, fetchImpl: typeof fetch = (...a) => fetch(...a)) {
  async function authed(url: string, init: RequestInit = {}): Promise<Response> {
    const attempt = (token: string) =>
      fetchImpl(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` } });
    let token = await tokens.getToken(false);
    let res = await attempt(token);
    if (res.status === 401) {
      await tokens.invalidate(token);
      token = await tokens.getToken(false);
      res = await attempt(token);
      if (res.status === 401) throw new GmailAuthError('Gmail rejected the saved sign-in');
    }
    return res;
  }

  return {
    async sendMessage(a: { to: string; subject: string; body: string }): Promise<{ messageId: string; threadId: string }> {
      const raw = buildRawMessage(a); // throws before any network call if unsafe
      const res = await authed(`${API}/messages/send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ raw }),
      });
      if (!res.ok) throw new GmailApiError(res.status, (await res.text()).slice(0, 300));
      const data = (await res.json()) as { id: string; threadId: string };
      return { messageId: data.id, threadId: data.threadId };
    },

    async getThread(threadId: string): Promise<GmailThreadMessage[]> {
      const res = await authed(`${API}/threads/${encodeURIComponent(threadId)}?format=full`);
      if (!res.ok) throw new GmailApiError(res.status, (await res.text()).slice(0, 300));
      const data = (await res.json()) as { messages?: { id: string; internalDate?: string; labelIds?: string[]; payload?: GmailPart }[] };
      return (data.messages ?? []).map((m) => {
        const payload = m.payload ?? {};
        const from = payload.headers?.find((h) => h.name.toLowerCase() === 'from')?.value ?? '';
        return {
          id: m.id,
          from,
          receivedAt: new Date(Number(m.internalDate ?? 0)).toISOString(),
          bodyText: bodyText(payload),
          isFromMe: (m.labelIds ?? []).includes('SENT'),
        };
      });
    },
  };
}

export type GmailClient = ReturnType<typeof createGmailClient>;
