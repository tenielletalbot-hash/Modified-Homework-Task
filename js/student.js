import { apiGet, apiPost, renderPdf, base64ToBytes, el, confirmBox, isConfigured } from './common.js';

const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('t');
const DRAFT = 'pdfhw.draft.' + id;
const SESSION = 'pdfhw.code';   // sessionStorage: forgotten when the browser is closed

let code = '';                   // verified student code

let task = null;
const inputs = {};      // qid -> input element
let locked = false;

function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
function sGet() { try { return sessionStorage.getItem(SESSION) || ''; } catch (e) { return ''; } }
function sSet(v) { try { sessionStorage.setItem(SESSION, v); } catch (e) {} }
const norm = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const fmt = (c) => (c.length === 7 ? c.slice(0, 4) + '-' + c.slice(4) : c);

function fail(msg) {
  $('loading').classList.add('hidden');
  $('error').textContent = msg;
  $('error').classList.remove('hidden');
}

async function start() {
  if (!id) return fail('This link is missing the homework code. Ask your teacher for the full link.');
  if (!isConfigured()) return fail('This homework site has not been set up yet. Please tell your teacher.');
  let res;
  try {
    res = await apiGet({ action: 'task', id });
  } catch (e) {
    return fail(e.message);
  }
  task = res.task;
  document.title = task.title;
  $('hdrTitle').textContent = task.title;
  $('title').textContent = task.title;
  $('instr').textContent = task.instructions || '';
  $('instr').classList.toggle('hidden', !task.instructions);


  $('loading').classList.add('hidden');
  $('intro').classList.remove('hidden');

  const { pages } = await renderPdf(base64ToBytes(res.pdfBase64), $('pages'));
  // Reading order: page, then top-to-bottom, then left-to-right – so Tab moves naturally.
  const ordered = [...task.questions].sort((a, b) => a.page - b.page || (Math.abs(a.y - b.y) < 0.012 ? a.x - b.x : a.y - b.y));
  ordered.forEach((q) => {
    const p = pages[q.page - 1];
    if (!p) return;
    const inp = el('input', {
      class: 'ainput', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
      'aria-label': 'Question ' + q.label, 'data-q': q.id,
      style: `left:${q.x * 100}%;top:${q.y * 100}%;width:${q.w * 100}%;height:${q.h * 100}%`
    });
    inp.addEventListener('input', () => { clearMark(q.id); saveDraft(); progress(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const i = ordered.indexOf(q);
        const next = ordered[i + 1] && inputs[ordered[i + 1].id];
        if (next) next.focus(); else $('submit').focus();
      }
    });
    p.overlay.append(inp);
    inputs[q.id] = inp;
  });
  pages.forEach((p) => new ResizeObserver(() => sizeFonts(p.overlay)).observe(p.el));
  $('codeBtn').addEventListener('click', () => checkCode());
  $('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') checkCode(); });
  $('code').addEventListener('input', () => { if (code && norm($('code').value) !== code) { code = ''; $('codeStatus').textContent = ''; } });
  const remembered = sGet();
  if (remembered) { $('code').value = fmt(remembered); checkCode(true); }
  $('bar').classList.remove('hidden');
  $('submit').addEventListener('click', submit);
  progress();
}

function sizeFonts(overlay) {
  overlay.querySelectorAll('.ainput').forEach((inp) => {
    const h = inp.getBoundingClientRect().height;
    inp.style.fontSize = Math.max(11, Math.min(22, h * 0.62)) + 'px';
  });
}

function collect() {
  const answers = {};
  for (const [qid, inp] of Object.entries(inputs)) answers[qid] = inp.value.trim();
  return answers;
}

async function checkCode(quiet) {
  const c = norm($('code').value);
  const st = $('codeStatus');
  if (c.length !== 7) { st.textContent = 'Codes have 7 letters and numbers, like K7QF-2M8.'; st.style.color = 'var(--bad)'; return false; }
  st.textContent = 'Checking…'; st.style.color = 'var(--ink-3)';
  try {
    const res = await apiPost({ action: 'checkCode', code: c });
    code = c;
    sSet(c);
    $('code').value = fmt(c);
    st.textContent = '✓ Code accepted' + (res.className ? ' – class ' + res.className : '') + '.';
    st.style.color = 'var(--good)';
    // Bring back answers saved earlier on this device, but only for this same code.
    const draft = load(DRAFT);
    if (draft && draft.code === c && draft.answers) {
      for (const [qid, v] of Object.entries(draft.answers)) if (inputs[qid] && !inputs[qid].value) inputs[qid].value = v;
      progress();
    }
    saveDraft();
    return true;
  } catch (e) {
    code = '';
    if (!quiet) { st.textContent = e.message; st.style.color = 'var(--bad)'; } else st.textContent = '';
    return false;
  }
}

function saveDraft() {
  if (code) store(DRAFT, { code, answers: collect() });   // never saved before a code is checked
}

function progress() {
  const vals = Object.values(inputs);
  const done = vals.filter((i) => i.value.trim()).length;
  $('progText').textContent = `${done} of ${vals.length} answered`;
  $('progFill').style.width = (vals.length ? (done / vals.length) * 100 : 0) + '%';
}

function clearMark(qid) {
  const inp = inputs[qid];
  inp.classList.remove('right', 'wrong');
  inp.parentElement.querySelectorAll(`[data-for="${qid}"]`).forEach((n) => n.remove());
}

async function submit() {
  if (locked) return;
  if (!code && !(await checkCode())) {
    $('code').focus();
    $('code').scrollIntoView({ block: 'center', behavior: 'smooth' });
    await confirmBox('Student code needed', 'Type the student code from your slip at the top of the page, then press Check code.', 'OK', null);
    return;
  }
  const answers = collect();
  const blanks = Object.values(answers).filter((v) => !v).length;
  const msg = blanks
    ? `You have ${blanks} empty box${blanks > 1 ? 'es' : ''}. Submit anyway?`
    : 'Ready to hand in your homework?';
  if (!(await confirmBox('Submit homework', msg, 'Submit', 'Keep working'))) return;

  const btn = $('submit');
  btn.disabled = true; btn.textContent = 'Submitting…';
  try {
    const res = await apiPost({ action: 'submit', id, code, answers });
    try { localStorage.removeItem(DRAFT); } catch (e) {}
    showResult(res);
  } catch (e) {
    await confirmBox('Could not submit', e.message + ' Your answers are still saved on this device – try again in a moment.', 'OK', null);
    btn.textContent = 'Submit homework';
  } finally {
    btn.disabled = false;
  }
}

function showResult(res) {
  const card = $('resultCard');
  card.innerHTML = '';
  card.classList.remove('hidden');
  if (res.score != null) {
    const pct = res.total ? Math.round((res.score / res.total) * 100) : 0;
    card.append(el('div', { class: 'scorebanner' },
      el('div', { class: 'bignum', text: `${res.score} / ${res.total}` }),
      el('div', {},
        el('strong', { text: `Submitted – ${pct}%` }),
        el('div', { class: 'small muted', text: task.allowResubmit ? 'Correct answers are green, wrong ones red. You can fix the red ones and submit again.' : 'Correct answers are green, wrong ones red.' }))));
    res.results.forEach((r) => {
      const inp = inputs[r.id];
      if (!inp) return;
      clearMark(r.id);
      inp.classList.add(r.correct ? 'right' : 'wrong');
      const overlay = inp.parentElement;
      const left = parseFloat(inp.style.left) + parseFloat(inp.style.width);
      overlay.append(el('span', { class: 'mark ' + (r.correct ? 'right' : 'wrong'), 'data-for': r.id, 'aria-hidden': 'true',
        style: `left:calc(${left}% + 3px);top:${inp.style.top};font-size:${inp.style.fontSize || '14px'}`, text: r.correct ? '✓' : '✗' }));
      if (!r.correct && r.answer != null && r.answer !== '') {
        overlay.append(el('span', { class: 'expected', 'data-for': r.id,
          style: `left:${inp.style.left};top:calc(${parseFloat(inp.style.top) + parseFloat(inp.style.height)}% + 2px)`, text: 'Answer: ' + r.answer }));
      }
    });
  } else {
    card.append(el('div', { class: 'notice good', style: 'margin:0' }, el('strong', { text: 'Homework submitted. ' }), 'Your teacher will see your answers.'));
  }
  if (!task.allowResubmit) {
    locked = true;
    Object.values(inputs).forEach((i) => { i.readOnly = true; });
    $('bar').classList.add('hidden');
  } else {
    $('submit').textContent = 'Resubmit';
  }
  card.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

start();
