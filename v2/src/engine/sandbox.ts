/**
 * Runs code Claude wrote for an Exact rule or a Branch, walled off in a worker: no
 * page, no network, no storage, and a time limit. The code gets the block's inputs
 * as plain data and a small library of audit helpers, and returns the output.
 */

const LIB = String.raw`
const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim(); if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s.replace(/^[^\d(-]+/, ''));
  const c = s.replace(/[()\s$€£¥,%]/g, '').replace(/^-/, '').replace(/^[A-Z]{3}/i, '');
  if (!/^\d*\.?\d+$/.test(c)) return null;
  const n = Number(c); return Number.isFinite(n) ? (neg ? -n : n) : null;
};
const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const date = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 86400000)); return d.toISOString().slice(0, 10); }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0'); }
  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/); if (m && MONTHS.includes(m[1].toLowerCase())) return m[3] + '-' + String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0') + '-' + m[2].padStart(2, '0');
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})$/); if (m && MONTHS.includes(m[2].toLowerCase())) return m[3] + '-' + String(MONTHS.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0') + '-' + m[1].padStart(2, '0');
  const d = new Date(s); return isNaN(d) ? null : d.toISOString().slice(0, 10);
};
const round = (n, d = 2) => n == null ? null : Math.round((n + Number.EPSILON) * 10 ** d) / 10 ** d;
const sum = (arr, key) => arr.reduce((t, x) => t + (num(key ? (typeof key === 'function' ? key(x) : x[key]) : x) || 0), 0);
const groupBy = (arr, key) => arr.reduce((m, x) => { const k = typeof key === 'function' ? key(x) : x[key]; (m[k] = m[k] || []).push(x); return m; }, {});
const daysBetween = (a, b) => { const x = date(a), y = date(b); return x && y ? Math.round((Date.parse(y) - Date.parse(x)) / 86400000) : null; };
const rng = (seed) => { let a = (Number(seed) || 0) >>> 0 || 1; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
const randomSample = (rows, n, seed = 1) => { const r = rng(seed); const idx = rows.map((_, i) => i); for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; } return idx.slice(0, Math.min(n, rows.length)).sort((a, b) => a - b).map((i) => rows[i]); };
const systematicSample = (rows, n, seed = 1) => { if (!n || !rows.length) return []; const k = rows.length / n; const start = rng(seed)() * k; const out = []; for (let i = 0; i < n; i++) { const j = Math.floor(start + i * k); if (j < rows.length) out.push(rows[j]); } return out; };
const musSample = (rows, amountKey, n, seed = 1) => {
  const amt = (x) => Math.abs(num(typeof amountKey === 'function' ? amountKey(x) : x[amountKey]) || 0);
  const total = rows.reduce((t, x) => t + amt(x), 0); if (!n || !total) return [];
  const interval = total / n; let hit = rng(seed)() * interval; let cum = 0; const out = [];
  for (const x of rows) { const a = amt(x); const start = cum; cum += a; let hits = 0; while (hit < cum && hit >= start) { hits++; hit += interval; } if (hits) out.push(Object.assign({}, x, { _hits: hits, _interval: round(interval, 2) })); }
  return out;
};
// Smallest n where finding no more than the expected deviations still gives the confidence that the rate is below tolerable (Poisson)
const attributeSampleSize = ({ confidence = 0.95, tolerable = 0.05, expected = 0 } = {}) => {
  const fact = (k) => { let f = 1; for (let i = 2; i <= k; i++) f *= i; return f; };
  for (let n = 1; n < 5000; n++) { const k = Math.ceil(n * expected); const lam = n * tolerable; let p = 0; for (let i = 0; i <= k; i++) p += Math.exp(-lam) * lam ** i / fact(i); if (p <= 1 - confidence) return n; }
  return 5000;
};
// Monetary unit sample size: population × reliability factor ÷ (tolerable − expected × expansion factor)
const musSampleSize = ({ population, tolerable, expected = 0, confidence = 0.95 }) => {
  const R = { 0.8: 1.61, 0.85: 1.9, 0.9: 2.31, 0.95: 3.0, 0.975: 3.69, 0.99: 4.61 }[confidence] || -Math.log(1 - confidence);
  const E = { 0.8: 1.2, 0.85: 1.3, 0.9: 1.4, 0.95: 1.6, 0.975: 1.7, 0.99: 1.9 }[confidence] || 1.6;
  const d = tolerable - expected * E; return d > 0 ? Math.ceil(Math.abs(population) * R / d) : null;
};
const normalize = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
const similar = (a, b) => { a = normalize(a); b = normalize(b); if (!a && !b) return 1; if (!a || !b) return 0; const m = a.length, n = b.length; const d = Array.from({ length: m + 1 }, (_, i) => [i]); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1)); return 1 - d[m][n] / Math.max(m, n); };
// Ways a value may be printed: 1284.5 → "1,284.50", "1284.50", "$1,284.50"; a date → "2026-03-04", "March 4, 2026", "04/03/2026"…
const variants = (v) => {
  const out = new Set(); const s = String(v == null ? '' : v).trim(); if (!s) return [];
  out.add(s); const n = num(s);
  if (n != null) { const a = Math.abs(n); for (const f of [a.toFixed(2), a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), a.toLocaleString('en-US'), String(a)]) out.add(f); }
  const d = date(s);
  if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) { const [y, m, dd] = d.split('-').map(Number); const L = ['January','February','March','April','May','June','July','August','September','October','November','December'][m - 1]; for (const f of [d, L + ' ' + dd + ', ' + y, L.slice(0, 3) + ' ' + dd + ', ' + y, dd + ' ' + L + ' ' + y, String(m).padStart(2, '0') + '/' + String(dd).padStart(2, '0') + '/' + y, String(dd).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + y, m + '/' + dd + '/' + y]) out.add(f); }
  return [...out];
};
// Finds a value in a document's text; returns { page, text, near } or null
const findInText = (text, value) => {
  const t = String(text || ''); let page = 1; const pages = [];
  for (const part of t.split(/--- page (\d+) ---/)) { if (/^\d+$/.test(part)) { page = Number(part); continue; } pages.push({ page, text: part }); }
  for (const v of variants(value)) { const re = new RegExp('(^|[^0-9A-Za-z])' + v.replace(/[.*+?^${'$'}{}()|[\]\\]/g, '\\$&') + '(?![0-9])', 'i');
    for (const p of pages) { const m = p.text.match(re); if (m) { const at = m.index + m[1].length; const line = p.text.slice(p.text.lastIndexOf('\n', at) + 1, (p.text.indexOf('\n', at) + 1 || p.text.length + 1) - 1); return { page: p.page, text: p.text.substr(at, v.length), near: line.trim().slice(0, 120) }; } } }
  return null;
};
const lib = { num, date, round, sum, groupBy, daysBetween, rng, randomSample, systematicSample, musSample, attributeSampleSize, musSampleSize, normalize, similar, variants, findInText };
`

const WORKER = `
"use strict";
for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'Worker']) {
  try { Object.defineProperty(self, k, { value: undefined, configurable: false, writable: false }); } catch (e) { try { self[k] = undefined; } catch (e2) {} }
}
${LIB}
self.onmessage = (e) => {
  const { code, input } = e.data;
  try {
    const fn = new Function('input', 'lib', '"use strict";\\n' + code);
    const out = fn(input, lib);
    Promise.resolve(out).then((v) => self.postMessage({ ok: true, value: JSON.parse(JSON.stringify(v === undefined ? null : v)) }), (err) => self.postMessage({ ok: false, error: String(err && err.message || err) }));
  } catch (err) {
    self.postMessage({ ok: false, error: String(err && err.message || err) + (err && err.stack ? '\\n' + String(err.stack).split('\\n').slice(0, 3).join('\\n') : '') });
  }
};`

/** The helper names and what they do, for the prompt that asks Claude to write code */
export const LIB_DOC = `lib.num(v) → number from "$1,284.50" / "(300)" / 12, or null
lib.date(v) → "YYYY-MM-DD" from most date formats (and Excel serials), or null
lib.round(n, d=2); lib.sum(rows, key|fn); lib.groupBy(rows, key|fn) → {k: rows}; lib.daysBetween(a, b)
lib.rng(seed) → () => random in [0,1), repeatable for the same seed
lib.randomSample(rows, n, seed); lib.systematicSample(rows, n, seed); lib.musSample(rows, amountKey|fn, n, seed) (rows get _hits, _interval)
lib.attributeSampleSize({confidence, tolerable, expected}) (rates as fractions, Poisson); lib.musSampleSize({population, tolerable, expected, confidence})
lib.normalize(s); lib.similar(a, b) → 0..1; lib.variants(v) → ways the value may be printed
lib.findInText(fileText, value) → {page, text, near} or null (looks for any printed variant)`

let workerUrl: string | undefined

export class CodeError extends Error {}

/** Runs code in its own worker, so items running side by side don’t interfere and a runaway one can be stopped */
export function runCode(code: string, input: unknown, timeoutMs = 15000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let w: Worker
    try {
      workerUrl ??= URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }))
      w = new Worker(workerUrl)
    } catch (e) {
      reject(new CodeError(`The code couldn’t be started: ${(e as Error).message}`))
      return
    }
    const done = () => { clearTimeout(timer); w.terminate() }
    const timer = setTimeout(() => {
      done()
      reject(new CodeError(`The calculation took longer than ${Math.round(timeoutMs / 1000)} seconds and was stopped.`))
    }, timeoutMs)
    w.onmessage = (e: MessageEvent) => {
      done()
      const d = e.data as { ok: boolean; value?: unknown; error?: string }
      if (d.ok) resolve(d.value)
      else reject(new CodeError(d.error ?? 'The code failed.'))
    }
    w.onerror = (e) => {
      e.preventDefault?.()
      done()
      reject(new CodeError(e.message || 'The code failed.'))
    }
    w.postMessage({ code, input })
  })
}
