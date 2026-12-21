// Usage tracking: what people open and search, so the wiki can be improved over time.
// Events are queued and sent in small batches to a Google Apps Script owned by Ivan, which adds
// them to a private sheet. The script only accepts rows; nobody can read usage through the app
// except the owner, whose Usage page reads the sheet with his own Google access.
import { USAGE_CFG } from './config.js';

let ctx = null;
let queue = [];
let timer = null;

function device() {
  const ua = navigator.userAgent || '';
  const os = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : 'Other';
  const w = Math.min(screen.width || innerWidth, screen.height || innerHeight);
  const kind = w < 600 ? 'Phone' : (os === 'iOS' || os === 'Android') ? 'Tablet' : 'Computer';
  return `${kind} · ${os}`;
}
const appMode = () => (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true ? 'Installed app' : 'Browser');

function sessionId() {
  try {
    let s = sessionStorage.getItem('kmw-session');
    if (!s) {
      s = Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem('kmw-session', s);
    }
    return s;
  } catch {
    return '';
  }
}

export function initUsage({ email, name, version }) {
  ctx = { email, name, version, device: device(), mode: appMode(), session: sessionId() };
}

export const isOwner = (email) => !!email && String(email).toLowerCase() === USAGE_CFG.owner.toLowerCase();

/** track('view_page', { section, page, pageId, detail, results }) */
export function track(event, data = {}) {
  if (!ctx || !USAGE_CFG.url) return;
  queue.push({ t: Date.now(), event, ...data });
  if (queue.length >= 20) flush();
  else {
    clearTimeout(timer);
    timer = setTimeout(flush, 5000);
  }
}

export function flush() {
  clearTimeout(timer);
  if (!ctx || !queue.length || !USAGE_CFG.url) return;
  const batch = queue.splice(0, 50);
  const body = JSON.stringify({ ...ctx, mode: appMode(), events: batch });
  try {
    fetch(USAGE_CFG.url, { method: 'POST', mode: 'no-cors', keepalive: body.length < 60000, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body }).catch(() => {});
  } catch {
    /* usage logging never gets in the way */
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush();
});
window.addEventListener('pagehide', flush);

/* ---------- reading the log (owner only) ---------- */

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Sheet rows -> event objects. */
export function toEvents(rows) {
  const [head, ...body] = rows;
  if (!head) return [];
  const idx = (name) => head.findIndex((h) => h.trim().toLowerCase() === name);
  const I = { ts: idx('timestamp'), email: idx('email'), name: idx('name'), event: idx('event'), section: idx('section'), page: idx('page'), pageId: idx('page id'), detail: idx('detail'), results: idx('results'), device: idx('device'), mode: idx('mode'), session: idx('session') };
  return body
    .filter((r) => r.length > 3 && r[I.event])
    .map((r) => {
      const d = new Date(r[I.ts]);
      return {
        t: isNaN(d) ? 0 : d.getTime(),
        email: (r[I.email] || '').toLowerCase(),
        name: r[I.name] || r[I.email] || '',
        event: r[I.event],
        section: r[I.section] || '',
        page: r[I.page] || '',
        pageId: r[I.pageId] || '',
        detail: (r[I.detail] || '').replace(/^'/, ''),
        results: r[I.results] === '' || r[I.results] === undefined ? null : Number(r[I.results]),
        device: r[I.device] || '',
        mode: r[I.mode] || '',
        session: r[I.session] || '',
      };
    })
    .filter((e) => e.t);
}
