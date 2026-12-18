// Makes pages visual. Runs on the rendered page, so it works on every Doc without rewriting it.
//
// What page owners can type in a Google Doc (each on its own line):
//   FLOW: Title                 starts a flowchart; every following line is a step
//   Step text                   a box
//   Question? → Yes: x | No: y  a decision with its outcomes (→ or -> both work)
//   END FLOW                    ends the flowchart
//   PHOTO: what to shoot        a "photo needed" placeholder until a real photo replaces it
//   VIDEO: https://…            a YouTube or Google Drive video, played in the page
//   Heading 2 "In 30 seconds"   the short version, shown as a highlighted box at the top
//
// Automatic, no typing needed:
//   numbered lists  -> numbered step cards joined by a line
//   "Never…", "Do not…", "Warning…" -> red callout;  "Always…" -> green;  bold "Label:" paragraph -> note
//   long pages      -> each section folds open/closed, with "Open all"

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const txt = (el) => el.textContent.replace(/\s+/g, ' ').trim();

const ICON = {
  camera: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M4 12.5l5 5L20 6.5"/></svg>',
  info: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
};

/* ---------- flowcharts ---------- */
function parseFlowLine(line) {
  const parts = line.split(/\s*(?:→|->)\s*/);
  const head = parts.shift().trim();
  if (!parts.length) return { kind: /\?$/.test(head) ? 'decision' : 'step', text: head, branches: [] };
  const branches = parts
    .join(' → ')
    .split(/\s*\|\s*/)
    .map((b) => {
      const m = b.match(/^([^:]{1,24}):\s*(.+)$/);
      return m ? { label: m[1].trim(), text: m[2].trim() } : { label: '', text: b.trim() };
    })
    .filter((b) => b.text);
  return { kind: 'decision', text: head, branches };
}

function flowHtml(title, lines) {
  const nodes = lines.map(parseFlowLine);
  let stepNo = 0;
  return `<figure class="flow" aria-label="Flowchart: ${esc(title)}">
    ${title ? `<figcaption class="flow-title">${esc(title)}</figcaption>` : ''}
    <ol class="flow-list">${nodes
      .map((n, i) => {
        const last = i === nodes.length - 1;
        if (n.kind === 'decision') {
          return `<li class="fnode decision"><div class="fbox"><span class="fq">?</span>${esc(n.text)}</div>${
            n.branches.length
              ? `<div class="fbranches">${n.branches
                  .map((b) => {
                    const tone = /^(yes|ok|covered|in range|go)\b/i.test(b.label) ? 'yes' : /^(no|not|stop|out)\b/i.test(b.label) ? 'no' : '';
                    return `<div class="fbranch ${tone}">${b.label ? `<b>${esc(b.label)}</b>` : ''}<span>${esc(b.text)}</span></div>`;
                  })
                  .join('')}</div>`
              : ''
          }${last ? '' : '<div class="farrow" aria-hidden="true"></div>'}</li>`;
        }
        return `<li class="fnode"><div class="fbox"><span class="fnum">${++stepNo}</span>${esc(n.text)}</div>${last ? '' : '<div class="farrow" aria-hidden="true"></div>'}</li>`;
      })
      .join('')}</ol></figure>`;
}

function buildFlows(root) {
  const blocks = [...root.children];
  for (let i = 0; i < blocks.length; i++) {
    const el = blocks[i];
    const m = txt(el).match(/^FLOW\s*:\s*(.*)$/i);
    if (!m || el.tagName !== 'P') continue;
    const lines = [];
    const used = [el];
    let j = i + 1;
    for (; j < blocks.length; j++) {
      const b = blocks[j];
      const t = txt(b);
      used.push(b);
      if (/^END\s*FLOW$/i.test(t)) break;
      if (/^H[1-6]$/.test(b.tagName)) {
        used.pop();
        break;
      }
      if (b.tagName === 'UL' || b.tagName === 'OL') [...b.querySelectorAll('li')].forEach((li) => lines.push(txt(li)));
      else if (t) lines.push(t);
    }
    if (!lines.length) continue;
    const wrap = document.createElement('div');
    wrap.innerHTML = flowHtml(m[1].trim(), lines);
    el.replaceWith(wrap.firstElementChild);
    used.slice(1).forEach((u) => u.remove());
    i = j;
  }
}

/* ---------- photo placeholders and videos ---------- */
function videoEmbed(url) {
  let m = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{6,})/);
  if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  m = url.match(/drive\.google\.com\/file\/d\/([\w-]+)/);
  if (m) return `https://drive.google.com/file/d/${m[1]}/preview`;
  return '';
}

function buildMedia(root) {
  root.querySelectorAll('p').forEach((p) => {
    const t = txt(p);
    let m = t.match(/^PHOTO\s*:\s*(.+)$/i);
    if (m) {
      const fig = document.createElement('figure');
      fig.className = 'photo-needed';
      fig.innerHTML = `${ICON.camera}<div><b>Photo needed</b><span>${esc(m[1])}</span><small>Take it on your phone and add it to this page with Suggest an edit.</small></div>`;
      p.replaceWith(fig);
      return;
    }
    m = t.match(/^VIDEO\s*:\s*(.*)$/i);
    if (m) {
      const a = p.querySelector('a[href]');
      const url = a?.href || m[1].trim();
      const src = videoEmbed(url);
      const fig = document.createElement('figure');
      fig.className = 'video';
      fig.innerHTML = src
        ? `<div class="video-frame"><iframe src="${esc(src)}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen loading="lazy" title="Video"></iframe></div>`
        : `<a class="btn ghost sm" href="${esc(url)}" target="_blank" rel="noopener">▶ Watch the video</a>`;
      p.replaceWith(fig);
    }
  });
  // Pictures pasted into the Doc: make them a tap-to-enlarge figure.
  root.querySelectorAll('p > img').forEach((img) => {
    const p = img.parentElement;
    if (txt(p)) return;
    p.classList.add('pic');
    img.title = 'Tap to enlarge';
    img.addEventListener('click', () => {
      const box = document.createElement('div');
      box.className = 'lightbox';
      box.innerHTML = '<button class="lb-close" aria-label="Close">×</button>';
      const big = document.createElement('img');
      big.src = img.src;
      big.alt = img.alt || '';
      box.appendChild(big);
      const close = () => box.remove();
      box.addEventListener('click', (e) => { if (e.target !== big) close(); });
      document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
      document.body.appendChild(box);
    });
  });
}

/* ---------- step cards ---------- */
function buildSteps(root) {
  root.querySelectorAll('ol').forEach((ol) => {
    if (ol.closest('.flow, td, th') || ol.querySelectorAll(':scope > li').length < 2) return;
    ol.classList.add('steps');
    ol.querySelectorAll(':scope > li').forEach((li) => {
      const first = li.firstElementChild;
      if (first && first.tagName === 'STRONG' && li.firstChild === first) {
        first.classList.add('step-title');
        first.textContent = first.textContent.replace(/[.:]\s*$/, '');
      }
    });
  });
}

/* ---------- callouts ---------- */
function buildCallouts(root) {
  root.querySelectorAll('p').forEach((p) => {
    if (p.closest('td, th, .flow, .quick')) return;
    const t = txt(p);
    let kind = '';
    if (/^(never|do not|don['’]t|warning|caution|danger|stop)\b/i.test(t)) kind = 'red';
    else if (/^(always|must)\b/i.test(t)) kind = 'green';
    else if (p.firstElementChild?.tagName === 'STRONG' && p.firstChild === p.firstElementChild && /:\s*$/.test(p.firstElementChild.textContent)) {
      kind = /void|not covered|never|hold|warning/i.test(p.firstElementChild.textContent) ? 'red' : 'note';
    }
    if (!kind) return;
    p.classList.add('callout', kind);
    p.insertAdjacentHTML('afterbegin', `<span class="ci">${kind === 'red' ? ICON.stop : kind === 'green' ? ICON.check : ICON.info}</span>`);
  });
  root.querySelectorAll('li').forEach((li) => {
    if (li.closest('.flow, td, .quick')) return;
    if (/^(never|do not|don['’]t)\b/i.test(txt(li))) li.classList.add('li-never');
  });
}

/* ---------- "In 30 seconds" box ---------- */
function buildQuick(root) {
  const h = [...root.querySelectorAll('h2')].find((x) => /^(in 30 seconds|the 30-second version|quick version|at a glance)/i.test(txt(x)));
  if (!h) return;
  const box = document.createElement('section');
  box.className = 'quick';
  box.id = h.id;
  const label = document.createElement('div');
  label.className = 'quick-h';
  label.innerHTML = `${ICON.bolt}<span>${esc(txt(h))}</span>`;
  box.appendChild(label);
  let n = h.nextElementSibling;
  while (n && n.tagName !== 'H2') {
    const next = n.nextElementSibling;
    box.appendChild(n);
    n = next;
  }
  h.replaceWith(box);
}

/* ---------- fold long pages into sections ---------- */
function buildFolds(root, openId) {
  const h2s = [...root.querySelectorAll(':scope > h2')];
  if (h2s.length < 4) return null;
  for (const h of h2s) {
    const det = document.createElement('details');
    det.className = 'fold';
    det.id = h.id;
    h.removeAttribute('id');
    h.before(det);
    const sum = document.createElement('summary');
    const body = document.createElement('div');
    body.className = 'fold-body';
    det.appendChild(sum);
    det.appendChild(body);
    sum.appendChild(h);
    let n = det.nextElementSibling;
    while (n && !(n.tagName === 'H2' || n.classList?.contains('fold'))) {
      const next = n.nextElementSibling;
      body.appendChild(n);
      n = next;
    }
    // Sections with a flowchart or a picture start open; so does the one being linked to.
    if (body.querySelector('.flow, p.pic') || det.id === openId) det.open = true;
  }
  return h2s.length;
}

export function enhance(root, { openId = '' } = {}) {
  buildMedia(root);
  buildFlows(root);
  buildQuick(root);
  buildSteps(root);
  buildCallouts(root);
  const folded = buildFolds(root, openId);
  return { folded: !!folded };
}
