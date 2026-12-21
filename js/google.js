// Google sign-in (Google Identity Services) and read-only Google Drive calls.
// The wiki never writes to Drive. People suggest changes in the Google Doc itself.

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const SCOPES = `openid email profile ${DRIVE_SCOPE}`;
const DRIVE = 'https://www.googleapis.com/drive/v3';
const TOKEN_KEY = 'kmw-gtoken';

let token = null; // { access_token, expires_at }
let tokenClient = null;
let tokenClientId = '';
let forceConsent = false;

function loadGis() {
  if (window.google && window.google.accounts) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load Google sign-in (offline?)'));
    document.head.appendChild(s);
  });
}

export function isSignedIn() {
  return !!(token && token.expires_at > Date.now() + 60000);
}

export function restoreToken() {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    if (t && t.expires_at > Date.now() + 60000) token = t;
  } catch {
    /* ignore */
  }
}

export function signOut() {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token.access_token, () => {});
  token = null;
  sessionStorage.removeItem(TOKEN_KEY);
}

export async function signIn(clientId, interactive = true) {
  if (!clientId) throw new Error('Add the Google OAuth Client ID in Settings first.');
  await loadGis();
  return new Promise((resolve, reject) => {
    if (!tokenClient || tokenClientId !== clientId) {
      tokenClientId = clientId;
      tokenClient = google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: SCOPES, callback: () => {} });
    }
    tokenClient.callback = (resp) => {
      if (resp.error) return reject(new Error(resp.error_description || resp.error));
      if (!google.accounts.oauth2.hasGrantedAllScopes(resp, DRIVE_SCOPE)) {
        token = null;
        sessionStorage.removeItem(TOKEN_KEY);
        forceConsent = true;
        return reject(new Error('Google Drive access was not allowed. Tap Sign in again and tick the box "See and download all your Google Drive files". The wiki only reads; it never changes anything.'));
      }
      forceConsent = false;
      token = { access_token: resp.access_token, expires_at: Date.now() + resp.expires_in * 1000 };
      sessionStorage.setItem(TOKEN_KEY, JSON.stringify(token));
      resolve(token);
    };
    tokenClient.error_callback = (e) => reject(new Error(e.message || e.type || 'Sign-in cancelled'));
    tokenClient.requestAccessToken({ prompt: forceConsent ? 'consent' : interactive ? '' : 'none' });
  });
}

async function gfetch(settings, url, as = 'json') {
  if (!isSignedIn()) await signIn(settings.clientId, false).catch(() => signIn(settings.clientId, true));
  let res;
  for (let attempt = 0; attempt < 3; attempt++) {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token.access_token}` } });
    if (res.status !== 429 && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
  }
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const j = await res.json();
      msg = j.error?.message || msg;
    } catch {
      /* ignore */
    }
    if (res.status === 401) {
      token = null;
      sessionStorage.removeItem(TOKEN_KEY);
    }
    if (res.status === 403 && /insufficient.*scope/i.test(msg)) {
      token = null;
      sessionStorage.removeItem(TOKEN_KEY);
      forceConsent = true;
      msg = 'Google Drive access was not allowed. Tap Sign in again and tick the Google Drive box.';
    } else if (res.status === 403 && /has not been used|is disabled/i.test(msg)) {
      msg = 'The Google Drive API is turned off for this app. Ivan: see SETUP.md, step 1.';
    } else if (res.status === 404) {
      msg = 'NOT_FOUND';
    } else {
      msg = `Google: ${msg}`;
    }
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  if (as === 'text') return res.text();
  if (as === 'blob') return res.blob();
  return res.json();
}

export async function whoAmI(settings) {
  const j = await gfetch(settings, 'https://www.googleapis.com/oauth2/v3/userinfo');
  return { name: j.given_name || j.name || j.email || '', email: j.email || '', picture: j.picture || '' };
}

const FILE_FIELDS = 'id,name,mimeType,modifiedTime,description,webViewLink,iconLink,capabilities(canEdit,canComment)';

/** Children of one folder (all pages). */
export async function listChildren(settings, folderId) {
  const out = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const url = `${DRIVE}/files?q=${q}&fields=nextPageToken,files(${FILE_FIELDS})&pageSize=1000&orderBy=name&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const j = await gfetch(settings, url);
    out.push(...(j.files || []));
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}

export async function getFile(settings, id) {
  return gfetch(settings, `${DRIVE}/files/${id}?fields=${FILE_FIELDS}&supportsAllDrives=true`);
}

/** A Google Doc as HTML. */
export async function exportDocHtml(settings, id) {
  return gfetch(settings, `${DRIVE}/files/${id}/export?mimeType=text%2Fhtml`, 'text');
}

/** An image or other binary file. */
export async function downloadBlob(settings, id) {
  return gfetch(settings, `${DRIVE}/files/${id}?alt=media&supportsAllDrives=true`, 'blob');
}

/** A Google Sheet as CSV (first tab). */
export async function exportSheetCsv(settings, id) {
  return gfetch(settings, `${DRIVE}/files/${id}/export?mimeType=text%2Fcsv`, 'text');
}
