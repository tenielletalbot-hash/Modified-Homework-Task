import { apiPost, keyGate, getKey, el, isConfigured, notConfiguredNotice } from './common.js';
import { markOne, normText } from './marking.js';
import { loadRoster, saveRoster, codeMap, normCode, fmtCode, rosterFromCsv, mergeRoster } from './roster.js';

const $ = (id) => document.getElementById(id);
let data = null;   // {task, submissions}
let rows = [];     // computed per-student rows (after filters)
const wanted = new URLSearchParams(location.search).get('t');

if (!isConfigured()) notConfiguredNotice($('main'));

keyGate($('key'), $('keyBtn'), $('keyStatus'), loadTasks);

async function loadTasks(key) {
  const sel = $('task');
  try {
    const { tasks } = await apiPost({ action: 'tasks', key });
    sel.innerHTML = '';
    if (!tasks.length) { sel.append(el('option', { value: '' }, 'No tasks yet – create one first')); return; }
    tasks.forEach((t) => sel.append(el('option', { value: t.id }, `${t.title} – ${t.submissions} submission${t.submissions === 1 ? '' : 's'}`)));
    sel.disabled = false;
    if (wanted && tasks.some((t) => t.id === wanted)) sel.value = wanted;
    loadResults();
  } catch (e) {
    showMsg(e.message, 'bad');
  }
}

$('task').addEventListener('change', loadResults);
$('refresh').addEventListener('click', loadResults);
['cls', 'attempt', 'sort'].forEach((id) => $(id).addEventListener('change', render));
$('csv').addEventListener('click', downloadCsv);
$('rosterBtn').addEventListener('click', () => $('rosterFile').click());
$('rosterFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    saveRoster(mergeRoster(loadRoster(), rosterFromCsv(await f.text())));
    rosterNote();
    render();
  } catch (err) { showMsg(err.message, 'bad'); }
});
function rosterNote() {
  const n = loadRoster().length;
  $('rosterNote').textContent = n
    ? `Names come from the class list on this computer (${n} students). They are never sent anywhere.`
    : 'No class list on this computer, so students show as codes. Load your class list file to see names.';
}
rosterNote();

function showMsg(text, kind = 'info') {
  $('msg').innerHTML = '';
  if (text) $('msg').append(el('div', { class: 'notice ' + kind, text }));
}

async function loadResults() {
  const id = $('task').value;
  if (!id) return;
  showMsg('Loading results…');
  try {
    data = await apiPost({ action: 'results', key: getKey(), id });
    $('editLink').href = 'builder.html?t=' + encodeURIComponent(id);
    $('editLink').classList.remove('hidden');
    history.replaceState(null, '', '?t=' + id);
    // class filter options
    const classes = [...new Set(data.submissions.map((s) => String(s.className || '').trim()).filter(Boolean))].sort();
    const clsSel = $('cls');
    const keep = clsSel.value;
    clsSel.innerHTML = '';
    clsSel.append(el('option', { value: '' }, 'All classes'));
    classes.forEach((c) => clsSel.append(el('option', { value: c }, c)));
    if (classes.includes(keep)) clsSel.value = keep;
    showMsg('');
    render();
  } catch (e) {
    showMsg(e.message, 'bad');
  }
}

/* ---------------- compute ---------------- */

function compute() {
  const task = data.task;
  const qs = task.questions;
  const cls = $('cls').value;
  const mode = $('attempt').value;
  const byStudent = new Map();
  const names = codeMap(loadRoster());
  data.submissions.forEach((s) => {
    const code = normCode(s.code);
    const who = names.get(code);
    if (cls && String(s.className).trim() !== cls) return;
    let score = 0, total = 0;
    const res = {};
    qs.forEach((q) => {
      const given = s.answers[q.id] == null ? '' : String(s.answers[q.id]);
      const r = markOne(q, given);
      const m = Number(q.marks) || 1;
      total += m;
      if (r.correct) score += m;
      res[q.id] = { ...r, given };
    });
    const row = { name: who ? who.name : fmtCode(code), known: !!who, code: fmtCode(code), className: String(s.className || ''), time: s.time, score, total, pct: total ? (score / total) * 100 : 0, res, attempts: 1 };
    const k = who ? who.id : code;   // a student whose code was replaced keeps one row
    const prev = byStudent.get(k);
    if (!prev) { byStudent.set(k, row); return; }
    row.attempts = prev.attempts + 1;
    const pick =
      mode === 'first' ? (new Date(row.time) < new Date(prev.time) ? row : prev) :
      mode === 'best' ? (row.score > prev.score || (row.score === prev.score && new Date(row.time) > new Date(prev.time)) ? row : prev) :
      (new Date(row.time) > new Date(prev.time) ? row : prev);
    pick.attempts = row.attempts;
    byStudent.set(k, pick);
  });
  return [...byStudent.values()];
}

/* ---------------- render ---------------- */

function render() {
  if (!data) return;
  const task = data.task;
  const qs = task.questions;
  rows = compute();
  $('out').classList.remove('hidden');
  $('csv').disabled = !rows.length;
  if (!rows.length) {
    showMsg(data.submissions.length ? 'No submissions match this class filter.' : 'No submissions yet. Share the student link from the Create page.');
    ['tiles', 'skills', 'attention'].forEach((i) => { $(i).innerHTML = ''; });
    ['qTable', 'sTable', 'kTable'].forEach((i) => { $(i).innerHTML = ''; });
    return;
  }
  showMsg('');
  const n = rows.length;

  // per-question stats
  const qStats = qs.map((q) => {
    let right = 0, blank = 0;
    const wrong = new Map();
    rows.forEach((r) => {
      const x = r.res[q.id];
      if (x.correct) right++;
      else if (x.blank) blank++;
      else {
        const k = normText(x.given);
        const w = wrong.get(k) || { text: x.given.trim(), count: 0 };
        w.count++;
        wrong.set(k, w);
      }
    });
    return { q, right, blank, pct: (right / n) * 100, blankPct: (blank / n) * 100, wrong: [...wrong.values()].sort((a, b) => b.count - a.count) };
  });

  // tiles
  const pcts = rows.map((r) => r.pct).sort((a, b) => a - b);
  const mean = pcts.reduce((a, b) => a + b, 0) / n;
  const median = n % 2 ? pcts[(n - 1) / 2] : (pcts[n / 2 - 1] + pcts[n / 2]) / 2;
  const hardest = [...qStats].sort((a, b) => a.pct - b.pct)[0];
  const tiles = $('tiles');
  tiles.innerHTML = '';
  const tile = (k, v, sub) => tiles.append(el('div', { class: 'tile' }, el('div', { class: 'k', text: k }), el('div', { class: 'v', text: v }), sub ? el('div', { class: 'small muted', text: sub }) : null));
  tile('Students', String(n), `${data.submissions.length} submission${data.submissions.length === 1 ? '' : 's'} in total`);
  tile('Class average', fmt(mean) + '%', `Median ${fmt(median)}%`);
  tile('Range', `${fmt(pcts[0])}–${fmt(pcts[n - 1])}%`, `${qs.length} questions, ${rows[0].total} marks`);
  tile('Hardest question', 'Q' + hardest.q.label, `${fmt(hardest.pct)}% correct`);

  // skills
  const skills = skillStats(qs, rows);
  const sk = $('skills');
  sk.innerHTML = '';
  if (skills.length === 1 && skills[0].name === 'Untagged') {
    sk.append(el('p', { class: 'small muted' }, 'No skill tags yet. Add a "Skill / topic" to each box in the builder to see a breakdown here.'));
  }
  const skTable = el('table', { class: 'data' }, el('tr', {}, el('th', { text: 'Skill' }), el('th', { class: 'num', text: 'Qs' }), el('th', { text: '% correct' })));
  skills.forEach((s) => skTable.append(el('tr', {}, el('td', { text: s.name }), el('td', { class: 'num', text: String(s.qCount) }), el('td', {}, bar(s.pct)))));
  sk.append(skTable);

  // attention
  const att = $('attention');
  att.innerHTML = '';
  const low = qStats.filter((s) => s.pct < 50).sort((a, b) => a.pct - b.pct);
  if (!low.length) att.append(el('p', { class: 'small' }, '🎉 Every question was answered correctly by at least half the students.'));
  low.slice(0, 8).forEach((s) => att.append(el('div', { style: 'padding:.45rem 0;border-bottom:1px solid var(--line)' },
    el('div', { class: 'row', style: 'align-items:center;justify-content:space-between' },
      el('strong', { text: `Q${s.q.label}` + (s.q.skill ? ` · ${s.q.skill}` : '') }),
      el('span', { class: 'small' }, `${fmt(s.pct)}% correct · answer `, el('code', { text: firstAlt(s.q.answer) }))),
    s.wrong.length ? wrongChips(s.wrong.slice(0, 4)) : el('span', { class: 'small muted', text: 'Mostly left blank' }))));

  // question table
  const qt = $('qTable');
  qt.innerHTML = '';
  qt.append(el('tr', {}, ...['Q', 'Skill', 'Answer', '% correct', 'Blank', 'Common wrong answers'].map((h, i) => el('th', { class: i === 4 ? 'num' : '', text: h }))));
  qStats.forEach((s) => qt.append(el('tr', {},
    el('td', {}, el('strong', { text: s.q.label })),
    el('td', { text: s.q.skill || '–' }),
    el('td', {}, el('code', { text: s.q.answer })),
    el('td', {}, bar(s.pct)),
    el('td', { class: 'num', text: fmt(s.blankPct) + '%' }),
    el('td', {}, s.wrong.length ? wrongChips(s.wrong.slice(0, 3)) : el('span', { class: 'muted', text: '–' })))));

  // student × question grid
  const sorted = sortRows([...rows]);
  const st = $('sTable');
  st.innerHTML = '';
  st.append(el('tr', {}, el('th', { text: 'Student' }), el('th', { text: 'Class' }), el('th', { class: 'num', text: 'Score' }), el('th', { class: 'num', text: '%' }),
    ...qs.map((q) => el('th', { title: q.skill || '', text: q.label }))));
  sorted.forEach((r) => st.append(el('tr', {},
    el('td', { title: 'Code ' + r.code }, r.known ? r.name : el('span', { class: 'codecell muted', text: r.name }), r.attempts > 1 ? el('span', { class: 'pill', style: 'margin-left:.35rem', title: `${r.attempts} attempts`, text: `×${r.attempts}` }) : null),
    el('td', { text: r.className || '–' }),
    el('td', { class: 'num', text: `${r.score}/${r.total}` }),
    el('td', { class: 'num', text: fmt(r.pct) }),
    ...qs.map((q) => {
      const x = r.res[q.id];
      const c = x.correct ? 'r' : x.blank ? 'b' : 'w';
      return el('td', {}, el('span', { class: 'cell ' + c, title: `Q${q.label}: ${x.blank ? '(blank)' : x.given}${x.correct ? '' : '  · answer ' + firstAlt(q.answer)}`, text: x.correct ? '✓' : x.blank ? '–' : '✗' }));
    }))));

  // student × skill
  const kt = $('kTable');
  kt.innerHTML = '';
  const skillNames = skills.map((s) => s.name).sort();
  kt.append(el('tr', {}, el('th', { text: 'Student' }), ...skillNames.map((s) => el('th', { text: s }))));
  sorted.forEach((r) => {
    const per = skillStats(qs, [r]);
    const map = Object.fromEntries(per.map((p) => [p.name, p.pct]));
    kt.append(el('tr', {}, el('td', { text: r.name }), ...skillNames.map((s) => {
      const v = map[s];
      const band = v >= 80 ? 'r' : v >= 50 ? '' : 'w';
      return el('td', {}, el('span', { class: 'cell ' + band, style: 'width:3rem' + (band ? '' : ';background:#fdf3e0;color:var(--warn)'), text: fmt(v) + '%' }));
    })));
  });
}

function skillStats(qs, rs) {
  const m = new Map();
  qs.forEach((q) => {
    const name = q.skill || 'Untagged';
    const s = m.get(name) || { name, got: 0, possible: 0, qCount: 0 };
    s.qCount++;
    const marks = Number(q.marks) || 1;
    rs.forEach((r) => { s.possible += marks; if (r.res[q.id].correct) s.got += marks; });
    m.set(name, s);
  });
  return [...m.values()].map((s) => ({ ...s, pct: s.possible ? (s.got / s.possible) * 100 : 0 })).sort((a, b) => a.pct - b.pct);
}

function sortRows(rs) {
  const by = $('sort').value;
  const nameCmp = (a, b) => a.name.localeCompare(b.name);
  if (by === 'score-asc') return rs.sort((a, b) => a.pct - b.pct || nameCmp(a, b));
  if (by === 'score-desc') return rs.sort((a, b) => b.pct - a.pct || nameCmp(a, b));
  if (by === 'class') return rs.sort((a, b) => a.className.localeCompare(b.className) || nameCmp(a, b));
  return rs.sort(nameCmp);
}

function bar(pct) {
  return el('div', { class: 'bar', title: fmt(pct) + '% correct' },
    el('div', { class: 'track' }, el('div', { class: 'fill', style: `width:${Math.max(0, Math.min(100, pct))}%` })),
    el('span', { class: 'pct', text: fmt(pct) + '%' }));
}

function wrongChips(list) {
  return el('div', { class: 'wrongs' }, ...list.map((w) => el('span', { title: `${w.count} student${w.count > 1 ? 's' : ''}`, text: `${w.text} ×${w.count}` })));
}

function firstAlt(a) { return String(a || '').split('|')[0].trim(); }
function fmt(v) { return (Math.round(v * 10) / 10).toString(); }

function downloadCsv() {
  const qs = data.task.questions;
  const head = ['Student', 'Code', 'Class', 'Submitted', 'Attempts', 'Score', 'Out of', 'Percent'];
  qs.forEach((q) => head.push(`Q${q.label} answer`, `Q${q.label} correct`));
  const lines = [head];
  sortRows([...rows]).forEach((r) => {
    const line = [r.known ? r.name : '', r.code, r.className, r.time, r.attempts, r.score, r.total, fmt(r.pct)];
    qs.forEach((q) => { const x = r.res[q.id]; line.push(x.given, x.correct ? 1 : 0); });
    lines.push(line);
  });
  const csv = lines.map((l) => l.map((v) => {
    let s = String(v == null ? '' : v);
    if (/^([=+@]|-(?![\d.]))/.test(s)) s = "'" + s;            // stop spreadsheet formula injection
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv' });
  const a = el('a', { href: URL.createObjectURL(blob), download: (data.task.title || 'results').replace(/[^\w\- ]+/g, '') + ' results.csv' });
  document.body.append(a); a.click(); a.remove();
}
