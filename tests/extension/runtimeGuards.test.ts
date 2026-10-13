// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { makeLoad } from '../helpers';

type Listener = (msg: any, sender: unknown, sendResponse: (r: unknown) => void) => unknown;

function chromeStub(over: Record<string, unknown> = {}) {
  const listeners: Listener[] = [];
  const stub = {
    runtime: {
      onMessage: { addListener: (l: Listener) => listeners.push(l) },
      onInstalled: { addListener: () => undefined },
      onStartup: { addListener: () => undefined },
      getManifest: () => ({ content_scripts: [{ matches: ['http://localhost:8765/*'] }] }),
      sendMessage: vi.fn(),
      openOptionsPage: vi.fn(async () => undefined),
    },
    alarms: { onAlarm: { addListener: () => undefined }, get: async () => ({ name: 'scan' }), create: () => undefined },
    tabs: { query: vi.fn(async () => [{ id: 1 }]), sendMessage: vi.fn(), create: vi.fn(async () => undefined) },
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } },
    identity: { getAuthToken: (_o: unknown, cb: (t?: string) => void) => cb(undefined) },
    ...over,
  };
  vi.stubGlobal('chrome', stub);
  return { stub, listeners };
}

beforeEach(() => { vi.resetModules(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('content relay REFRESH', () => {
  it('answers with clicked:false and the error for an invalid selector', async () => {
    const { listeners } = chromeStub();
    await import('../../extension/src/content/relay');
    const sendResponse = vi.fn();
    listeners[0]({ type: 'REFRESH', selector: '##not a selector' }, {}, sendResponse);
    expect(sendResponse).toHaveBeenCalledWith({ clicked: false, error: expect.any(String) });
  });
  it('still clicks a valid selector', async () => {
    const { listeners } = chromeStub();
    await import('../../extension/src/content/relay');
    document.body.innerHTML = '<button id="r">refresh</button>';
    const click = vi.fn();
    document.getElementById('r')!.addEventListener('click', click);
    const sendResponse = vi.fn();
    listeners[0]({ type: 'REFRESH', selector: '#r' }, {}, sendResponse);
    expect(click).toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith({ clicked: true });
  });
});

describe('background readFromDat and message handler', () => {
  it('a failing REFRESH never prevents READ_LOADS for that tab', async () => {
    const { stub } = chromeStub();
    stub.tabs.sendMessage.mockImplementation(async (_id: number, m: { type: string }) => {
      if (m.type === 'REFRESH') throw new Error('Could not establish connection');
      return { loads: [makeLoad()], payloadsSeen: 2 };
    });
    const { readFromDat } = await import('../../extension/src/background/index');
    const r = await readFromDat('#refresh');
    expect(r).toEqual({ loads: [makeLoad()], payloadsSeen: 2 });
  });
  it('always answers the popup, with { error } when the handler fails', async () => {
    const { stub, listeners } = chromeStub();
    stub.storage.local.get.mockRejectedValue(new Error('storage broken'));
    await import('../../extension/src/background/index');
    const sendResponse = vi.fn();
    expect(listeners[0]({ type: 'STATUS' }, {}, sendResponse)).toBe(true);
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ error: 'storage broken' }));
  });
});

describe('page hook', () => {
  const fakeResponse = (url: string) => ({
    url,
    headers: new Headers({ 'content-type': 'application/json' }),
    clone: vi.fn(() => ({ text: async () => '{"data":{"findLoads":{}}}' })),
  });

  async function hookWith(res: ReturnType<typeof fakeResponse>) {
    delete (window as any).__datMonitorHooked;
    window.fetch = vi.fn(async () => res) as any;
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    // @ts-expect-error hook.ts is a plain page script with no exports; importing it runs it
    await import('../../extension/src/content/hook');
    return post;
  }

  it('never clones a response that is not from /graphql', async () => {
    const res = fakeResponse('https://one.dat.com/api/profile');
    await hookWith(res);
    await window.fetch('https://one.dat.com/api/profile');
    expect(res.clone).not.toHaveBeenCalled();
  });
  it('clones and relays a /graphql response, using the request URL when the response has none', async () => {
    const res = fakeResponse('');
    const post = await hookWith(res);
    await window.fetch('https://one.dat.com/graphql?op=find');
    expect(res.clone).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith(
      { __datMonitor: true, url: 'https://one.dat.com/graphql?op=find', text: '{"data":{"findLoads":{}}}' }, window.location.origin));
    await window.fetch(new URL('https://one.dat.com/other'));
    expect(res.clone).toHaveBeenCalledTimes(1);
  });
});

describe('popup', () => {
  const status = { configured: true, apiBase: 'https://api.example', paused: true, mode: 'review', cap: 20, sentToday: 0, lastScanAt: null, lastResult: null, outbox: 0, gmail: 'signed-in' };
  const body = '<dl id="status"></dl><button id="scan"></button><button id="pause"></button><button id="signin"></button>'
    + '<button id="calibrate"></button><button id="dashboard"></button><button id="options"></button><div id="msg"></div>';

  it('shows a failed first refresh, and Pause then reads the state from a fresh STATUS', async () => {
    const { stub } = chromeStub();
    document.body.innerHTML = body;
    let statusCalls = 0;
    stub.runtime.sendMessage.mockImplementation(async (m: { type: string; paused?: boolean }) => {
      if (m.type === 'STATUS') return ++statusCalls === 1 ? { error: 'worker asleep' } : status;
      if (m.type === 'SET_PAUSED') return { paused: m.paused };
      return undefined;
    });
    await import('../../extension/src/popup/popup');
    await vi.waitFor(() => expect(document.getElementById('msg')!.textContent).toContain('worker asleep'));
    document.getElementById('pause')!.click();
    await vi.waitFor(() => expect(stub.runtime.sendMessage).toHaveBeenCalledWith({ type: 'SET_PAUSED', paused: false }));
  });
  it('shows a failing button action instead of losing it', async () => {
    const { stub } = chromeStub();
    document.body.innerHTML = body;
    stub.runtime.sendMessage.mockImplementation(async (m: { type: string }) => {
      if (m.type === 'STATUS') return status;
      throw new Error('Receiving end does not exist');
    });
    await import('../../extension/src/popup/popup');
    document.getElementById('scan')!.click();
    await vi.waitFor(() => expect(document.getElementById('msg')!.textContent).toContain('Receiving end does not exist'));
  });
});
