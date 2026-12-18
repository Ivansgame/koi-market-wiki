// Loads the wiki from Google Drive: the folder tree, every Google Doc (cached on the device
// and only re-downloaded when the Doc changes), and page header images from the Brand folder.
import * as G from './google.js';
import { parseDoc, splitFolderName, slug } from './content.js';
import { HIDDEN_FOLDERS, RESTRICTED_FOLDERS } from './config.js';

const DOC = 'application/vnd.google-apps.document';
const FOLDER = 'application/vnd.google-apps.folder';
const SHORTCUT = 'application/vnd.google-apps.shortcut';
const PARSER_VERSION = 3; // bump to re-parse every cached Doc after changing content.js

/* ---------- tiny IndexedDB cache ---------- */
let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open('koi-market-wiki', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('docs');
        r.result.createObjectStore('blobs');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbp;
}
async function idb(store, mode, fn) {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const tx = d.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return undefined;
  }
}
const cacheGet = (store, k) => idb(store, 'readonly', (s) => s.get(k));
const cachePut = (store, k, v) => idb(store, 'readwrite', (s) => s.put(v, k));
export const clearCache = () => Promise.all([idb('docs', 'readwrite', (s) => s.clear()), idb('blobs', 'readwrite', (s) => s.clear())]);

async function pool(items, n, fn) {
  let i = 0;
  const run = async () => {
    while (i < items.length) {
      const k = i++;
      await fn(items[k], k);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}

/**
 * Walk the root folder. Returns sections (top-level folders) with every Doc and file under them.
 */
async function loadTree(settings, onStep) {
  const top = await G.listChildren(settings, settings.rootFolderId);
  const sections = [];
  const brand = { id: '', files: [] };
  const rootDocs = [];

  for (const f of top) {
    if (f.mimeType === FOLDER) {
      const { num, name } = splitFolderName(f.name);
      if (HIDDEN_FOLDERS.includes(f.name)) {
        if (/brand/i.test(f.name)) brand.id = f.id;
        continue;
      }
      sections.push({ id: f.id, folderName: f.name, num, name, slug: slug(name), restricted: RESTRICTED_FOLDERS.includes(f.name), docs: [], files: [] });
    } else if (f.mimeType === DOC) {
      rootDocs.push(f);
    }
  }
  sections.sort((a, b) => (a.num || '999').localeCompare(b.num || '999') || a.name.localeCompare(b.name));

  onStep?.(`Reading ${sections.length} sections…`);
  await pool(sections, 4, async (sec) => {
    const walk = async (folderId, group) => {
      let kids;
      try {
        kids = await G.listChildren(settings, folderId);
      } catch (e) {
        if (e.status === 403 || e.status === 404) {
          sec.noAccess = true;
          return;
        }
        throw e;
      }
      for (const k of kids) {
        if (k.mimeType === FOLDER) await walk(k.id, group ? `${group} › ${k.name}` : splitFolderName(k.name).name);
        else if (k.mimeType === DOC) sec.docs.push({ ...k, group });
        else if (k.mimeType !== SHORTCUT) sec.files.push({ ...k, group });
      }
    };
    await walk(sec.id, '');
  });

  if (brand.id) {
    try {
      brand.files = (await G.listChildren(settings, brand.id)).filter((f) => /^image\//.test(f.mimeType));
    } catch {
      /* brand images are optional */
    }
  }
  return { sections: sections.filter((s) => !s.noAccess), brand, rootDocs };
}

/** Header image for a page: Brand/KM-Wiki-Header-<Page-Name>[-wide|-v2].jpg, newest wins. */
function headerFor(brandFiles, pageTitle) {
  const want = slug(pageTitle);
  const hits = brandFiles.filter((f) => {
    const m = f.name.match(/^KM-Wiki-Header-(.+?)(?:-wide|-v\d+)?\.(jpe?g|png|webp)$/i);
    return m && slug(m[1]) === want;
  });
  hits.sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime)));
  return hits[0] || null;
}

/**
 * Full load. onProgress(done, total, label) is called as Docs come in.
 */
export async function loadLibrary(settings, onProgress) {
  onProgress?.(0, 0, 'Finding wiki pages…');
  const tree = await loadTree(settings, (label) => onProgress?.(0, 0, label));
  const allDocs = tree.sections.flatMap((s) => s.docs.map((d) => ({ d, s })));
  let done = 0;
  const total = allDocs.length;
  onProgress?.(0, total, 'Loading pages…');

  const pages = [];
  await pool(allDocs, 6, async ({ d, s }) => {
    const key = d.id;
    let cached = await cacheGet('docs', key);
    if (!cached || cached.modifiedTime !== d.modifiedTime || cached.v !== PARSER_VERSION) {
      const html = await G.exportDocHtml(settings, d.id);
      const parsed = parseDoc(html, d);
      cached = { modifiedTime: d.modifiedTime, v: PARSER_VERSION, parsed };
      cachePut('docs', key, cached);
    }
    pages.push({
      id: d.id,
      sectionId: s.id,
      group: d.group,
      name: d.name,
      modifiedTime: d.modifiedTime,
      webViewLink: d.webViewLink,
      canEdit: !!d.capabilities?.canEdit,
      canComment: !!d.capabilities?.canComment,
      ...cached.parsed,
    });
    done++;
    onProgress?.(done, total, 'Loading pages…');
  });

  const order = new Map(allDocs.map(({ d }, i) => [d.id, i]));
  pages.sort((a, b) => order.get(a.id) - order.get(b.id));
  for (const p of pages) p.header = headerFor(tree.brand.files, p.title)?.id || headerFor(tree.brand.files, p.title.replace(/^[^:]+:\s*/, ''))?.id || '';

  return { sections: tree.sections, pages, loadedAt: Date.now() };
}

/** Object URL for a Drive image (cached on the device). */
const urlCache = new Map();
export async function imageUrl(settings, fileId) {
  if (!fileId) return '';
  if (urlCache.has(fileId)) return urlCache.get(fileId);
  let blob = await cacheGet('blobs', fileId);
  if (!blob) {
    blob = await G.downloadBlob(settings, fileId);
    cachePut('blobs', fileId, blob);
  }
  const u = URL.createObjectURL(blob);
  urlCache.set(fileId, u);
  return u;
}
