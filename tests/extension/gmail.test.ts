import { describe, it, expect, vi } from 'vitest';
import {
  buildRawMessage, createGmailClient, GmailApiError, GmailAuthError, type TokenProvider,
} from '../../extension/src/background/gmail';

const decode = (raw: string) => Buffer.from(raw, 'base64url').toString('utf8');
const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

describe('buildRawMessage', () => {
  it('builds a plain-text MIME message with a base64 body and CRLF line endings', () => {
    const msg = decode(buildRawMessage({ to: 'ops@acme.example', subject: 'Load L1', body: 'Hello\nWorld' }));
    expect(msg).toContain('To: ops@acme.example\r\n');
    expect(msg).toContain('Subject: Load L1\r\n');
    expect(msg).toContain('Content-Type: text/plain; charset="UTF-8"');
    const body = msg.split('\r\n\r\n')[1];
    expect(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8')).toBe('Hello\r\nWorld');
  });
  it('encodes non-ASCII subjects as RFC 2047 words', () => {
    const msg = decode(buildRawMessage({ to: 'a@b.example', subject: 'Carga → Dallas', body: 'x' }));
    expect(msg).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=\r\n/);
  });
  it('refuses CR/LF in the recipient or subject (header injection)', () => {
    expect(() => buildRawMessage({ to: 'a@b.example\r\nBcc: evil@x.com', subject: 's', body: 'b' })).toThrow();
    expect(() => buildRawMessage({ to: 'a@b.example', subject: 'hi\r\nBcc: evil@x.com', body: 'b' })).toThrow();
    expect(() => buildRawMessage({ to: 'a@b.example', subject: 'hi\nBcc: evil@x.com', body: 'b' })).toThrow();
  });
  it('refuses an invalid or multiple recipient', () => {
    expect(() => buildRawMessage({ to: 'not-an-email', subject: 's', body: 'b' })).toThrow();
    expect(() => buildRawMessage({ to: 'a@b.com, c@d.com', subject: 's', body: 'b' })).toThrow();
  });
  it('keeps a body line that looks like a header inside the encoded body, not the headers', () => {
    const msg = decode(buildRawMessage({ to: 'a@b.example', subject: 's', body: 'hi\r\nBcc: evil@x.com' }));
    expect(msg).not.toMatch(/^Bcc:/m);
  });
});

function tokens(...values: string[]): TokenProvider & { invalidate: ReturnType<typeof vi.fn> } {
  let i = 0;
  return { getToken: vi.fn(async () => values[Math.min(i++, values.length - 1)]), invalidate: vi.fn(async () => {}) };
}
const jsonRes = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('sendMessage', () => {
  it('posts the raw message with a bearer token and returns the ids', async () => {
    const fetchImpl = vi.fn(async () => jsonRes(200, { id: 'm1', threadId: 't1' }));
    const g = createGmailClient(tokens('tok'), fetchImpl as any);
    const r = await g.sendMessage({ to: 'ops@acme.example', subject: 'S', body: 'B' });
    expect(r).toEqual({ messageId: 'm1', threadId: 't1' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body as string).raw).toEqual(expect.any(String));
  });
  it('on 401 refreshes the token once and retries', async () => {
    const t = tokens('old', 'new');
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonRes(401, {}))
      .mockResolvedValueOnce(jsonRes(200, { id: 'm1', threadId: 't1' }));
    const g = createGmailClient(t, fetchImpl as any);
    await g.sendMessage({ to: 'a@b.example', subject: 'S', body: 'B' });
    expect(t.invalidate).toHaveBeenCalledWith('old');
    expect((fetchImpl.mock.calls[1][1].headers as Record<string, string>).authorization).toBe('Bearer new');
  });
  it('throws GmailAuthError when 401 persists', async () => {
    const g = createGmailClient(tokens('a', 'b'), (async () => jsonRes(401, {})) as any);
    await expect(g.sendMessage({ to: 'a@b.example', subject: 'S', body: 'B' })).rejects.toBeInstanceOf(GmailAuthError);
  });
  it('throws GmailApiError with the status for other failures', async () => {
    const g = createGmailClient(tokens('a'), (async () => jsonRes(403, { error: 'quota' })) as any);
    await expect(g.sendMessage({ to: 'a@b.example', subject: 'S', body: 'B' })).rejects.toMatchObject({ name: 'GmailApiError', status: 403 });
    await expect(g.sendMessage({ to: 'a@b.example', subject: 'S', body: 'B' })).rejects.toBeInstanceOf(GmailApiError);
  });
  it('does not call Gmail at all if the message is unsafe', async () => {
    const fetchImpl = vi.fn();
    const g = createGmailClient(tokens('a'), fetchImpl as any);
    await expect(g.sendMessage({ to: 'a@b.example', subject: 'x\r\nBcc: y@z.com', body: 'B' })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('propagates a token-provider failure as GmailAuthError without calling Gmail', async () => {
    const fetchImpl = vi.fn();
    const t: TokenProvider = { getToken: async () => { throw new GmailAuthError('not signed in'); }, invalidate: async () => {} };
    const g = createGmailClient(t, fetchImpl as any);
    await expect(g.sendMessage({ to: 'a@b.example', subject: 'S', body: 'B' })).rejects.toBeInstanceOf(GmailAuthError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('getThread', () => {
  const thread = {
    messages: [
      { id: 'm1', internalDate: '1760284800000', labelIds: ['SENT'], payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'me@gmail.com' }], body: { data: b64url('our email') } } },
      {
        id: 'r1', internalDate: '1760288400000', labelIds: ['INBOX'],
        payload: {
          mimeType: 'multipart/alternative', headers: [{ name: 'From', value: 'Ops <ops@acme.example>' }],
          parts: [
            { mimeType: 'text/plain', body: { data: b64url('Rate is $2,400 — pickup 10/14') } },
            { mimeType: 'text/html', body: { data: b64url('<p>Rate is $2,400</p>') } },
          ],
        },
      },
      {
        id: 'r2', internalDate: '1760292000000', labelIds: ['INBOX'],
        payload: { mimeType: 'text/html', headers: [{ name: 'from', value: 'x@y.example' }], body: { data: b64url('<style>p{}</style><p>Hello&nbsp;there &amp; thanks</p>') } },
      },
    ],
  };

  it('parses messages, flags our own, prefers text/plain and strips html otherwise', async () => {
    const g = createGmailClient(tokens('a'), (async () => jsonRes(200, thread)) as any);
    const msgs = await g.getThread('t1');
    expect(msgs.map((m) => [m.id, m.isFromMe])).toEqual([['m1', true], ['r1', false], ['r2', false]]);
    expect(msgs[1].from).toBe('Ops <ops@acme.example>');
    expect(msgs[1].bodyText).toBe('Rate is $2,400 — pickup 10/14');
    expect(msgs[1].receivedAt).toBe(new Date(1760288400000).toISOString());
    expect(msgs[2].bodyText).toBe('Hello there & thanks');
    expect(msgs[2].from).toBe('x@y.example');
  });
  it('requests the thread by id and tolerates an empty thread', async () => {
    const fetchImpl = vi.fn(async () => jsonRes(200, {}));
    const g = createGmailClient(tokens('a'), fetchImpl as any);
    expect(await g.getThread('abc/def')).toEqual([]);
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe('https://gmail.googleapis.com/gmail/v1/users/me/threads/abc%2Fdef?format=full');
  });
});
