/**
 * PDF Homework – Google Apps Script backend
 * ------------------------------------------
 * Paste this whole file into Extensions → Apps Script of a new Google Sheet,
 * change TEACHER_KEY below, then Deploy → New deployment → Web app
 * (Execute as: Me, Who has access: Anyone). See README.md for the full steps.
 *
 * What it stores (all in the Google Sheet / Drive of the account that deploys it):
 *   Tasks      – one row per homework task (title, PDF file id, answer key as JSON)
 *   Codes      – the student codes and their class. NO student names are ever sent here:
 *                the list matching codes to names stays on the teacher's own computer.
 *   Responses  – one row per student submission (student code, raw answers as JSON, score)
 *   HW - <title> – a readable sheet per task: one row per submission, one column per question
 *   PDFs are saved in a Drive folder called "PDF Homework files".
 */

// ⚠️ CHANGE THIS before deploying. Only someone who knows it can create tasks or see results.
const TEACHER_KEY = 'change-me';

const TASKS_SHEET = 'Tasks';
const RESPONSES_SHEET = 'Responses';
const CODES_SHEET = 'Codes';
const PDF_FOLDER_NAME = 'PDF Homework files';

/* ------------------------------------------------------------------ */
/* HTTP entry points                                                   */
/* ------------------------------------------------------------------ */

function doGet(e) {
  return handle_(function () {
    const p = (e && e.parameter) || {};
    switch (p.action) {
      case 'ping':
        return { ok: true, keySet: TEACHER_KEY !== 'change-me' };
      case 'task':
        return getTaskForStudent_(p.id);
      default:
        throw new Error('Unknown action');
    }
  });
}

function doPost(e) {
  return handle_(function () {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    switch (body.action) {
      case 'submit':
        return submit_(body);
      case 'checkCode':
        return checkCode_(body.code);
      case 'addCodes':
        requireKey_(body.key);
        return addCodes_(body.codes);
      case 'replaceCode':
        requireKey_(body.key);
        return replaceCode_(body.oldCode, body.newCode);
      case 'codes':
        requireKey_(body.key);
        return listCodes_();
      case 'checkKey':
        requireKey_(body.key);
        return { ok: true };
      case 'publish':
        requireKey_(body.key);
        return publish_(body);
      case 'tasks':
        requireKey_(body.key);
        return listTasks_();
      case 'teacherTask':
        requireKey_(body.key);
        return getTaskForTeacher_(body.id, body.withPdf);
      case 'results':
        requireKey_(body.key);
        return getResults_(body.id);
      default:
        throw new Error('Unknown action');
    }
  });
}

function handle_(fn) {
  let out;
  try {
    out = fn();
    if (out && out.ok === undefined) out.ok = true;
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function requireKey_(key) {
  if (TEACHER_KEY === 'change-me') throw new Error('The teacher key has not been set in the Apps Script yet.');
  if (String(key || '') !== TEACHER_KEY) throw new Error('Wrong teacher key.');
}

/* ------------------------------------------------------------------ */
/* Sheets & Drive helpers                                              */
/* ------------------------------------------------------------------ */

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name, header) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (header) {
      sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  }
  return sh;
}

function tasksSheet_() {
  return sheet_(TASKS_SHEET, ['Task ID', 'Title', 'Created', 'Updated', 'PDF file ID', 'Task JSON (answer key)']);
}

function responsesSheet_() {
  return sheet_(RESPONSES_SHEET, ['Timestamp', 'Task ID', 'Task title', 'Student code', 'Class', 'Score', 'Out of', 'Percent', 'Answers JSON']);
}

function codesSheet_() {
  return sheet_(CODES_SHEET, ['Student code', 'Class', 'Added', 'Active']);
}

/* ------------------------------------------------------------------ */
/* Student codes                                                       */
/* ------------------------------------------------------------------ */

// Codes are 7 characters from an alphabet without look-alikes (no 0/O, 1/I/L).
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{7}$/;

function normCode_(c) {
  return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function readCodes_() {
  const sh = codesSheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 4).getValues().map(function (r, i) {
    return { row: i + 2, code: String(r[0]).replace(/^'/, ''), className: String(r[1]).replace(/^'/, ''), active: r[3] === true || String(r[3]).toUpperCase() === 'TRUE' };
  });
}

function findCode_(code) {
  const c = normCode_(code);
  if (!CODE_RE.test(c)) return null;
  const all = readCodes_();
  for (let i = 0; i < all.length; i++) if (all[i].code === c) return all[i];
  return null;
}

function checkCode_(code) {
  const found = findCode_(code);
  if (!found || !found.active) {
    Utilities.sleep(800); // slows down anyone trying to guess codes
    throw new Error('That code was not recognised. Check it with your teacher.');
  }
  return { className: found.className };
}

function addCodes_(codes) {
  if (!Array.isArray(codes) || !codes.length) throw new Error('No codes to add.');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const existing = {};
    readCodes_().forEach(function (c) { existing[c.code] = true; });
    const now = new Date();
    const rows = [];
    codes.forEach(function (c) {
      const code = normCode_(c.code);
      if (!CODE_RE.test(code)) throw new Error('Bad code format: ' + c.code);
      if (existing[code]) throw new Error('Code already exists: ' + code);
      existing[code] = true;
      rows.push([safeCell_(code), safeCell_(String(c.className || '').slice(0, 40)), now, true]);
    });
    const sh = codesSheet_();
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, 4).setValues(rows);
    return { added: rows.length };
  } finally {
    lock.releaseLock();
  }
}

function replaceCode_(oldCode, newCode) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const old = findCode_(oldCode);
    if (!old) throw new Error('Old code not found.');
    const n = normCode_(newCode);
    if (!CODE_RE.test(n)) throw new Error('Bad code format.');
    if (findCode_(n)) throw new Error('New code already exists.');
    const sh = codesSheet_();
    sh.getRange(old.row, 4, 1, 1).setValues([[false]]);
    sh.appendRow([safeCell_(n), safeCell_(old.className), new Date(), true]);
    return { replaced: true };
  } finally {
    lock.releaseLock();
  }
}

function listCodes_() {
  return { codes: readCodes_().map(function (c) { return { code: c.code, className: c.className, active: c.active }; }) };
}

function pdfFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PDF_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* deleted – make a new one */ }
  }
  const folder = DriveApp.createFolder(PDF_FOLDER_NAME);
  props.setProperty('PDF_FOLDER_ID', folder.getId());
  return folder;
}

function findTaskRow_(id) {
  if (!id) throw new Error('Missing task id.');
  const sh = tasksSheet_();
  const last = sh.getLastRow();
  if (last < 2) return null;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) {
      const row = i + 2;
      const v = sh.getRange(row, 1, 1, 6).getValues()[0];
      return { row: row, id: v[0], title: v[1], created: v[2], updated: v[3], pdfFileId: v[4], task: JSON.parse(v[5]) };
    }
  }
  return null;
}

// Store text typed by students exactly as typed: the leading apostrophe stops
// Sheets turning "3/4" into a date or running anything starting with "=" as a formula.
function safeCell_(v) {
  const s = String(v == null ? '' : v);
  return s === '' ? '' : "'" + s;
}

function newId_() {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

function publish_(body) {
  const task = cleanTask_(body.task);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = tasksSheet_();
    const now = new Date();
    let existing = body.id ? findTaskRow_(body.id) : null;
    let pdfFileId = existing ? existing.pdfFileId : '';
    if (body.pdfBase64) {
      const bytes = Utilities.base64Decode(body.pdfBase64);
      const blob = Utilities.newBlob(bytes, 'application/pdf', (task.title || 'homework') + '.pdf');
      pdfFileId = pdfFolder_().createFile(blob).getId();
    }
    if (!pdfFileId) throw new Error('No PDF was uploaded.');
    const json = JSON.stringify(task);
    if (json.length > 49000) throw new Error('This task has too many questions to store in one cell (limit about 300).');
    if (existing) {
      sh.getRange(existing.row, 2, 1, 5).setValues([[safeCell_(task.title), existing.created, now, pdfFileId, json]]);
      return { id: existing.id, updated: true };
    }
    const id = newId_();
    sh.appendRow([id, safeCell_(task.title), now, now, pdfFileId, json]);
    return { id: id, updated: false };
  } finally {
    lock.releaseLock();
  }
}

function cleanTask_(t) {
  if (!t || !Array.isArray(t.questions) || !t.questions.length) throw new Error('The task has no answer boxes.');
  return {
    title: String(t.title || 'Untitled homework').slice(0, 200),
    instructions: String(t.instructions || '').slice(0, 2000),
    showScore: t.showScore !== false,
    showCorrectAnswers: !!t.showCorrectAnswers,
    allowResubmit: t.allowResubmit !== false,
    pageCount: Number(t.pageCount) || 1,
    questions: t.questions.map(function (q, i) {
      return {
        id: String(q.id || ('q' + (i + 1))),
        label: String(q.label || (i + 1)).slice(0, 20),
        page: Number(q.page) || 1,
        x: Number(q.x), y: Number(q.y), w: Number(q.w), h: Number(q.h),
        type: q.type === 'text' ? 'text' : 'number',
        answer: String(q.answer == null ? '' : q.answer).slice(0, 300),
        tolerance: Math.abs(Number(q.tolerance) || 0),
        marks: Math.max(0, Number(q.marks) || 1),
        skill: String(q.skill || '').slice(0, 60)
      };
    })
  };
}

function studentView_(task) {
  // Everything except the answers.
  return {
    title: task.title,
    instructions: task.instructions,
    showScore: task.showScore,
    showCorrectAnswers: task.showCorrectAnswers,
    allowResubmit: task.allowResubmit,
    pageCount: task.pageCount,
    questions: task.questions.map(function (q) {
      return { id: q.id, label: q.label, page: q.page, x: q.x, y: q.y, w: q.w, h: q.h, type: q.type, marks: q.marks };
    })
  };
}

function pdfBase64_(fileId) {
  return Utilities.base64Encode(DriveApp.getFileById(fileId).getBlob().getBytes());
}

function getTaskForStudent_(id) {
  const t = findTaskRow_(id);
  if (!t) throw new Error('Homework task not found. Check the link with your teacher.');
  return { id: t.id, task: studentView_(t.task), pdfBase64: pdfBase64_(t.pdfFileId) };
}

function getTaskForTeacher_(id, withPdf) {
  const t = findTaskRow_(id);
  if (!t) throw new Error('Task not found.');
  const out = { id: t.id, task: t.task };
  if (withPdf) out.pdfBase64 = pdfBase64_(t.pdfFileId);
  return out;
}

function listTasks_() {
  const sh = tasksSheet_();
  const last = sh.getLastRow();
  if (last < 2) return { tasks: [] };
  const rows = sh.getRange(2, 1, last - 1, 6).getValues();
  const counts = {};
  const rs = responsesSheet_();
  if (rs.getLastRow() >= 2) {
    rs.getRange(2, 2, rs.getLastRow() - 1, 1).getValues().forEach(function (r) {
      counts[r[0]] = (counts[r[0]] || 0) + 1;
    });
  }
  return {
    tasks: rows.map(function (r) {
      let n = 0;
      try { n = JSON.parse(r[5]).questions.length; } catch (err) {}
      return { id: r[0], title: r[1], created: r[2], updated: r[3], questions: n, submissions: counts[r[0]] || 0 };
    }).reverse()
  };
}

function submit_(body) {
  const t = findTaskRow_(body.id);
  if (!t) throw new Error('Homework task not found.');
  const student = findCode_(body.code);
  if (!student || !student.active) throw new Error('That student code was not recognised. Check it with your teacher.');
  const code = student.code;
  const cls = student.className;
  const answers = body.answers || {};
  const task = t.task;

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const rs = responsesSheet_();
    if (!task.allowResubmit && rs.getLastRow() >= 2) {
      const prev = rs.getRange(2, 2, rs.getLastRow() - 1, 3).getValues();
      for (let i = 0; i < prev.length; i++) {
        if (String(prev[i][0]) === String(t.id) && String(prev[i][2]).replace(/^'/, '') === code) {
          throw new Error('You have already submitted this homework.');
        }
      }
    }

    const marked = markAll(task, answers);
    const raw = {};
    task.questions.forEach(function (q) { raw[q.id] = String(answers[q.id] == null ? '' : answers[q.id]).slice(0, 200); });
    const now = new Date();
    const pct = marked.total ? Math.round((marked.score / marked.total) * 1000) / 10 : 0;
    rs.appendRow([now, t.id, safeCell_(task.title), safeCell_(code), safeCell_(cls), marked.score, marked.total, pct, JSON.stringify(raw)]);
    writeReadableRow_(t, task, now, code, cls, marked, raw, pct);

    const reply = { submitted: true };
    if (task.showScore) {
      reply.score = marked.score;
      reply.total = marked.total;
      reply.results = marked.results.map(function (r) {
        const o = { id: r.id, correct: r.correct };
        if (task.showCorrectAnswers) o.answer = r.expected;
        return o;
      });
    }
    return reply;
  } finally {
    lock.releaseLock();
  }
}

function writeReadableRow_(t, task, now, code, cls, marked, raw, pct) {
  const sheetName = ('HW - ' + task.title).replace(/[\[\]\*\?\/\\:]/g, ' ').slice(0, 80) + ' (' + t.id + ')';
  const header = ['Timestamp', 'Student code', 'Class', 'Score', 'Out of', 'Percent'];
  task.questions.forEach(function (q) { header.push('Q' + q.label); header.push('Q' + q.label + ' ✓'); });
  const sh = sheet_(sheetName, header);
  if (sh.getLastColumn() < header.length) {
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  }
  const row = [now, safeCell_(code), safeCell_(cls), marked.score, marked.total, pct];
  marked.results.forEach(function (r) { row.push(safeCell_(raw[r.id])); row.push(r.correct ? '✓' : (r.blank ? '–' : '✗')); });
  sh.appendRow(row);
}

function getResults_(id) {
  const t = findTaskRow_(id);
  if (!t) throw new Error('Task not found.');
  const rs = responsesSheet_();
  const subs = [];
  if (rs.getLastRow() >= 2) {
    rs.getRange(2, 1, rs.getLastRow() - 1, 9).getValues().forEach(function (r) {
      if (String(r[1]) !== String(id)) return;
      let answers = {};
      try { answers = JSON.parse(r[8]); } catch (err) {}
      subs.push({ time: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), code: String(r[3]).replace(/^'/, ''), className: String(r[4]).replace(/^'/, ''), answers: answers });
    });
  }
  return { id: t.id, task: t.task, submissions: subs };
}

/* ------------------------------------------------------------------ */
/* Marking – the same logic is in js/marking.js for the results page.  */
/* Keep the two copies in step if you change one.                      */
/* ------------------------------------------------------------------ */

function normText(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/[×✕]/g, '*')
    .replace(/÷/g, '/')
    .replace(/\s+/g, '')
    .replace(/\.$/, '');
}

function parseNum(s) {
  let t = String(s == null ? '' : s).trim().toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/÷/g, '/');
  if (!t) return null;
  t = t.replace(/^[a-z]\w*\s*=\s*/, '');              // "x = 3" → "3"
  t = t.replace(/^\$\s*/, '').replace(/^-\s*\$\s*/, '-'); // $12.50
  t = t.replace(/(\d),(?=\d{3}(\D|$))/g, '$1');        // 1,000 → 1000
  t = t.replace(/\s*(%|°|degrees?|units?|[a-z]{1,3}[²³23]?)$/, ''); // trailing units
  t = t.trim();
  let m = t.match(/^(-?)(\d+)\s+(\d+)\s*\/\s*(\d+)$/); // mixed number 1 1/2
  if (m) {
    const v = Number(m[2]) + Number(m[3]) / Number(m[4]);
    return m[1] ? -v : v;
  }
  m = t.match(/^(-?\d*\.?\d+)\s*\/\s*(-?\d*\.?\d+)$/);  // fraction
  if (m) {
    const d = Number(m[2]);
    return d === 0 ? null : Number(m[1]) / d;
  }
  t = t.replace(/\s+/g, '');
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/.test(t)) return Number(t);
  return null;
}

function markOne(q, given) {
  const g = String(given == null ? '' : given).trim();
  const alts = String(q.answer == null ? '' : q.answer).split('|').map(function (a) { return a.trim(); }).filter(function (a) { return a !== ''; });
  if (!g) return { correct: false, blank: true };
  let correct = false;
  if (q.type === 'number') {
    const v = parseNum(g);
    if (v !== null) {
      const tol = Math.max(Math.abs(Number(q.tolerance) || 0), 1e-9);
      correct = alts.some(function (a) {
        const target = parseNum(a);
        return target !== null && Math.abs(v - target) <= tol + 1e-12;
      });
    }
    if (!correct) {
      const ng = normText(g);
      correct = alts.some(function (a) { return normText(a) === ng; });
    }
  } else {
    const n = normText(g);
    correct = alts.some(function (a) { return normText(a) === n; });
  }
  return { correct: correct, blank: false };
}

function markAll(task, answers) {
  let score = 0, total = 0;
  const results = task.questions.map(function (q) {
    const r = markOne(q, answers ? answers[q.id] : '');
    const marks = Number(q.marks) || 1;
    total += marks;
    if (r.correct) score += marks;
    return { id: q.id, correct: r.correct, blank: r.blank, expected: String(q.answer || '').split('|')[0].trim() };
  });
  return { score: score, total: total, results: results };
}
