import { apiPost, keyGate, getKey, renderPdf, base64ToBytes, bytesToBase64, el, confirmBox, isConfigured, notConfiguredNotice } from './common.js';

const $ = (id) => document.getElementById(id);

const state = {
  id: null,            // task id when editing an existing task
  pdfBytes: null,
  pdfChanged: false,
  pages: [],           // [{el, overlay, num}]
  questions: [],
  selected: null,      // question id
  lastSize: { w: 0.14, h: 0.032 },
  dirty: false,
  seq: 1
};

if (!isConfigured()) notConfiguredNotice($('main'));

/* ---------------- key + existing tasks ---------------- */

keyGate($('key'), $('keyBtn'), $('keyStatus'), loadTaskList);

async function loadTaskList(key) {
  const sel = $('existing');
  try {
    const { tasks } = await apiPost({ action: 'tasks', key });
    sel.innerHTML = '';
    if (!tasks.length) {
      sel.append(el('option', { value: '' }, 'No tasks yet'));
      sel.disabled = true; $('openExisting').disabled = true;
      return;
    }
    tasks.forEach((t) => sel.append(el('option', { value: t.id }, `${t.title} (${t.questions} boxes, ${t.submissions} submissions)`)));
    sel.disabled = false; $('openExisting').disabled = false;
    const wanted = new URLSearchParams(location.search).get('t');
    if (wanted && tasks.some((t) => t.id === wanted) && !state.pdfBytes) { sel.value = wanted; $('openExisting').click(); }
  } catch (e) {
    sel.innerHTML = ''; sel.append(el('option', {}, e.message));
  }
}

$('openExisting').addEventListener('click', async () => {
  const id = $('existing').value;
  if (!id) return;
  $('openExisting').disabled = true;
  $('openExisting').textContent = 'Opening…';
  try {
    const res = await apiPost({ action: 'teacherTask', key: getKey(), id, withPdf: true });
    state.id = res.id;
    const t = res.task;
    $('title').value = t.title;
    $('instr').value = t.instructions || '';
    $('optScore').checked = t.showScore !== false;
    $('optCorrect').checked = !!t.showCorrectAnswers;
    $('optResubmit').checked = t.allowResubmit !== false;
    state.questions = t.questions.map((q) => ({ ...q }));
    state.seq = state.questions.length + 1;
    await loadPdf(base64ToBytes(res.pdfBase64), false);
    state.dirty = false;
    $('publish').textContent = 'Save changes';
  } catch (e) {
    await confirmBox('Could not open the task', e.message, 'OK', null);
  } finally {
    $('openExisting').disabled = false;
    $('openExisting').textContent = 'Open';
  }
});

/* ---------------- PDF loading ---------------- */

const drop = $('drop');
drop.addEventListener('click', () => $('file').click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') $('file').click(); });
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault(); drop.classList.remove('over');
  const f = e.dataTransfer.files[0];
  if (f) readFile(f);
});
$('file').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) readFile(f); e.target.value = ''; });
$('changePdf').addEventListener('click', () => $('file').click());

async function readFile(f) {
  if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) {
    await confirmBox('Not a PDF', 'Please choose a PDF file.', 'OK', null);
    return;
  }
  if (f.size > 20 * 1024 * 1024) {
    await confirmBox('PDF too large', 'Please use a PDF under 20 MB (try "Save as reduced size" or print to PDF).', 'OK', null);
    return;
  }
  const bytes = new Uint8Array(await f.arrayBuffer());
  if (!$('title').value) $('title').value = f.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ');
  await loadPdf(bytes, true);
}

async function loadPdf(bytes, changed) {
  $('start').classList.add('hidden');
  $('packCard').classList.add('hidden');
  $('pack').classList.add('hidden');
  $('editor').classList.remove('hidden');
  state.pdfBytes = bytes;
  state.pdfChanged = state.pdfChanged || changed;
  if (changed) state.dirty = true;
  const { pages, numPages } = await renderPdf(bytes, $('pages'));
  state.pages = pages;
  state.numPages = numPages;
  pages.forEach(attachPage);
  const lost = state.questions.filter((q) => q.page > numPages);
  if (lost.length) {
    state.questions = state.questions.filter((q) => q.page <= numPages);
    await confirmBox('Some boxes removed', `The new PDF has fewer pages, so ${lost.length} box(es) on the missing pages were removed.`, 'OK', null);
  }
  redrawAll();
  select(null);
}

/* ---------------- placing / moving boxes ---------------- */

function attachPage(p) {
  p.el.classList.add('placing');
  p.overlay.addEventListener('pointerdown', (e) => {
    if (e.target !== p.overlay || e.button !== 0) return;
    e.preventDefault();
    const rect = p.overlay.getBoundingClientRect();
    const sx = (e.clientX - rect.left) / rect.width;
    const sy = (e.clientY - rect.top) / rect.height;
    const ghost = el('div', { class: 'drawing' });
    p.overlay.append(ghost);
    let ex = sx, ey = sy;
    const place = () => {
      ghost.style.left = Math.min(sx, ex) * 100 + '%';
      ghost.style.top = Math.min(sy, ey) * 100 + '%';
      ghost.style.width = Math.abs(ex - sx) * 100 + '%';
      ghost.style.height = Math.abs(ey - sy) * 100 + '%';
    };
    p.overlay.setPointerCapture(e.pointerId);
    const move = (ev) => {
      ex = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
      ey = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
      place();
    };
    const up = () => {
      p.overlay.removeEventListener('pointermove', move);
      p.overlay.removeEventListener('pointerup', up);
      p.overlay.removeEventListener('pointercancel', up);
      ghost.remove();
      const wPx = Math.abs(ex - sx) * rect.width, hPx = Math.abs(ey - sy) * rect.height;
      let box;
      if (wPx < 10 || hPx < 8) {
        // a click: default-sized box, left edge at the click, centred vertically
        const w = state.lastSize.w, h = state.lastSize.h;
        box = { x: clamp(sx, 0, 1 - w), y: clamp(sy - h / 2, 0, 1 - h), w, h };
      } else {
        box = { x: Math.min(sx, ex), y: Math.min(sy, ey), w: Math.abs(ex - sx), h: Math.abs(ey - sy) };
        state.lastSize = { w: box.w, h: box.h };
      }
      addQuestion(p.num, box);
    };
    p.overlay.addEventListener('pointermove', move);
    p.overlay.addEventListener('pointerup', up);
    p.overlay.addEventListener('pointercancel', up);
  });
}

function addQuestion(page, box) {
  const prev = state.questions.find((q) => q.id === state.selected);
  const q = {
    id: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    label: nextLabel(),
    page, ...round(box),
    type: prev ? prev.type : 'number',
    answer: '',
    tolerance: prev ? prev.tolerance : 0,
    marks: 1,
    skill: prev ? prev.skill : ''
  };
  state.questions.push(q);
  state.dirty = true;
  drawBox(q);
  select(q.id, true);
  renderList();
}

function nextLabel() {
  const nums = state.questions.map((q) => parseInt(q.label, 10)).filter((n) => !isNaN(n));
  return String(nums.length ? Math.max(...nums) + 1 : 1);
}

function drawBox(q) {
  const p = state.pages[q.page - 1];
  if (!p) return;
  let b = p.overlay.querySelector(`[data-q="${q.id}"]`);
  if (!b) {
    b = el('div', { class: 'qbox', 'data-q': q.id, tabindex: '0' },
      el('span', { class: 'tag' }), el('span', { class: 'ans' }), el('span', { class: 'handle' }));
    p.overlay.append(b);
    b.addEventListener('pointerdown', (e) => startDrag(e, q.id, e.target.classList.contains('handle')));
    b.addEventListener('keydown', (e) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && document.activeElement === b) { e.preventDefault(); deleteQuestion(q.id); }
    });
  }
  b.style.left = q.x * 100 + '%';
  b.style.top = q.y * 100 + '%';
  b.style.width = q.w * 100 + '%';
  b.style.height = q.h * 100 + '%';
  b.querySelector('.tag').textContent = q.label;
  b.querySelector('.ans').textContent = q.answer;
  b.classList.toggle('selected', q.id === state.selected);
  b.classList.toggle('missing', !String(q.answer).trim());
}

function redrawAll() {
  state.pages.forEach((p) => p.overlay.querySelectorAll('.qbox').forEach((b) => b.remove()));
  state.questions.forEach(drawBox);
  renderList();
}

function startDrag(e, id, resize) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const q = state.questions.find((x) => x.id === id);
  select(id);
  const box = e.currentTarget;
  const rect = state.pages[q.page - 1].overlay.getBoundingClientRect();
  const start = { x: e.clientX, y: e.clientY, q: { ...q } };
  box.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const dx = (ev.clientX - start.x) / rect.width, dy = (ev.clientY - start.y) / rect.height;
    if (resize) {
      q.w = clamp(start.q.w + dx, 0.015, 1 - q.x);
      q.h = clamp(start.q.h + dy, 0.008, 1 - q.y);
    } else {
      q.x = clamp(start.q.x + dx, 0, 1 - q.w);
      q.y = clamp(start.q.y + dy, 0, 1 - q.h);
    }
    drawBox(q);
  };
  const up = () => {
    box.removeEventListener('pointermove', move);
    box.removeEventListener('pointerup', up);
    box.removeEventListener('pointercancel', up);
    Object.assign(q, round(q));
    if (resize) state.lastSize = { w: q.w, h: q.h };
    if (q.x !== start.q.x || q.y !== start.q.y || q.w !== start.q.w || q.h !== start.q.h) state.dirty = true;
  };
  box.addEventListener('pointermove', move);
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
}

/* ---------------- selection + editor ---------------- */

function select(id, focusAnswer) {
  state.selected = id;
  document.querySelectorAll('.qbox').forEach((b) => b.classList.toggle('selected', b.dataset.q === id));
  const q = state.questions.find((x) => x.id === id);
  $('noSel').classList.toggle('hidden', !!q);
  $('qEdit').classList.toggle('hidden', !q);
  if (q) {
    $('qLabel').value = q.label;
    $('qType').value = q.type;
    $('qAnswer').value = q.answer;
    $('qTol').value = q.tolerance || 0;
    $('qMarks').value = q.marks;
    $('qSkill').value = q.skill || '';
    updateTypeUi(q.type);
    if (focusAnswer) $('qAnswer').focus();
  }
  renderList();
}

function updateTypeUi(type) {
  $('tolField').classList.toggle('hidden', type !== 'number');
  $('answerHint').textContent = type === 'number'
    ? 'Students can type 0.5, 1/2, 1,000, $12.50 or "x = 3" – all read as numbers. Put alternatives between | e.g. 12|-12'
    : 'Case and spaces are ignored. Put alternatives between | e.g. 2x+3|3+2x';
}

function bindField(inputId, key, transform = (v) => v) {
  $(inputId).addEventListener('input', () => {
    const q = state.questions.find((x) => x.id === state.selected);
    if (!q) return;
    q[key] = transform($(inputId).value);
    if (key === 'type') updateTypeUi(q.type);
    state.dirty = true;
    drawBox(q);
    renderList();
  });
}
bindField('qLabel', 'label', (v) => v.trim() || '?');
bindField('qType', 'type');
bindField('qAnswer', 'answer');
bindField('qTol', 'tolerance', (v) => Math.abs(Number(v) || 0));
bindField('qMarks', 'marks', (v) => Math.max(0, Number(v) || 0));
bindField('qSkill', 'skill', (v) => v.trim());
$('qType').addEventListener('change', () => $('qType').dispatchEvent(new Event('input')));

$('qAnswer').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const ordered = state.questions;
  const i = ordered.findIndex((q) => q.id === state.selected);
  const next = ordered[i + 1];
  if (next) { select(next.id, true); scrollToBox(next.id); }
});

$('qDelete').addEventListener('click', () => state.selected && deleteQuestion(state.selected));

function deleteQuestion(id) {
  state.questions = state.questions.filter((q) => q.id !== id);
  document.querySelectorAll(`[data-q="${id}"]`).forEach((b) => b.remove());
  state.dirty = true;
  select(null);
}

function scrollToBox(id) {
  const b = document.querySelector(`.qbox[data-q="${id}"]`);
  if (b) b.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function renderList() {
  const ul = $('qList');
  ul.innerHTML = '';
  $('qCount').textContent = state.questions.length ? `(${state.questions.length})` : '';
  const skills = new Set();
  state.questions.forEach((q) => {
    if (q.skill) skills.add(q.skill);
    const has = String(q.answer).trim() !== '';
    ul.append(el('li', { class: q.id === state.selected ? 'sel' : '', onclick: () => { select(q.id, true); scrollToBox(q.id); } },
      el('span', { class: 'lab', text: q.label }),
      el('span', { class: 'a' + (has ? '' : ' none'), text: has ? q.answer : 'no answer yet' }),
      q.skill ? el('span', { class: 'pill', text: q.skill }) : null,
      el('span', { class: 'muted small', text: 'p' + q.page })));
  });
  if (!state.questions.length) ul.append(el('li', { class: 'muted small', style: 'cursor:default' }, 'No boxes yet.'));
  const dl = $('skills');
  dl.innerHTML = '';
  [...skills].sort().forEach((s) => dl.append(el('option', { value: s })));
}

$('renumber').addEventListener('click', async () => {
  if (!state.questions.length) return;
  const ok = await confirmBox('Renumber boxes?', 'Boxes will be sorted top-to-bottom, left-to-right and relabelled 1, 2, 3… Any labels like "2b" will be replaced.', 'Renumber');
  if (!ok) return;
  state.questions.sort((a, b) => a.page - b.page || (Math.abs(a.y - b.y) < 0.012 ? a.x - b.x : a.y - b.y));
  state.questions.forEach((q, i) => { q.label = String(i + 1); });
  state.dirty = true;
  redrawAll();
  select(state.selected);
});

/* ---------------- publish ---------------- */

$('publish').addEventListener('click', publish);

async function publish() {
  const out = $('pubResult');
  out.innerHTML = '';
  const key = getKey();
  if (!key) { out.append(el('div', { class: 'notice bad' }, 'Enter your teacher key at the top of the page and press Connect first.')); return; }
  if (!state.questions.length) { out.append(el('div', { class: 'notice bad' }, 'Add at least one answer box.')); return; }
  const missing = state.questions.filter((q) => !String(q.answer).trim());
  if (missing.length) {
    out.append(el('div', { class: 'notice bad' }, `${missing.length} box(es) have no correct answer yet (shown in red): ${missing.map((q) => q.label).join(', ')}.`));
    select(missing[0].id, true); scrollToBox(missing[0].id);
    return;
  }
  const labels = state.questions.map((q) => q.label);
  const dupes = [...new Set(labels.filter((l, i) => labels.indexOf(l) !== i))];
  if (dupes.length) {
    const go = await confirmBox('Duplicate labels', `More than one box is labelled ${dupes.join(', ')}. Results will be easier to read with unique labels. Publish anyway?`, 'Publish anyway');
    if (!go) return;
  }
  const task = {
    title: $('title').value.trim() || 'Untitled homework',
    instructions: $('instr').value.trim(),
    showScore: $('optScore').checked,
    showCorrectAnswers: $('optCorrect').checked,
    allowResubmit: $('optResubmit').checked,
    pageCount: state.numPages,
    questions: state.questions
  };
  const body = { action: 'publish', key, id: state.id, task };
  if (!state.id || state.pdfChanged) body.pdfBase64 = bytesToBase64(state.pdfBytes);
  const btn = $('publish');
  btn.disabled = true; btn.textContent = 'Publishing…';
  try {
    const res = await apiPost(body);
    state.id = res.id;
    state.pdfChanged = false;
    state.dirty = false;
    const link = new URL('do.html?t=' + res.id, location.href).href;
    const input = el('input', { type: 'text', value: link, readonly: true, onclick: (e) => e.target.select() });
    const copy = el('button', { class: 'btn sm', onclick: async () => {
      try { await navigator.clipboard.writeText(link); copy.textContent = 'Copied ✓'; } catch (e) { input.select(); }
    } }, 'Copy link');
    out.append(el('div', { class: 'notice good' },
      el('strong', { text: res.updated ? 'Task updated.' : 'Task published!' }), ' Give students this link:'),
      el('div', { class: 'row', style: 'align-items:center' }, el('div', { class: 'field', style: 'margin:0' }, input), copy),
      el('p', { class: 'small' }, el('a', { href: link, target: '_blank', rel: 'noopener' }, 'Open as a student'), ' · ',
        el('a', { href: 'results.html?t=' + res.id }, 'View results')));
    btn.textContent = 'Save changes';
  } catch (e) {
    out.append(el('div', { class: 'notice bad', text: e.message }));
    btn.textContent = state.id ? 'Save changes' : 'Publish task';
  } finally {
    btn.disabled = false;
  }
}

window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });

/* ---------------- utils ---------------- */

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function round(b) {
  const r = (v) => Math.round(v * 10000) / 10000;
  return { x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h) };
}


/* ---------------- worksheet packs ---------------- */

const PUBLISHED = 'pdfhw.packPublished';   // remembers pack worksheet → task id, so republishing updates instead of duplicating
let pack = null;
const packSel = new Set();
const packStatus = {};   // code -> {id, link} | {error}

function publishedMap() { try { return JSON.parse(localStorage.getItem(PUBLISHED) || '{}'); } catch (e) { return {}; } }
function rememberPublished(key, id) { const m = publishedMap(); m[key] = id; try { localStorage.setItem(PUBLISHED, JSON.stringify(m)); } catch (e) {} }
const packKey = (w) => pack.title + '|' + w.code;
const linkFor = (id) => new URL('do.html?t=' + id, location.href).href;

$('packBtn').addEventListener('click', () => $('packFile').click());
$('packFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.format !== 'pdfhw-pack' || !Array.isArray(data.worksheets)) throw new Error('This file is not a worksheet pack.');
    pack = data;
    packSel.clear();
    const known = publishedMap();
    pack.worksheets.forEach((w) => { const id = known[packKey(w)]; packStatus[w.code] = id ? { id, link: linkFor(id), earlier: true } : null; });
    $('start').classList.add('hidden');
    $('packCard').classList.add('hidden');
    $('pack').classList.remove('hidden');
    $('packTitle').textContent = pack.title;
    $('packCount').textContent = `${pack.worksheets.length} worksheets`;
    const chapters = [...new Map(pack.worksheets.map((w) => [w.chapterNo, w.chapter])).entries()];
    const sel = $('packChapter');
    sel.innerHTML = '';
    sel.append(el('option', { value: '' }, 'All chapters'));
    chapters.forEach(([n, name]) => sel.append(el('option', { value: String(n) }, `${n}. ${name}`)));
    renderPack();
  } catch (err) {
    await confirmBox('Could not open the pack', err.message, 'OK', null);
  }
});

$('packClose').addEventListener('click', () => { pack = null; $('pack').classList.add('hidden'); $('start').classList.remove('hidden'); $('packCard').classList.remove('hidden'); });
$('packChapter').addEventListener('change', renderPack);
const shown = () => pack.worksheets.filter((w) => !$('packChapter').value || String(w.chapterNo) === $('packChapter').value);
$('packAll').addEventListener('click', () => { shown().forEach((w) => packSel.add(w.code)); renderPack(); });
$('packNone').addEventListener('click', () => { packSel.clear(); renderPack(); });

function renderPack() {
  const t = $('packTable');
  t.innerHTML = '';
  t.append(el('tr', {}, el('th', { text: '' }), el('th', { text: 'Skill' }), el('th', { text: 'Worksheet' }), el('th', { class: 'num', text: 'Boxes' }), el('th', { text: 'Student link' }), el('th', { text: '' })));
  let lastCh = null;
  shown().forEach((w) => {
    if (w.chapterNo !== lastCh) {
      lastCh = w.chapterNo;
      t.append(el('tr', {}, el('td', { colspan: '6', style: 'background:var(--bg);font-weight:700' }, `Chapter ${w.chapterNo} · ${w.chapter}`)));
    }
    const st = packStatus[w.code];
    const cb = el('input', { type: 'checkbox', 'aria-label': 'Select ' + w.title });
    cb.checked = packSel.has(w.code);
    cb.addEventListener('change', () => { cb.checked ? packSel.add(w.code) : packSel.delete(w.code); $('packPublish').textContent = `Publish selected (${packSel.size})`; });
    let status;
    if (!st) status = el('span', { class: 'muted small', text: 'not published' });
    else if (st.error) status = el('span', { class: 'small', style: 'color:var(--bad)', text: st.error });
    else status = el('span', { class: 'small' }, st.earlier ? '✓ published earlier · ' : '✓ ', el('a', { href: st.link, target: '_blank', rel: 'noopener', text: 'open' }), ' · ',
      el('a', { href: 'results.html?t=' + st.id, text: 'results' }));
    t.append(el('tr', {},
      el('td', {}, cb),
      el('td', { text: w.code }),
      el('td', { text: w.title }),
      el('td', { class: 'num', text: String(w.task.questions.length) }),
      el('td', {}, status),
      el('td', { style: 'text-align:right' }, el('button', { class: 'btn sm', onclick: () => editPackWorksheet(w) }, 'Preview / edit'))));
  });
  $('packPublish').textContent = `Publish selected (${packSel.size})`;
  $('packLinks').disabled = !Object.values(packStatus).some((s) => s && s.id);
}

$('packPublish').addEventListener('click', async () => {
  const key = getKey();
  if (!key) return confirmBox('Teacher key needed', 'Type your teacher key at the top of the page and press Connect first.', 'OK', null);
  const todo = pack.worksheets.filter((w) => packSel.has(w.code));
  if (!todo.length) return confirmBox('Nothing selected', 'Tick the worksheets you want to publish.', 'OK', null);
  const btn = $('packPublish');
  btn.disabled = true;
  let done = 0, failed = 0;
  for (const w of todo) {
    $('packProgress').textContent = `Publishing ${done + 1} of ${todo.length}: ${w.code} ${w.title}…`;
    const task = { ...w.task, showScore: $('pkScore').checked, showCorrectAnswers: $('pkCorrect').checked, allowResubmit: $('pkResubmit').checked };
    const prev = packStatus[w.code] && packStatus[w.code].id;
    try {
      const res = await apiPost({ action: 'publish', key, id: prev || null, task, pdfBase64: w.pdfBase64 });
      packStatus[w.code] = { id: res.id, link: linkFor(res.id) };
      rememberPublished(packKey(w), res.id);
    } catch (e) {
      // the task may have been deleted from the Sheet – try once as a new task
      if (prev && /not found/i.test(e.message)) {
        try {
          const res = await apiPost({ action: 'publish', key, id: null, task, pdfBase64: w.pdfBase64 });
          packStatus[w.code] = { id: res.id, link: linkFor(res.id) };
          rememberPublished(packKey(w), res.id);
        } catch (e2) { packStatus[w.code] = { error: e2.message }; failed++; }
      } else { packStatus[w.code] = { error: e.message }; failed++; }
    }
    done++;
    renderPack();
  }
  $('packProgress').textContent = `Finished: ${done - failed} published` + (failed ? `, ${failed} failed (see the table).` : '.');
  btn.disabled = false;
});

$('packLinks').addEventListener('click', () => {
  const rows = [['Skill', 'Worksheet', 'Student link']];
  pack.worksheets.forEach((w) => { const s = packStatus[w.code]; if (s && s.id) rows.push([w.code, w.title, s.link]); });
  const csv = rows.map((r) => r.map((v) => /[",\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n');
  const a = el('a', { href: URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), download: 'Student links.csv' });
  document.body.append(a); a.click(); a.remove();
});

async function editPackWorksheet(w) {
  const st = packStatus[w.code];
  state.id = st && st.id ? st.id : null;
  const t = w.task;
  $('title').value = t.title;
  $('instr').value = t.instructions || '';
  $('optScore').checked = $('pkScore').checked;
  $('optCorrect').checked = $('pkCorrect').checked;
  $('optResubmit').checked = $('pkResubmit').checked;
  state.questions = t.questions.map((q) => ({ ...q }));
  state.pdfChanged = true;
  await loadPdf(base64ToBytes(w.pdfBase64), true);
  state.dirty = false;
  $('publish').textContent = state.id ? 'Save changes' : 'Publish task';
}
