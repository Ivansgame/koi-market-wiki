// Turns a Google Doc's HTML export into clean wiki HTML, a table of contents and search chunks.

const ALLOWED = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'A', 'IMG', 'BR', 'HR', 'SUP', 'SUB', 'STRONG', 'EM', 'B', 'I', 'U', 'S', 'CODE', 'BLOCKQUOTE']);
const DROP = new Set(['STYLE', 'SCRIPT', 'META', 'TITLE', 'HEAD', 'LINK']);

export const slug = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/** Read the export's <style> block: which classes mean bold, italic, underline, strikethrough. */
function classStyles(doc) {
  const map = {};
  const css = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n');
  for (const m of css.matchAll(/\.([a-z0-9_-]+)\{([^}]*)\}/gi)) {
    const body = m[2];
    const st = {};
    if (/font-weight:\s*(700|bold)/.test(body)) st.b = true;
    if (/font-style:\s*italic/.test(body)) st.i = true;
    if (/text-decoration:[^;]*underline/.test(body)) st.u = true;
    if (/text-decoration:[^;]*line-through/.test(body)) st.s = true;
    if (/margin-left:\s*([0-9.]+)pt/.test(body)) st.indent = Number(RegExp.$1);
    map[m[1]] = st;
  }
  return map;
}

function realHref(href) {
  try {
    const u = new URL(href);
    if (/(^|\.)google\.com$/.test(u.hostname) && u.pathname === '/url' && u.searchParams.get('q')) return u.searchParams.get('q');
    return href;
  } catch {
    return href.startsWith('#') ? href : '';
  }
}

/**
 * @returns {{title, meta, html, toc, chunks, text}}
 */
export function parseDoc(rawHtml, file) {
  const src = new DOMParser().parseFromString(rawHtml, 'text/html');
  const styles = classStyles(src);
  const out = document.implementation.createHTMLDocument('');
  const root = out.createElement('div');

  const styleOf = (el) => {
    const st = {};
    for (const c of el.classList || []) Object.assign(st, styles[c] || {});
    const inline = el.getAttribute?.('style') || '';
    if (/font-weight:\s*(700|bold)/.test(inline)) st.b = true;
    if (/font-style:\s*italic/.test(inline)) st.i = true;
    return st;
  };

  function convert(node, inHeading = false) {
    if (node.nodeType === 3) return out.createTextNode(node.nodeValue.replace(/\u00a0/g, ' '));
    if (node.nodeType !== 1 || DROP.has(node.tagName)) return null;
    const tag = node.tagName;
    const kids = () => {
      const frag = out.createDocumentFragment();
      for (const c of node.childNodes) {
        const k = convert(c, inHeading || /^H[1-6]$/.test(tag));
        if (k) frag.appendChild(k);
      }
      return frag;
    };
    if (tag === 'SPAN' || !ALLOWED.has(tag)) {
      let frag = kids();
      if (tag === 'SPAN' && !inHeading) {
        const st = styleOf(node);
        for (const [flag, t] of [['s', 'S'], ['u', 'U'], ['i', 'EM'], ['b', 'STRONG']]) {
          if (st[flag] && frag.textContent.trim()) {
            const w = out.createElement(t);
            w.appendChild(frag);
            frag = w;
          }
        }
      }
      return frag;
    }
    const el = out.createElement(tag === 'B' ? 'STRONG' : tag === 'I' ? 'EM' : tag);
    if (tag === 'A') {
      const href = realHref(node.getAttribute('href') || '');
      if (!href || /^javascript:/i.test(href)) return kids();
      el.setAttribute('href', href);
      if (!href.startsWith('#')) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener');
      }
    }
    if (tag === 'IMG') {
      const s = node.getAttribute('src') || '';
      if (!/^https:\/\//.test(s) && !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(s)) return null;
      el.setAttribute('src', s);
      el.setAttribute('alt', node.getAttribute('alt') || '');
      el.setAttribute('loading', 'lazy');
      return el;
    }
    if (/^H[1-6]$/.test(tag) && node.id) el.dataset.gid = node.id; // Google's heading id, used for "Suggest an edit"
    if ((tag === 'TD' || tag === 'TH') && node.getAttribute('colspan')) el.setAttribute('colspan', node.getAttribute('colspan'));
    if ((tag === 'TD' || tag === 'TH') && node.getAttribute('rowspan')) el.setAttribute('rowspan', node.getAttribute('rowspan'));
    if (tag === 'UL' || tag === 'OL') {
      const lvl = [...node.classList].map((c) => c.match(/-(\d+)$/)).find(Boolean);
      if (lvl && Number(lvl[1]) > 0) el.className = `lvl-${Math.min(Number(lvl[1]), 4)}`;
      if (tag === 'OL' && node.getAttribute('start')) el.setAttribute('start', node.getAttribute('start'));
    }
    el.appendChild(kids());
    return el;
  }

  for (const c of src.body.childNodes) {
    const k = convert(c);
    if (k) root.appendChild(k);
  }

  // Drop empty paragraphs and headings.
  root.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li').forEach((el) => {
    if (!el.textContent.trim() && !el.querySelector('img')) el.remove();
  });
  // Merge lists Google splits into one list per item.
  root.querySelectorAll('ul + ul, ol + ol').forEach((el) => {
    const prev = el.previousElementSibling;
    if (prev && prev.tagName === el.tagName && prev.className === el.className) {
      while (el.firstChild) prev.appendChild(el.firstChild);
      el.remove();
    }
  });

  // Title: the first H1 (or Google's "Title" paragraph), else the file name.
  let title = file.name;
  const h1 = root.querySelector('h1');
  if (h1) {
    title = h1.textContent.trim() || title;
    h1.remove();
  }

  // Meta line: "Owner: X · Last reviewed: Y · Source: Z"
  const meta = {};
  const first = [...root.children].slice(0, 3).find((el) => /owner:\s/i.test(el.textContent));
  if (first) {
    for (const part of first.textContent.split(/[·|]/)) {
      const m = part.match(/^\s*([A-Za-z ]+):\s*(.+?)\s*$/);
      if (m) meta[m[1].trim().toLowerCase()] = m[2];
    }
    first.remove();
  }

  // Ids for headings + table of contents.
  const toc = [];
  const used = new Set();
  root.querySelectorAll('h2,h3').forEach((h) => {
    let id = slug(h.textContent) || 'section';
    while (used.has(id)) id += '-x';
    used.add(id);
    h.id = id;
    toc.push({ id, text: h.textContent.trim(), level: Number(h.tagName[1]), gid: h.dataset.gid || '' });
  });

  // Wrap wide tables so they scroll on phones.
  root.querySelectorAll('table').forEach((t) => {
    const w = out.createElement('div');
    w.className = 'table-wrap';
    t.replaceWith(w);
    w.appendChild(t);
  });

  // Search chunks: the intro, then one per H2/H3 section. Work on a copy with spaces between
  // list items and cells so words don't run together.
  const spaced = root.cloneNode(true);
  spaced.querySelectorAll('li,p,td,th,br,h4,h5,h6').forEach((el) => el.after(out.createTextNode(' ')));
  const chunks = [];
  let cur = { anchor: '', heading: '', text: '' };
  for (const el of spaced.children) {
    if (/^H[23]$/.test(el.tagName)) {
      if (cur.text.trim() || cur.heading) chunks.push(cur);
      cur = { anchor: el.id, heading: el.textContent.trim(), text: '' };
    } else {
      cur.text += ' ' + el.textContent;
    }
  }
  if (cur.text.trim() || cur.heading) chunks.push(cur);
  chunks.forEach((c) => (c.text = c.text.replace(/\s+/g, ' ').trim()));

  return { title, meta, html: root.innerHTML, toc, chunks };
}

/** "05 Service" -> { num: '05', name: 'Service' } */
export function splitFolderName(name) {
  const m = String(name).match(/^(\d+)\s+(.*)$/);
  return m ? { num: m[1], name: m[2] } : { num: '', name: String(name) };
}

/** "Systems: HubSpot" in Systems -> "HubSpot" */
export function shortTitle(title, sectionName) {
  const pre = `${sectionName}:`;
  return title.toLowerCase().startsWith(pre.toLowerCase()) ? title.slice(pre.length).trim() : title;
}
