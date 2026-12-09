import { apiPost, keyGate, getKey, el, confirmBox, isConfigured, notConfiguredNotice } from './common.js';
import { loadRoster, saveRoster, clearRoster, newCode, codeMap, normCode, fmtCode, rosterToCsv, rosterFromCsv, mergeRoster, idFor, byClassName, downloadText } from './roster.js';

const $ = (id) => document.getElementById(id);
const BACKUP_FLAG = 'pdfhw.rosterNeedsBackup';
let roster = loadRoster();
let server = null; // Map code -> {className, active} once connected

if (!isConfigured()) notConfiguredNotice($('main'));

keyGate($('key'), $('keyBtn'), $('keyStatus'), syncServer);

async function syncServer(key) {
  try {
    const { codes } = await apiPost({ action: 'codes', key });
    server = new Map(codes.map((c) => [c.code, c]));
  } catch (e) {
    server = null;
    $('serverNote').textContent = e.message;
  }
  render();
}

function needsBackup(v) {
  try { if (v === undefined) return localStorage.getItem(BACKUP_FLAG) === '1'; localStorage.setItem(BACKUP_FLAG, v ? '1' : '0'); } catch (e) {}
  return false;
}

function persist() {
  saveRoster(roster);
  needsBackup(true);
  render();
}

/* ---------- add a class ---------- */

$('create').addEventListener('click', async () => {
  const out = $('createMsg');
  out.innerHTML = '';
  const key = getKey();
  if (!key) return out.append(el('div', { class: 'notice bad' }, 'Connect with your teacher key at the top first.'));
  const cls = $('newClass').value.trim();
  const names = $('names').value.split(/\r?\n/).map((n) => n.replace(/\t.*$/, '').trim()).filter(Boolean);
  if (!cls) return out.append(el('div', { class: 'notice bad' }, 'Type a class name.'));
  if (!names.length) return out.append(el('div', { class: 'notice bad' }, 'Paste at least one student name.'));
  const existing = new Set(roster.filter((s) => s.className.toLowerCase() === cls.toLowerCase()).map((s) => s.name.toLowerCase()));
  const fresh = names.filter((n) => !existing.has(n.toLowerCase()));
  const skipped = names.length - fresh.length;
  if (!fresh.length) return out.append(el('div', { class: 'notice warn' }, 'All of these students are already in ' + cls + '.'));
  const taken = new Set([...codeMap(roster).keys(), ...(server ? server.keys() : [])]);
  const entries = fresh.map((name) => { const c = newCode(taken); taken.add(c); return { id: idFor(), name, className: cls, codes: [c] }; });
  const btn = $('create');
  btn.disabled = true; btn.textContent = 'Creating…';
  try {
    // Only codes and the class name are sent – never the names.
    await apiPost({ action: 'addCodes', key, codes: entries.map((e) => ({ code: e.codes[0], className: cls })) });
    roster.push(...entries);
    entries.forEach((e) => server && server.set(e.codes[0], { code: e.codes[0], className: cls, active: true }));
    persist();
    $('names').value = '';
    out.append(el('div', { class: 'notice good' }, `Created ${entries.length} code${entries.length > 1 ? 's' : ''} for ${cls}.` + (skipped ? ` ${skipped} name(s) were already in the class and were skipped.` : '') + ' Now download the class list file and print the code slips.'));
    $('filter').value = cls;
    render();
  } catch (e) {
    out.append(el('div', { class: 'notice bad', text: e.message }));
  } finally {
    btn.disabled = false; btn.textContent = 'Create codes';
  }
});

/* ---------- file ---------- */

function download() {
  const d = new Date();
  downloadText(`PDF Homework class list ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`, rosterToCsv(roster));
  needsBackup(false);
  render();
}
$('download').addEventListener('click', download);
$('backupNow').addEventListener('click', download);
$('loadBtn').addEventListener('click', () => $('loadFile').click());
$('loadFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const incoming = rosterFromCsv(await f.text());
    roster = mergeRoster(roster, incoming);
    saveRoster(roster);
    render();
    await confirmBox('Class list loaded', `${incoming.length} student${incoming.length === 1 ? '' : 's'} loaded from the file.`, 'OK', null);
  } catch (err) {
    await confirmBox('Could not load the file', err.message, 'OK', null);
  }
});

$('forget').addEventListener('click', async () => {
  const warn = needsBackup() ? ' You have changes that are not in a downloaded file yet – they will be lost.' : '';
  if (!(await confirmBox('Remove class list from this computer?', 'Names will no longer show on this computer until you load the class list file again.' + warn, 'Remove'))) return;
  clearRoster();
  roster = [];
  needsBackup(false);
  render();
});

/* ---------- replace a code ---------- */

async function replace(s) {
  const ok = await confirmBox('Give ' + s.name + ' a new code?',
    `The old code ${fmtCode(s.codes[0])} will stop working (use this if a code was lost or shared). Their earlier results stay linked to them on this computer.`, 'New code');
  if (!ok) return;
  const taken = new Set([...codeMap(roster).keys(), ...(server ? server.keys() : [])]);
  const c = newCode(taken);
  try {
    await apiPost({ action: 'replaceCode', key: getKey(), oldCode: s.codes[0], newCode: c });
    if (server) { const o = server.get(s.codes[0]); if (o) o.active = false; server.set(c, { code: c, className: s.className, active: true }); }
    s.codes.unshift(c);
    persist();
  } catch (e) {
    await confirmBox('Could not change the code', e.message, 'OK', null);
  }
}

async function register(s) {
  try {
    await apiPost({ action: 'addCodes', key: getKey(), codes: [{ code: s.codes[0], className: s.className }] });
    if (server) server.set(s.codes[0], { code: s.codes[0], className: s.className, active: true });
    render();
  } catch (e) {
    await confirmBox('Could not register the code', e.message, 'OK', null);
  }
}

async function removeStudent(s) {
  if (!(await confirmBox('Remove ' + s.name + '?', 'They will be removed from the class list on this computer. Their code will keep working until you replace it. Results already submitted stay in the Google Sheet under their code.', 'Remove'))) return;
  roster = roster.filter((x) => x !== s);
  persist();
}

/* ---------- render ---------- */

$('filter').addEventListener('change', render);

function render() {
  $('backupWarn').classList.toggle('hidden', !(needsBackup() && roster.length));
  const classes = [...new Set(roster.map((s) => s.className))].sort();
  const sel = $('filter');
  const keep = sel.value;
  sel.innerHTML = '';
  sel.append(el('option', { value: '' }, 'All classes'));
  classes.forEach((c) => sel.append(el('option', { value: c }, c)));
  if (classes.includes(keep)) sel.value = keep;
  $('summary').textContent = roster.length
    ? `${roster.length} student${roster.length === 1 ? '' : 's'} in ${classes.length} class${classes.length === 1 ? '' : 'es'} on this computer.`
    : 'No class list on this computer yet.';
  if (server) $('serverNote').textContent = `The Google Sheet has ${[...server.values()].filter((c) => c.active).length} active codes.`;

  const list = roster.filter((s) => !sel.value || s.className === sel.value).sort(byClassName);
  const t = $('table');
  t.innerHTML = '';
  t.append(el('tr', {}, el('th', { text: 'Name' }), el('th', { text: 'Class' }), el('th', { text: 'Code' }), el('th', { text: 'Status' }), el('th', { text: '' })));
  if (!list.length) t.append(el('tr', {}, el('td', { colspan: '5', class: 'muted', text: 'No students yet. Add a class above, or load a class list file.' })));
  list.forEach((s) => {
    const c = normCode(s.codes[0]);
    let status;
    if (!server) status = el('span', { class: 'muted small', text: 'connect to check' });
    else if (!server.has(c)) status = el('span', {}, el('span', { class: 'small', style: 'color:var(--bad)', text: 'not in Google Sheet ' }), el('button', { class: 'btn sm', onclick: () => register(s) }, 'Register'));
    else if (!server.get(c).active) status = el('span', { class: 'small', style: 'color:var(--bad)', text: 'switched off' });
    else status = el('span', { class: 'small', style: 'color:var(--good)', text: '✓ active' });
    t.append(el('tr', {},
      el('td', { text: s.name }),
      el('td', { text: s.className }),
      el('td', { class: 'codecell', text: fmtCode(c) }),
      el('td', {}, status),
      el('td', { style: 'text-align:right;white-space:nowrap' },
        el('button', { class: 'btn sm', onclick: () => replace(s), disabled: !server }, 'New code'), ' ',
        el('button', { class: 'btn sm danger', onclick: () => removeStudent(s) }, 'Remove'))));
  });
}

/* ---------- print slips ---------- */

$('print').addEventListener('click', () => {
  const sel = $('filter').value;
  const list = roster.filter((s) => !sel || s.className === sel).sort(byClassName);
  if (!list.length) return;
  const url = new URL('.', location.href).href;
  const box = $('slips');
  box.innerHTML = '';
  list.forEach((s) => box.append(el('div', { class: 'slip' },
    el('div', { class: 't', text: 'Maths homework – your student code' }),
    el('div', { class: 'n', text: `${s.name} · ${s.className}` }),
    el('div', { class: 'c', text: fmtCode(s.codes[0]) }),
    el('div', { class: 'u', text: 'Type this code when you open a homework link. Keep it private – don\'t share it. ' + url }))));
  window.print();
});

render();
