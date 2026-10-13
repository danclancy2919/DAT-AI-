// A Chrome match pattern with a concrete host (an optional leading "*." is fine; a bare "*" or <all_urls> is not).
const DAT_MATCH_RE = /^(https?|\*):\/\/(\*\.)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:\d+)?\/.*$/;

/** True only for an exact origin: https with a concrete host, or http on localhost / 127.0.0.1. */
function isValidApiOrigin(value) {
  if (typeof value !== 'string') return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.origin !== value) return false;
  if (url.protocol === 'https:') return !url.hostname.includes('*');
  return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
}

/** Merge the user's build config into the base manifest. Throws a readable error listing every problem. */
export function buildManifest(base, cfg) {
  const problems = [];
  if (!Array.isArray(cfg.datMatches) || cfg.datMatches.length === 0
    || !cfg.datMatches.every((m) => typeof m === 'string' && DAT_MATCH_RE.test(m))) {
    problems.push('datMatches must list at least one URL match pattern with a specific host and a path, e.g. "https://one.dat.com/*"');
  }
  if (!isValidApiOrigin(cfg.apiOrigin)) {
    problems.push('apiOrigin must be https://your-host with no path (or http://localhost:PORT for testing)');
  }
  if (typeof cfg.oauthClientId !== 'string' || cfg.oauthClientId.trim() === '') {
    problems.push('oauthClientId is required (see docs/SETUP.md, Google Cloud step)');
  }
  const hasKey = cfg.key !== undefined && cfg.key !== null && cfg.key !== '';
  if (hasKey && (typeof cfg.key !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(cfg.key))) {
    problems.push('key must be the base64 text printed by: node scripts/gen-extension-key.mjs (or leave key out)');
  }
  if (problems.length > 0) throw new Error(`Invalid extension/build.config.json:\n- ${problems.join('\n- ')}`);

  const m = structuredClone(base);
  m.host_permissions = [...new Set([...base.host_permissions, ...cfg.datMatches, `${cfg.apiOrigin}/*`])];
  m.content_scripts = base.content_scripts.map((cs) => ({ ...cs, matches: [...cfg.datMatches] }));
  m.oauth2 = { ...base.oauth2, client_id: cfg.oauthClientId.trim() };
  if (hasKey) m.key = cfg.key;
  return m;
}
