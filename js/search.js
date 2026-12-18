// Smart search: forgiving of typos, finishes words as you type, knows team nicknames,
// and points to the exact section of a page. Runs entirely on the device.
import { SYNONYMS } from './config.js';

const STOP = new Set('a an and are as at be by for from how i in is it its of on or our the this to we what when where which who why with you your do does can my me'.split(' '));
export const tokenize = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !STOP.has(t));

function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

export class SearchIndex {
  constructor() {
    this.items = [];
    this.vocab = new Map(); // token -> count
  }

  /** item: { key, docId, area, areaId, docTitle, heading, anchor, text, kind } */
  add(item) {
    const t = new Set(tokenize(item.docTitle));
    const h = new Set(tokenize(item.heading));
    const x = tokenize(item.text);
    const tf = new Map();
    for (const w of x) tf.set(w, (tf.get(w) || 0) + 1);
    const a = new Set(tokenize(item.area));
    for (const w of [...t, ...h, ...tf.keys(), ...a]) this.vocab.set(w, (this.vocab.get(w) || 0) + 1);
    this.items.push({ ...item, _t: t, _h: h, _tf: tf, _a: a, _lc: `${item.docTitle} ${item.heading} ${item.text}`.toLowerCase() });
  }

  /** Each query word -> list of [vocabWord, weight]. */
  expand(word, isLast) {
    const out = new Map();
    const put = (w, s) => out.set(w, Math.max(out.get(w) || 0, s));
    if (this.vocab.has(word)) put(word, 1);
    if (word.length >= 2) {
      for (const v of this.vocab.keys()) {
        if (v !== word && v.startsWith(word)) put(v, isLast ? 0.8 : 0.6);
      }
    }
    if (word.length >= 4) {
      const max = word.length >= 7 ? 2 : 1;
      for (const v of this.vocab.keys()) {
        if (out.has(v)) continue;
        const d = lev(word, v, max);
        if (d <= max) put(v, d === 1 ? 0.55 : 0.4);
      }
    }
    return [...out.entries()];
  }

  search(query, limit = 40) {
    const q = String(query || '').trim().toLowerCase();
    const words = tokenize(q);
    if (!words.length) return [];

    // Nicknames: whole query or single words.
    const extra = [];
    for (const [k, vals] of Object.entries(SYNONYMS)) {
      const hit = q === k || (k.includes(' ') ? q.includes(k) : words.includes(k));
      if (hit) for (const v of vals) extra.push(...tokenize(v));
    }

    const terms = words.map((w, i) => this.expand(w, i === words.length - 1));
    const synTerms = [...new Set(extra)].filter((w) => !words.includes(w)).map((w) => this.expand(w, false).map(([v, s]) => [v, s * 0.6]));

    const scoreTerm = (it, exp) => {
      let best = 0;
      for (const [v, s] of exp) {
        let f = 0;
        if (it._t.has(v)) f = Math.max(f, 6);
        if (it._h.has(v)) f = Math.max(f, 4);
        if (it._a.has(v)) f = Math.max(f, 2);
        const tf = it._tf.get(v);
        if (tf) f = Math.max(f, 1 + Math.log2(1 + tf) * 0.6);
        if (f * s > best) best = f * s;
      }
      return best;
    };

    const results = [];
    for (const it of this.items) {
      let score = 0;
      let matched = 0;
      for (const exp of terms) {
        const s = scoreTerm(it, exp);
        if (s > 0) matched++;
        score += s;
      }
      let syn = 0;
      for (const exp of synTerms) syn = Math.max(syn, scoreTerm(it, exp));
      if (!matched && !syn) continue;
      if (matched < Math.ceil(words.length / 2) && !syn) continue;
      score += syn;
      if (matched === words.length) score *= 1.6;
      if (words.length > 1 && it._lc.includes(q)) score *= 1.8;
      if (!it.heading) score *= 1.1; // page-level hit
      if (it.kind === 'file') score *= 0.8;
      results.push({ item: it, score, hits: new Set([...terms, ...synTerms].flatMap((e) => e.map(([v]) => v)).filter((v) => it._lc.includes(v))) });
    }
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Short excerpt around the first hit, with hits wrapped in <mark>. */
export function snippet(text, hits, len = 150) {
  const t = String(text || '');
  const words = [...hits].filter((w) => w.length > 1).sort((a, b) => b.length - a.length);
  let at = -1;
  const lc = t.toLowerCase();
  for (const w of words) {
    const i = lc.search(new RegExp(`\\b${escRe(w)}`));
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  let start = Math.max(0, at - 40);
  if (start > 0) start = t.indexOf(' ', start) + 1 || start;
  let s = t.slice(start, start + len);
  if (start + len < t.length) s = s.replace(/\s+\S*$/, '') + '…';
  if (start > 0) s = '…' + s;
  return highlight(s, words);
}

export function highlight(s, words) {
  if (!words.length) return esc(s);
  const re = new RegExp(`\\b(${words.map(escRe).join('|')})`, 'gi');
  return String(s)
    .split(re)
    .map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part)))
    .join('');
}
