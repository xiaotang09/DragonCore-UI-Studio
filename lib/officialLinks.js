const OFFICIAL_HOSTS = new Set(['core.anxidc.com', 'q1c.gitbook.io']);

function normalizeOfficialUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url;
  try { url = new URL(value); } catch (e) { return null; }
  if (url.protocol !== 'https:' || !OFFICIAL_HOSTS.has(url.hostname) || url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;
  return url.toString();
}

function openOfficialExternal(value, shell) {
  const url = normalizeOfficialUrl(value);
  if (!url || !shell || typeof shell.openExternal !== 'function') return false;
  Promise.resolve(shell.openExternal(url)).catch(() => {});
  return true;
}

module.exports = { OFFICIAL_HOSTS, normalizeOfficialUrl, openOfficialExternal };
