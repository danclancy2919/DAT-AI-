import { createApiClient } from '../../../shared/apiClient';
import { loadConfig, normalizeBaseUrl, saveConfig, type ExtConfig } from '../config';

const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const status = document.getElementById('status')!;

function read(): ExtConfig | null {
  const apiBase = normalizeBaseUrl($('apiBase').value);
  if (!apiBase) { status.textContent = 'The dashboard address must start with https:// (or http://localhost).'; return null; }
  return { apiBase, accessKey: $('accessKey').value.trim(), refreshSelector: $('refreshSelector').value.trim() };
}

async function init() {
  const c = await loadConfig();
  $('apiBase').value = c.apiBase;
  $('accessKey').value = c.accessKey;
  $('refreshSelector').value = c.refreshSelector;
}

$('save').addEventListener('click', async () => {
  const c = read();
  if (!c) return;
  await saveConfig(c);
  $('apiBase').value = c.apiBase;
  status.textContent = 'Saved.';
});

$('test').addEventListener('click', async () => {
  const c = read();
  if (!c) return;
  status.textContent = 'Testing…';
  try {
    const s = await createApiClient({ baseUrl: c.apiBase, getKey: () => c.accessKey }).getSettings();
    status.textContent = `Connected. Mode: ${s.mode}, scanning every ${s.scanIntervalMinutes} min.`;
  } catch (e) {
    status.textContent = `Could not connect: ${e instanceof Error ? e.message : String(e)}`;
  }
});

void init();
