/* Promise list from a call (free tool). Uses the free checker's own reader
   (assets/checker.js) and runs in this tab; nothing is sent. */
(function (root, factory) {
  var api = factory(root.ProofaroChecker || (typeof require === 'function' ? require('./checker.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ProofaroPromises = api;
})(this, function (C) {
  var EXTRA = /\b(?:I|we)\s*(?:can|could|'ll|will|shall|am going to|'m going to|are going to|'re going to)\s+(?!be\b|see\b|try\b|talk\b|think\b|discuss\b)[a-z]+/i;
  var LETME = /\b(?:let me|I'll|I will)\s+(?:check|confirm|find out|look into|get back|follow up|send|share|ask)\b|\bget back to you\b/i;
  var DUE = /\b(?:today|tonight|tomorrow|this week|next week|this month|next month|end of (?:the )?(?:day|week|month|quarter)|EOD|EOW|by (?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
  function list(text) {
    var turns = C.parseLines(String(text || ''));
    var out = [];
    turns.forEach(function (t) {
      var s = (t.text || '').trim();
      if (!s || /\?\s*$/.test(s)) return;
      var f = C.extractFacts(s);
      var isPromise = f.promise || EXTRA.test(s) || LETME.test(s);
      if (!isPromise) return;
      if (/\b(?:if|maybe|might|perhaps|unless)\b/i.test(s) && !f.promise) return;
      if (/\b(?:will|'ll|can|could)\s+(?:see how|think|talk about|discuss|be happy|try)\b/i.test(s)) return;
      var owner = t.speaker || '';
      var actor = (f.actors || [])[0];
      if (actor && !actor.pronoun) owner = actor.name;
      else if (actor && /^you$/i.test(actor.name)) owner = '';
      var due = (f.dates || [])[0] ? f.dates[0].raw : ((s.match(DUE) || [])[0] || '');
      out.push({ owner: owner || 'Not clear who', text: s, due: due, timestamp: t.timestamp || '', speaker: t.speaker || '' });
    });
    return out;
  }
  return { list: list };
});

(function () {
  if (typeof document === 'undefined') return;
  var P = window.ProofaroPromises, C = window.ProofaroChecker;
  function $(id) { return document.getElementById(id); }
  var area = $('plTranscript'), out = $('plResult'), note = $('plFileNote');
  if (!area) return;
  function gc(n) { try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'events/promises_' + n, title: 'promises_' + n, event: true }); } catch (e) {} }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  var last = [];
  function render() {
    out.innerHTML = '';
    if (!area.value.trim()) return;
    last = P.list(area.value);
    var head = el('h2', 'resultsHead', last.length ? (last.length === 1 ? '1 promise' : last.length + ' promises') : 'No promises found');
    out.appendChild(head);
    if (!last.length) { out.appendChild(el('p', 'ndHint', 'Nothing in this transcript reads as a promise, like “I’ll send it Friday”.')); return; }
    var groups = {}, order = [];
    last.forEach(function (p) { if (!groups[p.owner]) { groups[p.owner] = []; order.push(p.owner); } groups[p.owner].push(p); });
    order.forEach(function (o) {
      out.appendChild(el('h3', 'plOwner', o));
      groups[o].forEach(function (p) {
        var card = el('div', 'plCard');
        var top = el('p', 'plTop'); top.appendChild(el('span', 'plDue', p.due ? 'Due: ' + p.due : 'No date said'));
        if (p.timestamp) top.appendChild(el('span', 'ts', ' · at ' + p.timestamp));
        card.appendChild(top);
        card.appendChild(el('p', 'plQuote', (p.speaker ? p.speaker + ': ' : '') + '“' + p.text + '”'));
        out.appendChild(card);
      });
    });
    var copy = el('button', 'smallBtn', 'Copy the list'); copy.type = 'button';
    copy.addEventListener('click', function () {
      var txt = order.map(function (o) { return o + '\n' + groups[o].map(function (p) { return '- ' + p.text + (p.due ? ' (due: ' + p.due + ')' : '') + (p.timestamp ? ' [' + p.timestamp + ']' : ''); }).join('\n'); }).join('\n\n');
      function done() { copy.textContent = 'Copied'; setTimeout(function () { copy.textContent = 'Copy the list'; }, 1600); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, done); else done();
      gc('copied');
    });
    var row = el('div', 'plCopyRow'); row.appendChild(copy); out.appendChild(row);
  }
  $('plRun').addEventListener('click', function () { render(); gc('listed'); });
  $('plExample').addEventListener('click', function () {
    area.value = '[00:30] Maya Chen: Where we need to land is four thousand eight hundred dollars a month.\n[01:10] JP: I will send the revised proposal by Friday.\n[01:40] Maya Chen: We\'ll get you the signed order form next Tuesday.\n[02:10] JP: Sounds good. Dana will set up onboarding for the new team.\n[02:30] Maya Chen: I can share the brand guidelines tomorrow.\n[03:00] JP: Let me check with finance and get back to you on the discount.';
    render(); gc('example');
  });
  var inp = $('plFile');
  inp.addEventListener('change', function () {
    var file = inp.files && inp.files[0]; inp.value = ''; if (!file) return; note.textContent = '';
    var r = new FileReader();
    r.onerror = function () { note.textContent = 'We couldn’t read that file. Try copying the text and pasting it instead.'; };
    r.onload = function () {
      C.importFileData(file.name, r.result).then(function (res) {
        if (res && res.ok) { area.value = res.text; render(); } else r.onerror();
      }, r.onerror);
    };
    r.readAsArrayBuffer(file);
  });
})();
