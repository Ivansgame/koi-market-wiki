// Usage page (owner only): who uses the wiki, what they read, what they search for, and
// what they can't find. Reads the private usage sheet with the owner's own Google access.
import * as G from './google.js';
import { USAGE_CFG } from './config.js';
import { parseCsv, toEvents } from './usage.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const DAY = 86400000;
const ui = { days: 30, hideMe: true, person: '', events: null, loadedAt: 0, error: '', loading: false };

const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 60) return `${Math.max(m, 1)} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
const count = (arr, key) => {
  const m = new Map();
  for (const x of arr) {
    const k = typeof key === 'function' ? key(x) : x[key];
    if (!k) continue;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

function bars(rows, { max = 10, link = null, empty = 'Nothing yet.' } = {}) {
  const list = rows.slice(0, max);
  if (!list.length) return `<p class="muted small">${empty}</p>`;
  const top = list[0][1] || 1;
  return `<div class="ubars">${list
    .map(([label, n, sub]) => {
      const href = link ? link(label) : '';
      const name = href ? `<a href="${esc(href)}">${esc(label)}</a>` : esc(label);
      return `<div class="ubar"><div class="ubar-l">${name}${sub ? `<small>${esc(sub)}</small>` : ''}</div><div class="ubar-t"><span style="width:${Math.max(4, (n / top) * 100)}%"></span></div><div class="ubar-n">${n}</div></div>`;
    })
    .join('')}</div>`;
}

async function loadEvents(settings) {
  ui.loading = true;
  ui.error = '';
  try {
    const csv = await G.exportSheetCsv(settings, USAGE_CFG.sheetId);
    ui.events = toEvents(parseCsv(csv));
    ui.loadedAt = Date.now();
  } catch (e) {
    ui.error = e.message === 'NOT_FOUND' ? "Couldn't open the usage sheet." : e.message;
  }
  ui.loading = false;
}

export async function viewUsage(main, ctx) {
  if (!ui.events && !ui.loading) {
    main.innerHTML = '<div class="card narrow center"><p>Loading usage…</p></div>';
    await loadEvents(ctx.settings);
  }
  draw(main, ctx);
}

function draw(main, ctx) {
  const { lib, me, pageName, sectionById } = ctx;
  if (!USAGE_CFG.url) {
    main.innerHTML = `<h2 class="h-page">Usage</h2><div class="card"><p>Usage logging isn't switched on yet: the logger's web address still needs to be added to the app.</p></div>`;
    return;
  }
  if (ui.error) {
    main.innerHTML = `<h2 class="h-page">Usage</h2><div class="card"><p class="err">${esc(ui.error)}</p><button class="btn ghost sm" id="u-retry">Try again</button></div>`;
    main.querySelector('#u-retry').onclick = async () => {
      ui.events = null;
      await viewUsage(main, ctx);
    };
    return;
  }
  const all = ui.events || [];
  const since = ui.days ? Date.now() - ui.days * DAY : 0;
  let ev = all.filter((e) => e.t >= since && (!ui.hideMe || e.email !== me.toLowerCase()));
  const people = count(ev, 'email').map(([email]) => email);
  if (ui.person) ev = ev.filter((e) => e.email === ui.person);

  const views = ev.filter((e) => e.event === 'view_page');
  const searches = ev.filter((e) => e.event === 'search');
  const misses = searches.filter((e) => e.results === 0);
  const opens = ev.filter((e) => e.event === 'open');
  const activePeople = new Set(ev.map((e) => e.email)).size;
  const sessions = new Set(ev.map((e) => e.session).filter(Boolean)).size;
  const nameOf = new Map(all.map((e) => [e.email, e.name]));

  // People table
  const byPerson = people.map((email) => {
    const mine = all.filter((e) => e.email === email && e.t >= since);
    const last = Math.max(...mine.map((e) => e.t));
    const days = new Set(mine.map((e) => new Date(e.t).toDateString())).size;
    const lastDev = mine.sort((a, b) => b.t - a.t)[0];
    return {
      email,
      name: nameOf.get(email) || email,
      last,
      days,
      views: mine.filter((e) => e.event === 'view_page').length,
      searches: mine.filter((e) => e.event === 'search').length,
      device: lastDev?.device || '',
      installed: mine.some((e) => e.mode === 'Installed app'),
    };
  });

  // Pages never opened in this period
  const viewedIds = new Set(views.map((e) => e.pageId));
  const unread = lib.pages.filter((p) => !viewedIds.has(p.id));

  // Activity by day
  const nDays = Math.min(ui.days || 90, 90);
  const dayKeys = Array.from({ length: nDays }, (_, i) => new Date(Date.now() - (nDays - 1 - i) * DAY).toDateString());
  const perDay = new Map(dayKeys.map((k) => [k, { people: new Set(), n: 0 }]));
  for (const e of ev) {
    const d = perDay.get(new Date(e.t).toDateString());
    if (d) {
      d.people.add(e.email);
      if (e.event === 'view_page') d.n++;
    }
  }
  const peakDay = Math.max(1, ...[...perDay.values()].map((d) => d.n));

  const suggest = ev.filter((e) => e.event === 'suggest_edit' || e.event === 'report_issue');
  const pageLink = (title) => {
    const v = views.find((e) => e.page === title);
    return v?.pageId ? `#/p/${v.pageId}` : '';
  };

  main.innerHTML = `
  <h2 class="h-page">Usage</h2>
  <div class="ubar-ctl">
    <div class="seg">${[7, 30, 90, 0].map((d) => `<button class="${ui.days === d ? 'on' : ''}" data-days="${d}">${d ? `${d} days` : 'All time'}</button>`).join('')}</div>
    <select id="u-person"><option value="">Everyone</option>${people.map((e) => `<option value="${esc(e)}"${ui.person === e ? ' selected' : ''}>${esc(nameOf.get(e) || e)}</option>`).join('')}</select>
    <label class="chk"><input type="checkbox" id="u-me"${ui.hideMe ? ' checked' : ''}> Hide my own use</label>
    <button class="btn ghost sm" id="u-refresh">Refresh</button>
    <span class="muted small">${all.length} events logged · updated ${ago(ui.loadedAt)}</span>
  </div>

  <div class="kpis">
    <div class="kpi"><b>${activePeople}</b><span>people used it</span></div>
    <div class="kpi"><b>${sessions}</b><span>visits</span></div>
    <div class="kpi"><b>${views.length}</b><span>pages opened</span></div>
    <div class="kpi"><b>${searches.length}</b><span>searches</span></div>
    <div class="kpi ${misses.length ? 'warn' : ''}"><b>${searches.length ? Math.round((misses.length / searches.length) * 100) : 0}%</b><span>searches found nothing</span></div>
    <div class="kpi"><b>${byPerson.filter((p) => p.installed).length}</b><span>use the installed app</span></div>
  </div>

  <div class="card"><h3 class="u-h">Pages opened per day</h3>
    <div class="uday">${dayKeys
      .map((k) => {
        const d = perDay.get(k);
        return `<div class="uday-c" title="${esc(fmtDay(new Date(k)))}: ${d.n} pages, ${d.people.size} people"><span style="height:${(d.n / peakDay) * 100}%"></span></div>`;
      })
      .join('')}</div>
    <div class="uday-x"><span>${esc(fmtDay(new Date(dayKeys[0])))}</span><span>today</span></div>
  </div>

  <div class="ugrid">
    <div class="card"><h3 class="u-h">Most-read pages</h3>${bars(count(views, 'page'), { link: pageLink, empty: 'No pages opened yet.' })}</div>
    <div class="card"><h3 class="u-h">Sections</h3>${bars(count(views, 'section'), { empty: 'No pages opened yet.' })}</div>
    <div class="card"><h3 class="u-h">Top searches</h3>${bars(count(searches, 'detail'), { link: (q) => `#/search?q=${encodeURIComponent(q)}`, empty: 'No searches yet.' })}</div>
    <div class="card"><h3 class="u-h">Searches that found nothing <small class="muted">content to add</small></h3>${bars(count(misses, 'detail'), { empty: 'Every search found something.' })}</div>
    <div class="card"><h3 class="u-h">Suggest edit / report issue</h3>${bars(count(suggest, (e) => `${e.page || '—'} (${e.event === 'suggest_edit' ? 'edit' : 'issue'})`), { empty: 'No suggestions or reports yet.' })}</div>
    <div class="card"><h3 class="u-h">Devices</h3>${bars(count(opens.length ? opens : ev, 'device'))}<h3 class="u-h" style="margin-top:14px">App or browser</h3>${bars(count(opens.length ? opens : ev, 'mode'))}</div>
  </div>

  <div class="card"><h3 class="u-h">Who's using it</h3>
    <div class="table-wrap"><table class="utable"><tr><th>Person</th><th>Last seen</th><th>Days active</th><th>Pages</th><th>Searches</th><th>Device</th></tr>
    ${byPerson
      .sort((a, b) => b.last - a.last)
      .map((p) => `<tr><td><a href="#" data-person="${esc(p.email)}">${esc(p.name)}</a>${p.installed ? ' <span class="tag">app</span>' : ''}</td><td>${esc(ago(p.last))}</td><td>${p.days}</td><td>${p.views}</td><td>${p.searches}</td><td>${esc(p.device)}</td></tr>`)
      .join('') || '<tr><td colspan="6" class="muted">Nobody yet in this period.</td></tr>'}
    </table></div>
    <p class="muted small">Not on the list: anyone who hasn't opened the wiki in this period.</p>
  </div>

  <div class="card"><h3 class="u-h">Pages nobody opened <small class="muted">${unread.length} of ${lib.pages.length}</small></h3>
    <div class="unread">${unread
      .map((p) => `<a href="#/p/${p.id}">${esc(pageName(p))} <small>${esc(sectionById(p.sectionId)?.name || '')}</small></a>`)
      .join('') || '<p class="muted small">Every page was opened at least once.</p>'}</div>
  </div>`;

  main.querySelectorAll('[data-days]').forEach((b) => (b.onclick = () => ((ui.days = Number(b.dataset.days)), draw(main, ctx))));
  main.querySelector('#u-person').onchange = (e) => ((ui.person = e.target.value), draw(main, ctx));
  main.querySelector('#u-me').onchange = (e) => ((ui.hideMe = e.target.checked), draw(main, ctx));
  main.querySelectorAll('[data-person]').forEach(
    (a) =>
      (a.onclick = (e) => {
        e.preventDefault();
        ui.person = a.dataset.person;
        draw(main, ctx);
        window.scrollTo(0, 0);
      }),
  );
  main.querySelector('#u-refresh').onclick = async () => {
    await loadEvents(ctx.settings);
    draw(main, ctx);
  };
}
