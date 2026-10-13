export interface ExtConfig {
  apiBase: string;
  accessKey: string;
  /** Optional CSS selector of DAT's own "refresh results" button; the extension clicks it before each scan. */
  refreshSelector: string;
}

export const DEFAULT_CONFIG: ExtConfig = { apiBase: '', accessKey: '', refreshSelector: '' };

/** Returns the origin (no path, no trailing slash) for an https URL or an http localhost URL; otherwise null. */
export function normalizeBaseUrl(input: string): string | null {
  let u: URL;
  try { u = new URL(input.trim()); } catch { return null; }
  if (u.protocol === 'https:') return u.origin;
  if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return u.origin;
  return null;
}

export async function loadConfig(): Promise<ExtConfig> {
  const r = await chrome.storage.local.get('config');
  return { ...DEFAULT_CONFIG, ...(r.config ?? {}) };
}

export async function saveConfig(c: ExtConfig): Promise<void> {
  await chrome.storage.local.set({ config: c });
}
