// Koi Market Wiki: screens and actions.
import { DEFAULTS, RETIRED_CLIENT_IDS, SECTION_BLURBS, QUICK_PICKS } from './config.js';
import * as G from './google.js';
import { loadLibrary, imageUrl, clearCache } from './library.js';
import { shortTitle } from './content.js';
import { SearchIndex, snippet, tokenize } from './search.js';
import { enhance } from './enhance.js';
import { sectionIcon } from './icons.js';
import { initUsage, track, isOwner } from './usage.js';
import { viewUsage } from './usageView.js';

const VERSION = '0.4.0'; // shown in the header; bump with CACHE in sw.js on every release
const SETTINGS_KEY = 'kmw-settings';
const main = document.getElementById('main');
const toastEl = document.getElementById('toast');
document.getElementById('ver').textContent = `v${VERSION}`;

let installEvent = null;
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  renderHeader();
});
window.addEventListener('appinstalled', () => {
  installEvent = null;
  toast('Koi Market Wiki installed');
  track('install');
  renderHeader();
});

const state = {
  settings: loadSettings(),
  user: JSON.parse(sessionStorage.getItem('kmw-user') || 'null'),
  lib: null,
  index: null,
  loading: null, // { done, total, label }
  error: '',
};

/* ---------- storage ---------- */
// A saved client id from the retired Google Cloud project is swapped for the current one.
function liveClientId(id) {
  return !id || RETIRED_CLIENT_IDS.includes(id) ? DEFAULTS.clientId : id;
}

function loadSettings() {
  let s = {};
  try {
    s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
  } catch {
    /* ignore */
  }
  return { clientId: liveClientId(s.clientId), rootFolderId: s.rootFolderId || DEFAULTS.rootFolderId };
}
function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
}

/* ---------- helpers ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return String(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
function ago(iso) {
  const days = Math.floor((Date.now() - new Date(iso)) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return fmtDate(iso);
}

function toast(msg, bad = false) {
  toastEl.textContent = msg;
  toastEl.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (toastEl.className = 'toast'), 3500);
}

const sectionById = (id) => state.lib?.sections.find((s) => s.id === id);
const sectionBySlug = (sl) => state.lib?.sections.find((s) => s.slug === sl);
const pageById = (id) => state.lib?.pages.find((p) => p.id === id);
const pagesIn = (sec) => state.lib.pages.filter((p) => p.sectionId === sec.id);
const pageName = (p) => shortTitle(p.title, sectionById(p.sectionId)?.name || '');

function docEditUrl(p, gid = '') {
  return `https://docs.google.com/document/d/${p.id}/edit${gid ? `#heading=${encodeURIComponent(gid)}` : ''}`;
}
function reportUrl(p, heading = '') {
  const subject = `Wiki: ${p.title}${heading ? ` › ${heading}` : ''}`;
  const body = `Page: ${location.href}\n\nWhat's wrong or missing?\n\n`;
  return `mailto:${DEFAULTS.feedbackEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/* ---------- header ---------- */
function renderHeader() {
  const route = parseRoute();
  const signed = !!state.lib;
  const tab = (href, label, on) => `<a href="${href}" class="${on ? 'on' : ''}">${label}</a>`;
  const sysSec = state.lib?.sections.find((s) => /systems/i.test(s.name));
  const prodSec = state.lib?.sections.find((s) => /products/i.test(s.name));
  const servSec = state.lib?.sections.find((s) => /^service$/i.test(s.name));
  $('#nav').innerHTML = signed
    ? [
        tab('#/', 'Home', route.name === 'home'),
        tab('#/sections', 'Sections', route.name === 'sections'),
        sysSec && tab(`#/s/${sysSec.slug}`, 'Systems', route.name === 'section' && route.arg === sysSec.slug),
        prodSec && tab(`#/s/${prodSec.slug}`, 'Products', route.name === 'section' && route.arg === prodSec.slug),
        servSec && tab(`#/s/${servSec.slug}`, 'Service', route.name === 'section' && route.arg === servSec.slug),
        tab('#/guide', 'Guide', route.name === 'guide'),
        isOwner(state.user?.email) && tab('#/usage', 'Usage', route.name === 'usage'),
        tab('#/settings', 'Settings', route.name === 'settings'),
      ]
        .filter(Boolean)
        .join('')
    : tab('#/guide', 'Guide', route.name === 'guide');

  const right = $('#hdr-right');
  const showInstall = installEvent && !isStandalone();
  right.innerHTML = `${showInstall ? '<button class="btn ghost sm" id="install">Install app</button>' : ''}${
    state.user ? `<span class="who" title="${esc(state.user.email)}">${esc(state.user.name)}</span>` : signed ? '' : '<button class="btn red" id="hdr-signin">Sign in with Google</button>'
  }`;
  $('#install')?.addEventListener('click', async () => {
    installEvent.prompt();
    await installEvent.userChoice;
    installEvent = null;
    renderHeader();
  });
  $('#hdr-signin')?.addEventListener('click', doSignIn);

  const hs = $('#hdr-search');
  hs.hidden = !signed || route.name === 'home';
}

/* ---------- routing ---------- */
function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  const params = new URLSearchParams(qs || '');
  if (!parts.length) return { name: 'home' };
  if (parts[0] === 's') return { name: 'section', arg: parts[1] };
  if (parts[0] === 'p') return { name: 'page', arg: parts[1], anchor: parts[2] || '' };
  if (parts[0] === 'search') return { name: 'search', q: params.get('q') || '' };
  return { name: parts[0] };
}

function render() {
  renderHeader();
  const r = parseRoute();
  if (r.name === 'guide') return viewGuide();
  if (!state.lib) return state.loading ? viewLoading() : viewSignIn();
  if (r.name === 'home') return viewHome();
  if (r.name === 'sections') return viewSections();
  if (r.name === 'section') return viewSection(r.arg);
  if (r.name === 'page') return viewPage(r.arg, r.anchor);
  if (r.name === 'search') return viewSearch(r.q);
  if (r.name === 'settings') return viewSettings();
  if (r.name === 'usage' && isOwner(state.user?.email)) return viewUsage(main, { settings: state.settings, lib: state.lib, me: state.user.email, pageName, sectionById });
  return viewHome();
}
window.addEventListener('hashchange', () => {
  render();
  if (!parseRoute().anchor) window.scrollTo(0, 0);
});

/* ---------- sign-in + load ---------- */
async function doSignIn() {
  try {
    state.error = '';
    await G.signIn(state.settings.clientId, true);
    state.user = await G.whoAmI(state.settings);
    sessionStorage.setItem('kmw-user', JSON.stringify(state.user));
    await load();
  } catch (e) {
    state.error = e.message;
    state.loading = null;
    render();
  }
}

async function load() {
  state.loading = { done: 0, total: 0, label: 'Connecting…' };
  if (!state.lib) render();
  try {
    const lib = await loadLibrary(state.settings, (done, total, label) => {
      state.loading = { done, total, label };
      if (!state.lib) updateLoading();
    });
    const first = !state.lib;
    state.lib = lib;
    buildIndex();
    if (state.user && first) {
      initUsage({ email: state.user.email, name: state.user.name, version: VERSION });
      track('open', { detail: `${lib.pages.length} pages` });
    }
    state.loading = null;
    render();
  } catch (e) {
    state.loading = null;
    state.error = e.message === 'NOT_FOUND' ? "Couldn't open the wiki folder. Ask Ivan to share 00 KOI MARKET WIKI with you." : e.message;
    render();
  }
}

function buildIndex() {
  const ix = new SearchIndex();
  for (const p of state.lib.pages) {
    const sec = sectionById(p.sectionId);
    for (const c of p.chunks) {
      ix.add({ key: `${p.id}#${c.anchor}`, kind: 'doc', docId: p.id, area: sec?.name || '', areaId: sec?.id, docTitle: pageName(p), heading: c.heading, anchor: c.anchor, text: c.text });
    }
    if (!p.chunks.length) ix.add({ key: p.id, kind: 'doc', docId: p.id, area: sec?.name || '', areaId: sec?.id, docTitle: pageName(p), heading: '', anchor: '', text: '' });
  }
  for (const sec of state.lib.sections) {
    for (const f of sec.files) ix.add({ key: f.id, kind: 'file', file: f, area: sec.name, areaId: sec.id, docTitle: f.name.replace(/\.[a-z0-9]+$/i, ''), heading: '', anchor: '', text: f.description || '' });
  }
  state.index = ix;
}

/* ---------- search box (used on Home and in the header) ---------- */
function mountSearch(input, box) {
  let sel = -1;
  let items = [];
  const close = () => {
    box.hidden = true;
    sel = -1;
  };
  const go = (it) => {
    close();
    input.blur();
    const q = input.value.trim();
    logSearch(q);
    if (it.kind !== 'all') track('search_click', { detail: q, section: it.item.area, page: it.item.docTitle + (it.item.heading ? ` › ${it.item.heading}` : ''), pageId: it.item.docId || it.item.file?.id || '' });
    if (it.kind === 'all') location.hash = `#/search?q=${encodeURIComponent(q)}`;
    else if (it.kind === 'file') window.open(it.item.file.webViewLink, '_blank', 'noopener');
    else location.hash = `#/p/${it.item.docId}${it.item.anchor ? `/${it.item.anchor}` : ''}`;
  };
  const draw = () => {
    const q = input.value.trim();
    if (!q || !state.index) return close();
    const res = groupTop(state.index.search(q, 60), 3, 8);
    items = [...res, { kind: 'all' }];
    clearTimeout(logT);
    logT = setTimeout(() => logSearch(q), 1500);
    let lastArea = '';
    box.innerHTML =
      (res.length
        ? res
            .map((r, i) => {
              const head = r.item.area !== lastArea ? `<div class="dd-area">${esc(r.item.area)}</div>` : '';
              lastArea = r.item.area;
              return `${head}<button class="dd-item${i === sel ? ' sel' : ''}" data-i="${i}">
                <span class="dd-title">${esc(r.item.docTitle)}${r.item.heading ? ` <span class="dd-sub">› ${esc(r.item.heading)}</span>` : ''}${r.item.kind === 'file' ? ' <span class="tag">file</span>' : ''}</span>
                ${r.item.text ? `<span class="dd-snip">${snippet(r.item.text, r.hits, 110)}</span>` : ''}
              </button>`;
            })
            .join('')
        : `<div class="dd-empty">No matches for “${esc(q)}”. Try another word, or <a href="${esc(reportUrl({ title: 'Missing topic' }, q))}">tell us it's missing</a>.</div>`) +
      `<button class="dd-item dd-all${sel === res.length ? ' sel' : ''}" data-i="${res.length}">See all results for “${esc(q)}” →</button>`;
    box.hidden = false;
  };
  let t;
  let logT;
  input.addEventListener('input', () => {
    sel = -1;
    clearTimeout(t);
    t = setTimeout(draw, 60);
  });
  input.addEventListener('focus', () => input.value.trim() && draw());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (box.hidden) draw();
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      draw();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (input.value.trim()) go(sel >= 0 ? items[sel] : { kind: 'all' });
    } else if (e.key === 'Escape') {
      close();
      input.blur();
    }
  });
  box.addEventListener('mousedown', (e) => e.preventDefault());
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (b) go(items[Number(b.dataset.i)]);
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
}

/** Log a search once per session per query, with how many pages matched. */
const loggedSearches = new Set();
function logSearch(q) {
  const k = String(q || '').trim().toLowerCase();
  if (k.length < 2 || loggedSearches.has(k) || !state.index) return;
  loggedSearches.add(k);
  const pages = new Set(state.index.search(k, 200).map((r) => r.item.docId || r.item.key));
  track('search', { detail: k, results: pages.size });
}

/** Keep at most `perDoc` hits per page and `max` overall, then group by area in first-seen order. */
function groupTop(results, perDoc, max) {
  const per = new Map();
  const kept = [];
  for (const r of results) {
    const k = r.item.docId || r.item.key;
    const n = per.get(k) || 0;
    if (n >= perDoc) continue;
    per.set(k, n + 1);
    kept.push(r);
    if (kept.length >= max) break;
  }
  const order = [...new Set(kept.map((r) => r.item.area))];
  return order.flatMap((a) => kept.filter((r) => r.item.area === a));
}

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
    const el = parseRoute().name === 'home' ? $('#home-q') : $('#hdr-q');
    if (el && !el.closest('[hidden]')) {
      e.preventDefault();
      el.focus();
    }
  }
});

/* ---------- views ---------- */
function viewSignIn() {
  main.innerHTML = `<div class="card narrow center">
    <h2 class="card-title">Koi Market Wiki</h2>
    <p>How we do things at Koi Market: products, koi care, service, systems and policies, searchable in one place.</p>
    ${state.error ? `<p class="err">${esc(state.error)}</p>` : ''}
    <button class="btn red" id="signin">Sign in with Google</button>
    <p class="muted small">Use your Koi Market Google account. You'll see the wiki if the wiki folder is shared with you. The wiki only reads your Drive; it never changes anything.</p>
    <p><a href="#/guide">New here? Read the guide</a></p>
  </div>`;
  $('#signin').addEventListener('click', doSignIn);
}

function viewLoading() {
  main.innerHTML = `<div class="card narrow center"><h2 class="card-title">Loading the wiki</h2>
    <div class="bar"><div id="bar-fill"></div></div><p class="muted small" id="bar-label"></p>
    <p class="muted small">The first load downloads every page so search is instant. After that, only changed pages are downloaded.</p></div>`;
  updateLoading();
}
function updateLoading() {
  const l = state.loading;
  if (!l || !$('#bar-fill')) return viewLoading();
  $('#bar-fill').style.width = l.total ? `${Math.round((l.done / l.total) * 100)}%` : '8%';
  $('#bar-label').textContent = l.total ? `${l.label} ${l.done} of ${l.total}` : l.label;
}

function sectionCard(sec) {
  const n = pagesIn(sec).length + sec.files.length;
  return `<a class="sec-card" href="#/s/${esc(sec.slug)}">
    <span class="sec-icon">${sectionIcon(sec.name)}</span>
    <span class="sec-num">${esc(sec.num)}</span>
    <span class="sec-name">${esc(sec.name)}${sec.restricted ? ' <span class="tag lock">Restricted</span>' : ''}</span>
    <span class="sec-blurb">${esc(SECTION_BLURBS[sec.name] || '')}</span>
    <span class="sec-count">${n} ${n === 1 ? 'page' : 'pages'}</span>
  </a>`;
}

function viewHome() {
  const recent = [...state.lib.pages].sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime))).slice(0, 6);
  const name = state.user?.name ? `, ${esc(state.user.name)}` : '';
  main.innerHTML = `
    <section class="hero">
      <h2>What do you need${name}?</h2>
      <div class="search big">
        <input id="home-q" type="search" placeholder="Search the wiki: HubSpot, warranty, spring opening…" autocomplete="off" enterkeyhint="search" aria-label="Search the wiki">
        <div class="dd" id="home-dd" hidden></div>
      </div>
      <div class="chips">${QUICK_PICKS.map((q) => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
    </section>
    <h3 class="h-sec">Sections</h3>
    <div class="sec-grid">${state.lib.sections.map(sectionCard).join('')}</div>
    <h3 class="h-sec">Recently updated</h3>
    <div class="list">${recent.map(pageRow).join('')}</div>`;
  mountSearch($('#home-q'), $('#home-dd'));
  $$('.chip').forEach((c) =>
    c.addEventListener('click', () => {
      const i = $('#home-q');
      i.value = c.dataset.q;
      i.focus();
      i.dispatchEvent(new Event('input'));
    }),
  );
  if (matchMedia('(min-width: 800px)').matches) $('#home-q').focus();
}

function pageRow(p) {
  const sec = sectionById(p.sectionId);
  const intro = p.chunks[0] && !p.chunks[0].heading ? p.chunks[0].text : p.chunks[0]?.text || '';
  return `<a class="row" href="#/p/${p.id}">
    <span class="row-title">${esc(pageName(p))}</span>
    <span class="row-sub">${esc(intro.slice(0, 140))}${intro.length > 140 ? '…' : ''}</span>
    <span class="row-meta">${esc(sec?.name || '')}${p.group ? ` › ${esc(p.group)}` : ''} · updated ${esc(ago(p.modifiedTime))}</span>
  </a>`;
}

function viewSections() {
  main.innerHTML = `<h2 class="h-page">All sections</h2><div class="sec-grid">${state.lib.sections.map(sectionCard).join('')}</div>`;
}

function viewSection(sl) {
  const sec = sectionBySlug(sl);
  if (!sec) return notFound();
  const pages = pagesIn(sec);
  const groups = [...new Set([...pages.map((p) => p.group), ...sec.files.map((f) => f.group)])];
  const body = groups
    .map((g) => {
      const ps = pages.filter((p) => p.group === g);
      const fs = sec.files.filter((f) => f.group === g);
      return `${g ? `<h3 class="h-sec">${esc(g)}</h3>` : ''}<div class="list">${ps.map(pageRow).join('')}${fs
        .map(
          (f) => `<a class="row" href="${esc(f.webViewLink)}" target="_blank" rel="noopener">
        <span class="row-title">${esc(f.name)} <span class="tag">${esc(fileKind(f))}</span></span>
        <span class="row-meta">Opens in Google Drive · updated ${esc(ago(f.modifiedTime))}</span></a>`,
        )
        .join('')}</div>`;
    })
    .join('');
  track('view_section', { section: sec.name });
  main.innerHTML = `<div class="crumbs"><a href="#/sections">Sections</a></div>
    <h2 class="h-page">${esc(sec.name)}${sec.restricted ? ' <span class="tag lock">Restricted</span>' : ''}</h2>
    <p class="muted">${esc(SECTION_BLURBS[sec.name] || '')}</p>
    ${body || '<p class="muted">No pages here yet.</p>'}`;
}

function fileKind(f) {
  const m = f.mimeType || '';
  if (m.includes('spreadsheet')) return 'Sheet';
  if (m.includes('presentation')) return 'Slides';
  if (m.includes('pdf')) return 'PDF';
  if (m.startsWith('image/')) return 'Image';
  if (m.startsWith('video/')) return 'Video';
  return 'File';
}

async function viewPage(id, anchor) {
  const p = pageById(id);
  if (!p) return notFound();
  const sec = sectionById(p.sectionId);
  track('view_page', { section: sec?.name || '', page: pageName(p), pageId: p.id, detail: anchor || '' });
  const meta = [
    p.meta.owner && `<span><b>Owner</b> ${esc(p.meta.owner)}</span>`,
    p.meta['last reviewed'] && `<span><b>Reviewed</b> ${esc(p.meta['last reviewed'])}</span>`,
    `<span><b>Updated</b> ${esc(fmtDate(p.modifiedTime))}</span>`,
  ]
    .filter(Boolean)
    .join('');
  const toc = p.toc.filter((t) => t.level === 2);
  main.innerHTML = `
    <div class="crumbs"><a href="#/sections">Sections</a> › <a href="#/s/${esc(sec.slug)}">${esc(sec.name)}</a>${p.group ? ` › ${esc(p.group)}` : ''}</div>
    <div class="page-hero" id="page-hero" hidden><img alt=""></div>
    <h2 class="h-page">${esc(pageName(p))}</h2>
    <div class="meta">${meta}</div>
    <div class="actions">
      <a class="btn red sm" href="${docEditUrl(p)}" target="_blank" rel="noopener" data-track="suggest_edit">✎ Suggest an edit</a>
      <a class="btn ghost sm" href="${esc(reportUrl(p))}" data-track="report_issue">Report an issue</a>
    </div>
    <p class="how muted small">Spot something wrong? <b>Suggest an edit</b> opens this page's Google Doc. Your change shows as a suggestion and goes live once ${esc(p.meta.owner || 'the page owner')} approves it.</p>
    <div class="page-wrap">
      ${toc.length > 2 ? `<nav class="toc"><div class="toc-h">On this page</div>${toc.map((t) => `<a href="#/p/${p.id}/${t.id}">${esc(t.text)}</a>`).join('')}</nav>` : ''}
      <article class="doc">${p.html}</article>
    </div>`;

  // Per-section "Suggest" links.
  $$('.doc h2', main).forEach((h) => {
    if (/^(in 30 seconds|the 30-second version|quick version|at a glance)/i.test(h.textContent.trim())) return;
    const t = p.toc.find((x) => x.id === h.id);
    const a = document.createElement('a');
    a.className = 'h-edit';
    a.href = docEditUrl(p, t?.gid);
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'Suggest edit';
    a.dataset.track = 'suggest_edit';
    a.dataset.detail = h.textContent.trim();
    a.title = 'Suggest a change to this section';
    h.appendChild(a);
  });
  // Internal anchor links inside the Doc.
  $$('.doc a[href^="#"]', main).forEach((a) => {
    const gid = a.getAttribute('href').slice(1).replace(/^heading=/, '');
    const t = p.toc.find((x) => x.gid === gid);
    if (t) a.setAttribute('href', `#/p/${p.id}/${t.id}`);
  });
  // Links to other wiki Docs open inside the wiki.
  $$('.doc a[href*="docs.google.com/document/d/"]', main).forEach((a) => {
    const m = a.href.match(/document\/d\/([\w-]+)/);
    if (m && pageById(m[1])) {
      a.setAttribute('href', `#/p/${m[1]}`);
      a.removeAttribute('target');
    }
  });

  state.cur = { section: sec?.name || '', page: pageName(p), pageId: p.id };
  const art = $('article.doc', main);
  const { folded } = enhance(art, { openId: anchor });
  if (folded) {
    const bar = document.createElement('div');
    bar.className = 'fold-bar';
    bar.innerHTML = '<span class="muted small">Tap a section to open it.</span><button class="btn ghost sm" id="openall">Open all</button>';
    art.prepend(bar);
    $('#openall').addEventListener('click', (e) => {
      const folds = $$('details.fold', art);
      const open = !folds.every((d) => d.open);
      folds.forEach((d) => (d.open = open));
      e.target.textContent = open ? 'Close all' : 'Open all';
    });
  }

  if (anchor) {
    const el = document.getElementById(anchor);
    if (el) {
      const fold = el.closest('details.fold');
      if (fold) fold.open = true;
      el.scrollIntoView({ block: 'start' });
      el.classList.add('flash');
    }
  }
  if (p.header) {
    try {
      const url = await imageUrl(state.settings, p.header);
      if (parseRoute().arg !== id) return;
      const hero = $('#page-hero');
      $('img', hero).src = url;
      hero.hidden = false;
      if (anchor) document.getElementById(anchor)?.scrollIntoView({ block: 'start' });
    } catch {
      /* header image is optional */
    }
  }
}

function viewSearch(q) {
  const res = q.trim() ? state.index.search(q, 200) : [];
  logSearch(q);
  const words = tokenize(q);
  const byArea = new Map();
  const seen = new Map();
  for (const r of res) {
    const k = r.item.docId || r.item.key;
    if ((seen.get(k) || 0) >= 4) continue;
    seen.set(k, (seen.get(k) || 0) + 1);
    if (!byArea.has(r.item.area)) byArea.set(r.item.area, []);
    byArea.get(r.item.area).push(r);
  }
  const areas = [...byArea.keys()];
  main.innerHTML = `
    <div class="search big inline">
      <input id="sq" type="search" value="${esc(q)}" autocomplete="off" enterkeyhint="search" aria-label="Search the wiki">
      <div class="dd" id="sq-dd" hidden></div>
    </div>
    <p class="muted">${!q.trim() ? 'Type what you\'re looking for.' : res.length ? `${[...seen.keys()].length} pages match “${esc(q)}”` : `Nothing matches “${esc(q)}” yet.`}</p>
    ${areas.length > 1 ? `<div class="chips">${areas.map((a) => `<a class="chip" href="#area-${esc(a)}" data-area="${esc(a)}">${esc(a)} · ${byArea.get(a).length}</a>`).join('')}</div>` : ''}
    ${areas
      .map(
        (a) => `<h3 class="h-sec" id="area-${esc(a)}">${esc(a)}</h3><div class="list">${byArea
          .get(a)
          .map((r) => {
            const it = r.item;
            const href = it.kind === 'file' ? esc(it.file.webViewLink) : `#/p/${it.docId}${it.anchor ? `/${it.anchor}` : ''}`;
            return `<a class="row" href="${href}"${it.kind === 'file' ? ' target="_blank" rel="noopener"' : ''}>
              <span class="row-title">${esc(it.docTitle)}${it.heading ? ` <span class="dd-sub">› ${esc(it.heading)}</span>` : ''}</span>
              ${it.text ? `<span class="row-sub">${snippet(it.text, r.hits, 220)}</span>` : ''}</a>`;
          })
          .join('')}</div>`,
      )
      .join('')}
    ${!res.length && q.trim() ? `<p><a class="btn ghost sm" href="${esc(reportUrl({ title: 'Missing topic' }, q))}">Tell us this topic is missing</a></p>` : ''}`;
  mountSearch($('#sq'), $('#sq-dd'));
  $$('.chip[data-area]').forEach((c) =>
    c.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById(`area-${c.dataset.area}`)?.scrollIntoView({ behavior: 'smooth' });
    }),
  );
  void words;
}

function viewSettings() {
  const s = state.settings;
  main.innerHTML = `<h2 class="h-page">Settings</h2>
    <div class="card">
      <p>Signed in as <b>${esc(state.user?.email || '—')}</b></p>
      <p class="muted small">${state.lib.pages.length} pages in ${state.lib.sections.length} sections · loaded ${esc(ago(new Date(state.lib.loadedAt).toISOString()))} · app v${VERSION}</p>
      <div class="actions">
        <button class="btn red sm" id="refresh">Refresh now</button>
        <button class="btn ghost sm" id="clear">Clear saved pages</button>
        <button class="btn ghost sm" id="signout">Sign out</button>
      </div>
      <p class="muted small">Missing an update? <a href="#/guide">See how to refresh</a>.</p>
    </div>
    <details class="card"><summary><b>Advanced</b> (Ivan only)</summary>
      <label>Google OAuth Client ID<input id="cid" value="${esc(s.clientId)}"></label>
      <label>Wiki folder ID<input id="rid" value="${esc(s.rootFolderId)}"></label>
      <button class="btn ghost sm" id="save">Save</button>
    </details>`;
  $('#refresh').addEventListener('click', async () => {
    toast('Refreshing…');
    await load();
    toast('Wiki is up to date');
  });
  $('#clear').addEventListener('click', async () => {
    await clearCache();
    toast('Saved pages cleared. They will download again.');
  });
  $('#signout').addEventListener('click', () => {
    G.signOut();
    sessionStorage.removeItem('kmw-user');
    state.user = null;
    state.lib = null;
    location.hash = '#/';
    render();
  });
  $('#save').addEventListener('click', () => {
    s.clientId = $('#cid').value.trim();
    s.rootFolderId = $('#rid').value.trim();
    saveSettings();
    toast('Saved');
  });
}

function viewGuide() {
  main.innerHTML = `<h2 class="h-page">How the wiki works</h2>
  <div class="doc guide">
    <h3>What it is</h3>
    <p>The Koi Market Wiki is how we do things here: koi care, the retail floor, the online desk, service, our systems, policies, and every product line with its warranty. If the answer isn't here, tell us and we'll add it.</p>
    <h3>Find anything fast</h3>
    <ul>
      <li>Start typing in the search box. Results appear as you type, grouped by section, and take you straight to the right part of the page.</li>
      <li>Typos are fine, and so are our nicknames: <i>IMS</i>, <i>front end app</i>, <i>CRM</i>.</li>
      <li>On a computer, press <b>/</b> to jump to search.</li>
    </ul>
    <h3>Put it on your phone or computer</h3>
    <ul>
      <li><b>iPhone / iPad:</b> open the wiki in Safari, tap Share, then <b>Add to Home Screen</b>.</li>
      <li><b>Android:</b> open it in Chrome, tap ⋮, then <b>Install app</b> (or Add to Home screen).</li>
      <li><b>Mac:</b> in Safari choose File › <b>Add to Dock</b>; in Chrome use the install icon in the address bar.</li>
      <li><b>Windows / Chromebook:</b> in Chrome or Edge use the install icon in the address bar.</li>
    </ul>
    <h3>Don't see an update?</h3>
    <p>You have wiki <b>v${VERSION}</b>. The number is always next to the Koi Market Wiki name at the top, so you can compare it with a teammate's.</p>
    <ul>
      <li><b>Windows / Chromebook:</b> press <b>Ctrl + Shift + R</b>.</li>
      <li><b>Mac:</b> press <b>Cmd + Shift + R</b> in Chrome, or <b>Cmd + Option + R</b> in Safari.</li>
      <li><b>Phone or tablet:</b> close the wiki completely, then open it again.</li>
      <li>A new version can take about 10 minutes to reach everyone. If yours is still old, wait and try again.</li>
    </ul>
    <h3>Improving the wiki (controlled editing)</h3>
    <p>Everyone can help keep the wiki right, but nothing changes without an owner's OK.</p>
    <ul>
      <li><b>Suggest an edit:</b> opens the page's Google Doc. Type your change there; it shows as a colored suggestion with your name on it.</li>
      <li><b>Page owners</b> review suggestions and accept or reject them. Accepted changes appear in the wiki the next time it's opened.</li>
      <li><b>Report an issue:</b> if you'd rather just flag a problem, send a quick note instead.</li>
      <li>Every change is tracked in Google's version history: who, what and when.</li>
    </ul>
    <h3>Who can do what</h3>
    <div class="table-wrap"><table>
      <tr><th>Role</th><th>Can</th></tr>
      <tr><td>Everyone</td><td>Read, search, suggest edits, report issues</td></tr>
      <tr><td>Page owner</td><td>Approve or reject suggestions; edit their section</td></tr>
      <tr><td>Admin (Ivan)</td><td>Everything, including assigning owners</td></tr>
    </table></div>
    <h3>What the wiki records</h3>
    <p>To make the wiki better, it records which pages you open, what you search for, and whether you use the app or a browser. Only Ivan can see this. It is used to find missing topics and fix pages people struggle with, never to grade anyone.</p>
    <h3>Questions</h3>
    <p>Post in ${esc(DEFAULTS.feedbackSlack)} on Slack or email ${esc(DEFAULTS.feedbackEmail)}.</p>
  </div>`;
}

function notFound() {
  main.innerHTML = `<div class="card narrow center"><h2 class="card-title">Page not found</h2><p>It may have moved or been renamed.</p><a class="btn red" href="#/">Go home</a></div>`;
}

/* ---------- boot ---------- */
main.addEventListener('click', (e) => {
  const a = e.target.closest('[data-track]');
  if (!a) return;
  track(a.dataset.track, { ...(parseRoute().name === 'page' ? state.cur : {}), detail: a.dataset.detail || '' });
});
mountSearch($('#hdr-q'), $('#hdr-dd'));
G.restoreToken();
render();
if (G.isSignedIn()) load();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
