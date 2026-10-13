import { handleRequest } from '../api/src/router';
import { MemoryStore } from '../api/src/memoryStore';
import { createApiClient } from '../shared/apiClient';

export function makeHarness(now: () => Date = () => new Date('2026-10-12T15:00:00.000Z')) {
  const store = new MemoryStore();
  const deps = { store, accessKey: 'k', now };
  const fetchImpl = ((url: string | URL | Request, init?: RequestInit) =>
    handleRequest(new Request(url as string, init), deps)) as typeof fetch;
  const api = createApiClient({ baseUrl: 'http://test.local', getKey: () => 'k', fetchImpl });
  return { store, deps, fetchImpl, api };
}
