// Generated from apps-script/Code.gs – the same marking rules the server uses.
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

export { normText, parseNum, markOne, markAll };
