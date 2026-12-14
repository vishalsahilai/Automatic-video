// "Is there a newer CapRocket?" The app asks caprocket.site for the release saved in its Downloads manager
// (GET /api/v1/version, see website/docs/API.md) and compares it with its own version. Nothing is sent but the
// request; nothing is downloaded or installed here: a newer version only opens the site's download link.
const { app, net } = require('electron');

const ENDPOINT = process.env.FVE_UPDATE_URL || 'https://caprocket.site/api/v1/version';
const SITE = 'https://caprocket.site';

// MAJOR.MINOR.PATCH with an optional -suffix; a pre-release comes before its release (2.1.0-beta.1 < 2.1.0).
function parse(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(v || '').trim());
  return m ? { nums: [+m[1], +m[2], +m[3]], pre: m[4] || '' } : null;
}

function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] < y.nums[i] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre.localeCompare(y.pre, 'en', { numeric: true }) < 0 ? -1 : 1;
}

// Only links on the site itself (or GitHub for the release notes) are passed on to be opened.
const safeLink = (url, hosts) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && hosts.includes(u.hostname) ? u.toString() : '';
  } catch {
    return '';
  }
};

// { current, latest, newer, downloadUrl, notesUrl, releaseDate, size } or { current, error }.
async function check(fetchImpl = net.fetch) {
  const current = app.getVersion();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetchImpl(`${ENDPOINT}?platform=windows`, { signal: ctrl.signal, credentials: 'omit', cache: 'no-store' });
    if (!res.ok) return { current, error: `caprocket.site answered ${res.status}.` };
    const r = await res.json();
    const latest = parse(r.version) ? String(r.version) : '';
    return {
      current,
      latest,
      newer: !!latest && compare(latest, current) > 0,
      downloadUrl: safeLink(r.download_url, ['caprocket.site']) || `${SITE}/#download`,
      notesUrl: safeLink(r.notes_url, ['caprocket.site', 'github.com']),
      releaseDate: typeof r.release_date === 'string' ? r.release_date : '',
      size: typeof r.size === 'string' ? r.size : '',
    };
  } catch {
    return { current, error: 'No internet connection, or caprocket.site could not be reached.' };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { check, compare };
