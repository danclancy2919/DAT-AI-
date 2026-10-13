const API_ORIGIN_RE = /^(https:\/\/[^/\s]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

/** Merge the user's build config into the base manifest. Throws a readable error listing every problem. */
export function buildManifest(base, cfg) {
  const problems = [];
  if (!Array.isArray(cfg.datMatches) || cfg.datMatches.length === 0) {
    problems.push('datMatches must list at least one URL match pattern, e.g. "https://one.dat.com/*"');
  }
  if (typeof cfg.apiOrigin !== 'string' || !API_ORIGIN_RE.test(cfg.apiOrigin)) {
    problems.push('apiOrigin must be https://your-host with no path (or http://localhost:PORT for testing)');
  }
  if (typeof cfg.oauthClientId !== 'string' || cfg.oauthClientId.trim() === '') {
    problems.push('oauthClientId is required (see docs/SETUP.md, Google Cloud step)');
  }
  if (problems.length > 0) throw new Error(`Invalid extension/build.config.json:\n- ${problems.join('\n- ')}`);

  const m = structuredClone(base);
  m.host_permissions = [...new Set([...base.host_permissions, ...cfg.datMatches, `${cfg.apiOrigin}/*`])];
  m.content_scripts = base.content_scripts.map((cs) => ({ ...cs, matches: [...cfg.datMatches] }));
  m.oauth2 = { ...base.oauth2, client_id: cfg.oauthClientId.trim() };
  if (cfg.key) m.key = cfg.key;
  return m;
}
