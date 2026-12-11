/* Notice deadline calculator (free tool). Runs in this tab; nothing is sent.
   Exposes a small pure core (window.ProofaroNotice / module.exports) so it
   can be tested in Node. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ProofaroNotice = api;
})(this, function () {
  var WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
    forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  function wordNum(w) {
    w = String(w || '').toLowerCase().replace(/-/g, ' ').trim();
    if (/^\d+$/.test(w)) return parseInt(w, 10);
    var parts = w.split(/\s+/), total = 0;
    for (var i = 0; i < parts.length; i++) { if (WORDS[parts[i]] === undefined) return null; total += WORDS[parts[i]]; }
    return parts.length ? total : null;
  }
  var NUMW = '(?:\\d{1,3}|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[-\\s](?:one|two|three|four|five|six|seven|eight|nine))?)';
  // "within fourteen (14) business days", "no later than 7 days after", "within 30 calendar days of"
  var CLAUSE = new RegExp('\\b(?:within|no later than|not later than|not more than|before the end of|in any event within)\\s+(' + NUMW + ')(?:\\s*\\((\\d{1,3})\\))?\\s+(business|working|calendar|clear)?\\s*(days?|weeks?|months?)\\b', 'i');
  function parseClause(text) {
    var m = String(text || '').match(CLAUSE);
    if (!m) return null;
    var n = m[2] ? parseInt(m[2], 10) : wordNum(m[1]);
    if (n == null || !(n > 0)) return null;
    var unit = m[4].toLowerCase().replace(/s$/, '');
    var kind = unit === 'day' ? ((m[3] || '').toLowerCase() === 'business' || (m[3] || '').toLowerCase() === 'working' ? 'business' : 'calendar') : unit;
    return { amount: n, unit: kind, quote: m[0] };
  }
  function addDays(d, n) { var x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; }
  function deadline(start, amount, unit) {
    if (unit === 'calendar') return addDays(start, amount);
    if (unit === 'week') return addDays(start, amount * 7);
    if (unit === 'business') {
      var d = new Date(start.getFullYear(), start.getMonth(), start.getDate()), left = amount;
      while (left > 0) { d = addDays(d, 1); var wd = d.getDay(); if (wd !== 0 && wd !== 6) left--; }
      return d;
    }
    if (unit === 'month') {
      var y = start.getFullYear(), mo = start.getMonth() + amount, day = start.getDate();
      var last = new Date(y, mo + 1, 0).getDate();
      return new Date(y, mo, Math.min(day, last));
    }
    return null;
  }
  function daysBetween(a, b) {
    var x = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()), y = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.round((y - x) / 86400000);
  }
  function parseDate(v) { var m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  return { parseClause: parseClause, deadline: deadline, daysBetween: daysBetween, parseDate: parseDate, wordNum: wordNum };
});

(function () {
  if (typeof document === 'undefined') return;
  var N = window.ProofaroNotice;
  function $(id) { return document.getElementById(id); }
  var clause = $('ndClause'), amount = $('ndAmount'), unit = $('ndUnit'), date = $('ndDate'), out = $('ndResult'), found = $('ndFound');
  if (!clause) return;
  function gc(n) { try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'events/notice_' + n, title: 'notice_' + n, event: true }); } catch (e) {} }
  var fmt = function (d) { return d.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }); };
  var UNIT_WORDS = { calendar: ['calendar day', 'calendar days'], business: ['business day', 'business days'], week: ['week', 'weeks'], month: ['month', 'months'] };
  function readClause() {
    found.textContent = '';
    if (!clause.value.trim()) return;
    var c = N.parseClause(clause.value);
    if (!c) { found.textContent = 'No notice period found in that text. Enter it below.'; return; }
    amount.value = c.amount; unit.value = c.unit;
    found.textContent = 'Found in your clause: “' + c.quote + '”';
  }
  function calc() {
    out.innerHTML = '';
    var start = N.parseDate(date.value), n = parseInt(amount.value, 10);
    if (!start || !(n > 0)) { out.innerHTML = '<p class="ndHint">Enter the notice period and the date to get your deadline.</p>'; return; }
    var end = N.deadline(start, n, unit.value), today = new Date();
    var left = N.daysBetween(today, end), u = UNIT_WORDS[unit.value][n === 1 ? 0 : 1];
    var status = left > 1 ? left + ' days from today' : left === 1 ? 'Tomorrow' : left === 0 ? 'Today' : (left === -1 ? 'Yesterday. The deadline has passed' : 'The deadline passed ' + (-left) + ' days ago');
    var box = document.createElement('div'); box.className = 'ndBox' + (left < 0 ? ' late' : left <= 3 ? ' soon' : '');
    var h = document.createElement('p'); h.className = 'ndBig'; h.textContent = 'Send written notice by ' + fmt(end) + '.';
    var s = document.createElement('p'); s.className = 'ndStatus'; s.textContent = status + '.';
    var how = document.createElement('p'); how.className = 'ndHow';
    how.textContent = n + ' ' + u + ' from ' + fmt(start) + ', counting the next day as day 1.' + (unit.value === 'business' ? ' Saturdays and Sundays are skipped; public holidays are not.' : '');
    if (end.getDay() === 0 || end.getDay() === 6) how.textContent += ' It falls on a weekend. Your contract may not move it, so send it the working day before to be safe.';
    box.appendChild(h); box.appendChild(s); box.appendChild(how);
    var copy = document.createElement('button'); copy.type = 'button'; copy.className = 'smallBtn'; copy.textContent = 'Copy reminder';
    var reminder = 'Send written notice by ' + fmt(end) + ' (' + n + ' ' + u + ' from ' + fmt(start) + ').';
    copy.addEventListener('click', function () {
      function done() { copy.textContent = 'Copied'; setTimeout(function () { copy.textContent = 'Copy reminder'; }, 1600); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(reminder).then(done, done); else done();
    });
    box.appendChild(copy);
    out.appendChild(box);
    gc('calculated');
  }
  clause.addEventListener('input', function () { readClause(); calc(); });
  [amount, unit, date].forEach(function (el) { el.addEventListener('input', calc); el.addEventListener('change', calc); });
  $('ndExample').addEventListener('click', function () {
    clause.value = 'The Contractor shall give the Employer written notice of any event likely to cause delay within fourteen (14) days of becoming aware of it, failing which the Contractor shall not be entitled to an extension of time.';
    var d = new Date(); d.setDate(d.getDate() - 5);
    date.value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    readClause(); calc(); gc('example');
  });
  calc();
})();
