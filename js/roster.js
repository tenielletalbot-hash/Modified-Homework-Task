// The class list (names ↔ codes) lives ONLY in this browser and in files the teacher downloads.
// Nothing in this file talks to the server.

const STORE = 'pdfhw.roster.v1';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L look-alikes

export function normCode(c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
export function fmtCode(c) { const n = normCode(c); return n.length === 7 ? n.slice(0, 4) + '-' + n.slice(4) : n; }
export function isCode(c) { return new RegExp('^[' + ALPHABET + ']{7}$').test(normCode(c)); }

export function newCode(taken = new Set()) {
  for (;;) {
    const bytes = new Uint8Array(7);
    crypto.getRandomValues(bytes);
    // 248 = 8 × 31, so values ≥ 248 are rejected to keep every letter equally likely
    let s = '';
    for (const b of bytes) { if (b >= 248) { s = null; break; } s += ALPHABET[b % 31]; }
    if (s && !taken.has(s)) return s;
  }
}

/** Roster: [{ id, name, className, codes: [current, ...older] }] */
export function loadRoster() {
  try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch (e) { return []; }
}
export function saveRoster(r) {
  try { localStorage.setItem(STORE, JSON.stringify(r)); } catch (e) {}
}
export function clearRoster() {
  try { localStorage.removeItem(STORE); } catch (e) {}
}

/** Map from every code (current and old) to its roster entry. */
export function codeMap(roster) {
  const m = new Map();
  roster.forEach((s) => s.codes.forEach((c) => m.set(normCode(c), s)));
  return m;
}

/* ---------- CSV file (the teacher's backup / transfer copy) ---------- */

export function rosterToCsv(roster) {
  const esc = (v) => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lines = [['Name', 'Class', 'Code', 'Old codes'].join(',')];
  [...roster].sort(byClassName).forEach((s) => lines.push([s.name, s.className, fmtCode(s.codes[0]), s.codes.slice(1).map(fmtCode).join(' ')].map(esc).join(',')));
  return '﻿' + lines.join('\n');
}

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export function rosterFromCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error('The file is empty.');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const iName = head.indexOf('name'), iClass = head.indexOf('class'), iCode = head.indexOf('code'), iOld = head.indexOf('old codes');
  if (iName < 0 || iCode < 0) throw new Error('This does not look like a class list file (it needs Name and Code columns).');
  return rows.slice(1).map((r) => ({
    id: idFor(),
    name: (r[iName] || '').trim(),
    className: iClass >= 0 ? (r[iClass] || '').trim() : '',
    codes: [normCode(r[iCode]), ...(iOld >= 0 ? String(r[iOld] || '').split(/\s+/).map(normCode).filter(Boolean) : [])]
  })).filter((s) => s.name && isCode(s.codes[0]));
}

/** Merge entries from a file into the stored roster (matched by code). */
export function mergeRoster(current, incoming) {
  const map = codeMap(current);
  const out = [...current];
  incoming.forEach((s) => {
    const hit = s.codes.map((c) => map.get(c)).find(Boolean);
    if (hit) { hit.name = s.name; hit.className = s.className || hit.className; s.codes.forEach((c) => { if (!hit.codes.includes(c)) hit.codes.push(c); }); }
    else out.push(s);
  });
  return out;
}

export function idFor() { return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
export function byClassName(a, b) { return a.className.localeCompare(b.className) || a.name.localeCompare(b.name); }

export function downloadText(filename, text, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
