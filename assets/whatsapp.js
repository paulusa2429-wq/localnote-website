/*
 * Proofaro WhatsApp mode — parser, agreement engine and checker for the free
 * web checker (Feature B) plus the Lock-it-in / Get-paid templates (Feature C).
 *
 * Rule-based, no AI model, same engine family as assets/checker.js. Everything
 * runs in the browser; nothing is uploaded or stored. The meeting checker in
 * checker.js is NOT touched by this file — WhatsApp mode is a sibling module
 * loaded only by the WhatsApp surfaces.
 *
 * A value is AGREED when one party states it and the OTHER party accepts it in
 * a later message within 48 hours. Offered-but-not-accepted values can only
 * ever produce Low flags ("Offered, not clearly accepted"), never High.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ProofaroWhatsApp = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /* ---------------- small helpers ---------------- */
  function cleanLine(s) {
    return String(s == null ? '' : s)
      .replace(/[\u200e\u200f\ufeff]/g, '')
      .replace(/[\u202f\u00a0]/g, ' ');
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
  var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
    january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, sept: 9, october: 10, november: 11, december: 12 };
  var MONTH_NAMES = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* ---------------- currencies & numbers (B6) ---------------- */
  var CURR_BY_TOKEN = { '\u20B9': 'INR', 'rs': 'INR', 'rs.': 'INR', 'inr': 'INR', 'rupees': 'INR', '$': 'USD', 'usd': 'USD', 'dollars': 'USD',
    '\u00A3': 'GBP', 'gbp': 'GBP', 'pounds': 'GBP', '\u20AC': 'EUR', 'eur': 'EUR', 'euros': 'EUR', 'aed': 'AED', 'dirhams': 'AED', 'r$': 'BRL', 'brl': 'BRL' };
  var CURR_SYMBOL = { INR: '\u20B9', USD: '$', GBP: '\u00A3', EUR: '\u20AC', AED: 'AED ', BRL: 'R$' };
  var SCALE = { k: 1e3, lakh: 1e5, l: 1e5, cr: 1e7, crore: 1e7 };

  /* Locale-aware: the LAST separator is the decimal one when both appear;
     a dot followed by exactly 3-digit groups is a thousands separator
     (R$ 3.500, 2.000 €); commas are thousands in 40,000 and in Indian
     grouping (1,50,000), but a decimal comma in 3,50. */
  function parseNum(s) {
    if (s == null) return null;
    s = String(s).trim();
    var hasDot = s.indexOf('.') >= 0, hasComma = s.indexOf(',') >= 0;
    if (hasDot && hasComma) {
      if (s.lastIndexOf('.') > s.lastIndexOf(',')) s = s.replace(/,/g, '');
      else s = s.replace(/\./g, '').replace(',', '.');
    } else if (hasComma) {
      var parts = s.split(',');
      if (parts.length > 2) s = s.replace(/,/g, '');
      else if (/^\d{1,3}$/.test(parts[0]) && /^\d{3}$/.test(parts[1])) s = s.replace(/,/g, '');
      else s = s.replace(',', '.');
    } else if (hasDot) {
      if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    }
    var v = parseFloat(s);
    return isFinite(v) ? v : null;
  }
  function fmtNum(v) {
    var s = String(Math.round(v * 100) / 100);
    return s.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
  }
  function fmtMoney(v, currency) {
    var n = fmtNum(v);
    if (/^\d+$/.test(n) && n.length > 3) {
      if (currency === 'INR') {
        var head = n.slice(0, -3), tail = n.slice(-3);
        n = (head ? head.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' : '') + tail;
      } else {
        n = n.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      }
    }
    return (currency && CURR_SYMBOL[currency] ? CURR_SYMBOL[currency] : '') + n;
  }

  var SMALL = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
    fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  /* English number words -> value ("forty thousand", "five hundred", "two lakh").
     Hindi number words are out of scope (spec B6). */
  function wordsToNumber(words) {
    var toks = words.toLowerCase().split(/[\s-]+/).filter(Boolean), total = 0, cur = 0, any = false;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (t === 'and') continue;
      if (SMALL[t] != null) { cur += SMALL[t]; any = true; }
      else if (t === 'hundred') { cur = (cur || 1) * 100; any = true; }
      else if (t === 'thousand') { total += (cur || 1) * 1e3; cur = 0; any = true; }
      else if (t === 'lakh') { total += (cur || 1) * 1e5; cur = 0; any = true; }
      else if (t === 'crore') { total += (cur || 1) * 1e7; cur = 0; any = true; }
      else if (t === 'million') { total += (cur || 1) * 1e6; cur = 0; any = true; }
      else return null;
    }
    return any ? total + cur : null;
  }

  /* ---------------- chat parsing (B3, formats F1-F10) ---------------- */
  var HDR_ANDROID = /^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([aA]\.? ?[mM]\.?|[pP]\.? ?[mM]\.?)?\s*[-\u2013\u2014]\s*(.*)$/;
  var HDR_IOS = /^\[(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([aA]\.? ?[mM]\.?|[pP]\.? ?[mM]\.?)?\]\s*(.*)$/;

  var SKIP_PATTERNS = [
    /end-to-end encrypted/i,
    /^<?media omitted>?$/i,
    /^(image|photo|video|audio|voice message|sticker|gif|document) omitted$/i,
    /^<attached:/i,
    /^this message was deleted/i,
    /^you deleted this message/i,
    /^missed (voice|video) call/i,
    /^missed call/i,
    /created group/i,
    /changed the subject/i,
    /changed this group/i,
    /\bjoined using this group/i,
    /\bwas added\b/i,
    /\badded you\b/i,
    /\bleft$/i
  ];
  function isSkipped(text) {
    var t = text.trim();
    for (var i = 0; i < SKIP_PATTERNS.length; i++) if (SKIP_PATTERNS[i].test(t)) return true;
    return false;
  }

  function detectOrder(pairs, forced, hint) {
    if (forced === 'DMY' || forced === 'MDY') return { order: forced, ambiguous: false };
    var dmy = false, mdy = false;
    pairs.forEach(function (p) { if (p[0] > 12) dmy = true; if (p[1] > 12) mdy = true; });
    if (dmy) return { order: 'DMY', ambiguous: false };
    if (mdy) return { order: 'MDY', ambiguous: false };
    /* Ambiguous (12/11): a chat that talks in ₹/lakh, R$ or € is a
       day/month chat — never let the browser locale flip it to month/day. */
    if (hint === 'DMY') return { order: 'DMY', ambiguous: true };
    var loc = 'en-GB';
    try { loc = (typeof navigator !== 'undefined' && navigator.language) || (typeof Intl !== 'undefined' && Intl.DateTimeFormat().resolvedOptions().locale) || 'en-GB'; } catch (e) {}
    return { order: /^en[-_]US/i.test(loc) ? 'MDY' : 'DMY', ambiguous: true };
  }

  function parseChat(text, opts) {
    opts = opts || {};
    var lines = String(text || '').split(/\r?\n/).map(cleanLine);
    var pairs = [], i, m;
    for (i = 0; i < lines.length; i++) {
      m = lines[i].match(HDR_ANDROID) || lines[i].match(HDR_IOS);
      if (m) pairs.push([parseInt(m[1], 10), parseInt(m[2], 10)]);
    }
    var hint = null;
    if (/\u20B9|\bRs\.?\b|\bINR\b|lakh|crore/i.test(text || '') || /R\$|\u20AC|\bEUR\b/.test(text || '')) hint = 'DMY';
    var det = detectOrder(pairs, opts.dateOrder || null, hint);
    var messages = [], skipped = 0, headers = 0, cur = null;
    function flush() { if (cur) { messages.push(cur); cur = null; } }
    for (i = 0; i < lines.length; i++) {
      var line = lines[i];
      m = line.match(HDR_ANDROID) || line.match(HDR_IOS);
      if (m) {
        headers++;
        flush();
        var a = parseInt(m[1], 10), b = parseInt(m[2], 10);
        var day = det.order === 'DMY' ? a : b, mon = det.order === 'DMY' ? b : a;
        var yr = parseInt(m[3], 10); if (yr < 100) yr += 2000;
        var hh = parseInt(m[4], 10), mm = parseInt(m[5], 10);
        var ap = m[7] ? m[7].toLowerCase().replace(/[.\s]/g, '') : null;
        if (ap === 'pm' && hh < 12) hh += 12;
        if (ap === 'am' && hh === 12) hh = 0;
        var rest = m[8] || '';
        var ci = rest.indexOf(': ');
        var sender = null, body = rest;
        if (ci > 0 && ci < 60) { sender = rest.slice(0, ci).trim(); body = rest.slice(ci + 2); }
        cur = { date: fmtDate(yr, mon, day), time: pad2(hh) + ':' + pad2(mm),
          minutes: Date.UTC(yr, mon - 1, day, hh, mm) / 60000,
          sender: sender, text: body, system: sender == null };
      } else if (cur) {
        cur.text += '\n' + line; /* multi-line messages stay together (F7) */
      }
    }
    flush();
    var out = [];
    messages.forEach(function (msg) {
      msg.text = msg.text.replace(/\s*<this message was edited>\s*/gi, '').trim();
      if (msg.system || isSkipped(msg.text)) { skipped++; return; }
      out.push(msg);
    });
    var senders = [];
    out.forEach(function (msg) { if (senders.indexOf(msg.sender) < 0) senders.push(msg.sender); });
    return { messages: out, senders: senders, skipped: skipped, headers: headers,
      dateOrder: det.order, dateAmbiguous: det.ambiguous,
      looksValid: headers > 0 && out.length > 0,
      tooLong: out.length > 200000 };
  }

  /* ---------------- fact extraction ---------------- */
  var STOP = { the: 1, a: 1, an: 1, and: 1, or: 1, for: 1, of: 1, to: 1, in: 1, on: 1, at: 1, by: 1, is: 1, are: 1, was: 1, will: 1, be: 1,
    it: 1, this: 1, that: 1, with: 1, i: 1, we: 1, you: 1, my: 1, our: 1, your: 1, me: 1, hi: 1, hello: 1, please: 1, thanks: 1, thank: 1,
    total: 1, final: 1, amount: 1, price: 1, cost: 1, quote: 1, quoted: 1, charges: 1, charge: 1, quoting: 1, sir: 1, ji: 1, ok: 1, okay: 1,
    yes: 1, no: 1, if: 1, so: 1, as: 1, per: 1, only: 1, all: 1, done: 1, work: 1, job: 1, payment: 1, pay: 1, paid: 1 };
  var GENERIC_ITEM = { work: 1, job: 1, project: 1, payment: 1, money: 1, full: 1, complete: 1, completion: 1, service: 1, services: 1, thing: 1, stuff: 1 };
  function contentTokens(s) {
    return String(s || '').toLowerCase().replace(/[^a-z\u00E0-\u00FF\u0900-\u097F\s]/g, ' ').split(/\s+/)
      .filter(function (w) { return w.length >= 3 && !STOP[w]; });
  }
  function itemLabel(clause, spanStart) {
    var before = clause.slice(0, spanStart).replace(/[:\-\u2013\u2014]\s*$/, '');
    return contentTokens(before).slice(-3).join(' ');
  }
  function labelTokens(item) {
    return contentTokens(item).filter(function (w) { return !GENERIC_ITEM[w]; });
  }
  function tokensIntersect(a, b) {
    for (var i = 0; i < a.length; i++) if (!GENERIC_ITEM[a[i]] && b.indexOf(a[i]) >= 0) return true;
    return false;
  }
  /* Two facts are about the same item when their labels share a word and
     neither label has a distinguishing word the other lacks:
     "kitchen renovation" ~ "kitchen" (one-sided shortening) match;
     "kitchen renovation" vs "bathroom renovation" and "car repair" vs
     "car wash" (two-sided differences) do not. */
  function labelMatch(la, lb) {
    if (!la.length || !lb.length) return true;
    var shared = la.filter(function (t) { return lb.indexOf(t) >= 0; });
    if (!shared.length) return false;
    var diffA = la.filter(function (t) { return lb.indexOf(t) < 0; });
    var diffB = lb.filter(function (t) { return la.indexOf(t) < 0; });
    return !(diffA.length && diffB.length);
  }
  var SINGULAR_EXCEPTIONS = { shelves: 'shelf', halves: 'half' };
  function singular(w) {
    if (SINGULAR_EXCEPTIONS[w]) return SINGULAR_EXCEPTIONS[w];
    if (/(ches|shes|xes|sses)$/.test(w)) return w.replace(/es$/, '');
    if (/ies$/.test(w)) return w.replace(/ies$/, 'y');
    if (/s$/.test(w) && !/ss$/.test(w)) return w.replace(/s$/, '');
    return w;
  }

  /* ---------------- quantity vocabulary ----------------
     Quantities are counted in whatever unit the job uses, so the vocabulary
     has two layers:
     (1) QTY_NAMED — the units freelancers actually invoice, by category:
         fit-out & trades (lights, fans, switches, sockets, panels, taps,
         cabinets…), events & catering (chairs, guests, plates…), furniture,
         deliverables (pages, logos, prints…), time (days, hours, weeks…).
     (2) A generic "<number> <plural noun>" pass for anything the list
         misses, admitted by countableNoun(): the noun must not be a
         currency word, a dimension, an occurrence word ("3 times") or an
         abstract noun, and the number must not belong to an amount.
         A quantity only ever flags when the chat and the document name the
         SAME unit, so a stray generic noun costs at most a row in the
         agreements list — never a false High on its own. */
  var QTY_NAMED_RE = 'chairs?|seats?|tiles?|boxes?|units?|items?|guests?|rooms?|days?|people|persons?|pcs|pieces?|hours?|weeks?|months?|nights?|tables?|doors?|windows?' +
    '|lights?|fans?|switches?|sockets?|outlets?|panels?|points?|fixtures?|bulbs?|lamps?' +
    '|taps?|sinks?|toilets?|showers?|cabinets?|shelves|shelf|wardrobes?|curtains?|blinds?' +
    '|plates?|glasses?|cups?|bottles?|beds?|sofas?|desks?|stools?|benches?' +
    '|cameras?|speakers?|machines?|pages?|photos?|videos?|logos?|banners?|posters?|prints?|tickets?';
  var QTY_NAMED_SET = {};
  QTY_NAMED_RE.split('|').forEach(function (alt) {
    QTY_NAMED_SET[singular(alt.replace('?', ''))] = 1;
    QTY_NAMED_SET[singular(alt.replace('?', '') + 's')] = 1;
  });
  var NOT_COUNTABLE = { time: 1, way: 1, side: 1, type: 1, kind: 1, thing: 1, star: 1, minute: 1, second: 1, year: 1,
    rupee: 1, dollar: 1, pound: 1, euro: 1, dirham: 1, cent: 1, paisa: 1, buck: 1,
    mile: 1, meter: 1, metre: 1, inch: 1, gram: 1, litre: 1, liter: 1, yard: 1, acre: 1, percent: 1,
    option: 1, idea: 1, question: 1, reason: 1, problem: 1, issue: 1, step: 1, level: 1, part: 1, case: 1,
    start: 1, end: 1 };
  /* a raw plural word -> its singular unit, or null when a number in front
     of it is not counting invoice items */
  function countableNoun(word) {
    var w = String(word || '').toLowerCase();
    if (!/^[a-z]{2,}s$/.test(w)) return null;
    var s = singular(w);
    if (NOT_COUNTABLE[s] || QTY_NAMED_SET[s]) return null;
    return s;
  }

  var CURR_RE = '(\u20B9|Rs\\.?|INR|\\$|USD|\u00A3|GBP|\u20AC|EUR|AED|R\\$|BRL|rupees|dollars|pounds|euros|dirhams)';
  function periodOf(clause) {
    var c = clause.toLowerCase();
    if (/per month|monthly|\/month|a month/.test(c)) return 'month';
    if (/per year|yearly|annually|\/year|a year|per annum/.test(c)) return 'year';
    if (/per day|daily|\/day/.test(c)) return 'day';
    if (/per seat|per person|per user/.test(c)) return 'seat';
    return null;
  }

  function extractFacts(text) {
    var facts = [];
    // protect abbreviations (Rs., Dr., Mr.) from the sentence splitter
    var safe = String(text || '').replace(/\b(Rs|Dr|Mr|Mrs|Ms|St)\.(?=\s*\d|\s+[A-Z])/g, '$1\u0001');
    var clauses = safe.split(/\n|(?<=[.!?])\s+/);
    clauses.forEach(function (clause) { extractFromClause(clause.replace(/\u0001/g, '.'), facts); });
    facts.forEach(function (f) { if (!f.itemTokens) f.itemTokens = labelTokens(f.item || ''); });
    return facts;
  }

  /* A part-payment word attached to an amount ("₹10,000 advance", "advance
     of ₹10,000", "₹5,000 deposit") makes it a DIFFERENT fact from the
     total: it gets role 'advance' and its own chain, so it can never pose
     as the agreed total. Attachment is positional and bounded by the
     neighbouring amount spans: the word must directly follow this amount
     (before the next amount starts) or directly precede it — a total
     stated in the same clause is never tagged by its neighbour's word. */
  function amountRole(clause, start, end, spans) {
    var prevEnd = 0, nextStart = clause.length;
    (spans || []).forEach(function (sp) {
      if (sp[1] <= start && sp[1] > prevEnd) prevEnd = sp[1];
      if (sp[0] >= end && sp[0] < nextStart) nextStart = sp[0];
    });
    var before = clause.slice(prevEnd, start), after = clause.slice(end, nextStart);
    if (/\b(advance|deposit)\b/i.test(after.slice(0, 18)) || /part[-\s]?payment/i.test(after.slice(0, 18))) return 'advance';
    if (/\b(advance|deposit)\s*(of\s*)?[:\-]?\s*$/i.test(before) || /part[-\s]?payment\s*$/i.test(before)) return 'advance';
    return null;
  }
  function scaleDisplay(scaleWord, numStr) {
    if (!scaleWord) return null;
    var w = scaleWord.toLowerCase();
    if (w === 'cr') w = 'crore';
    if (w === 'l') w = 'lakh';
    return { word: w, num: fmtNum(parseNum(numStr)) };
  }

  function extractFromClause(clause, facts) {
    var m, re, spans = [];
    /* all amount spans up front, so part-payment role attachment can be
       bounded by the neighbouring amounts (see amountRole) */
    var amtSpans = [], pm;
    var pre1 = new RegExp(CURR_RE + '\\s*(\\d[\\d,]*\\.?\\d*)\\s*(lakh|crore|cr|k)?\\b', 'gi');
    while ((pm = pre1.exec(clause))) amtSpans.push([pm.index, pm.index + pm[0].length]);
    var pre2 = /(\d[\d,]*\.?\d*)\s*(lakh|crore|cr|k|L)?\s*(\u20B9|Rs\.?|INR|USD|\u00A3|GBP|\u20AC|EUR|AED|R\$|BRL|rupees|dollars|pounds|euros|dirhams)?(?![A-Za-z])/gi;
    while ((pm = pre2.exec(clause))) { if (pm[2] || pm[3]) amtSpans.push([pm.index, pm.index + pm[0].length]); }
    re = new RegExp(CURR_RE + '\\s*(\\d[\\d,]*\\.?\\d*)\\s*(lakh|crore|cr|k)?\\b', 'gi');
    while ((m = re.exec(clause))) {
      var v = parseNum(m[2]); if (v == null) continue;
      var sd1 = scaleDisplay(m[3], m[2]);
      if (m[3]) v *= SCALE[m[3].toLowerCase()] || 1;
      var curr1 = CURR_BY_TOKEN[m[1].toLowerCase()] || null;
      if (sd1 && (sd1.word === 'lakh' || sd1.word === 'crore') && !curr1) curr1 = 'INR';
      spans.push([m.index, m.index + m[0].length]);
      facts.push({ kind: 'amount', value: v, currency: curr1,
        period: periodOf(clause), item: itemLabel(clause, m.index), role: amountRole(clause, m.index, m.index + m[0].length, amtSpans),
        scaleWord: sd1 ? sd1.word : null, scaleNum: sd1 ? sd1.num : null,
        tokens: contentTokens(clause.slice(0, m.index)).concat(contentTokens(clause.slice(m.index + m[0].length))),
        raw: m[0], clause: clause });
    }
    re = /(\d[\d,]*\.?\d*)\s*(lakh|crore|cr|k|L)?\s*(\u20B9|Rs\.?|INR|USD|\u00A3|GBP|\u20AC|EUR|AED|R\$|BRL|rupees|dollars|pounds|euros|dirhams)?(?![A-Za-z])/gi;
    while ((m = re.exec(clause))) {
      var s0 = m.index;
      if (spans.some(function (sp) { return s0 >= sp[0] && s0 < sp[1]; })) continue;
      if (!m[2] && !m[3]) continue; /* bare numbers: chain logic / doc line rule */
      var v2 = parseNum(m[1]); if (v2 == null) continue;
      var sd2 = scaleDisplay(m[2], m[1]);
      if (m[2]) v2 *= SCALE[m[2].toLowerCase()] || 1;
      var curr2 = m[3] ? (CURR_BY_TOKEN[m[3].toLowerCase()] || null) : null;
      if (sd2 && (sd2.word === 'lakh' || sd2.word === 'crore') && !curr2) curr2 = 'INR';
      facts.push({ kind: 'amount', value: v2, currency: curr2,
        period: periodOf(clause), item: itemLabel(clause, s0), role: amountRole(clause, s0, s0 + m[0].length, amtSpans),
        scaleWord: sd2 ? sd2.word : null, scaleNum: sd2 ? sd2.num : null,
        tokens: contentTokens(clause.slice(0, s0)).concat(contentTokens(clause.slice(s0 + m[0].length))),
        raw: m[0], clause: clause });
    }
    re = /\b((?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one|two|three|four|five|six|seven|eight|nine|hundred|thousand|lakh|crore|million|and)[\s-]+){1,6}?)\s*(\u20B9|Rs\.?|INR|USD|\u00A3|GBP|\u20AC|EUR|AED|R\$|BRL|rupees|dollars|pounds|euros|dirhams)(?![A-Za-z])/gi;
    while ((m = re.exec(clause))) {
      var wv = wordsToNumber(m[1]); if (wv == null) continue;
      facts.push({ kind: 'amount', value: wv, currency: CURR_BY_TOKEN[m[2].toLowerCase()] || null,
        period: periodOf(clause), item: itemLabel(clause, m.index), role: amountRole(clause, m.index, m.index + m[0].length, amtSpans),
        tokens: contentTokens(clause.slice(0, m.index)),
        raw: m[0], clause: clause });
    }
    re = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\b/gi;
    while ((m = re.exec(clause))) facts.push(dateFact(m, parseInt(m[1], 10), MONTHS[m[2].toLowerCase()], clause));
    re = /\b(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi;
    while ((m = re.exec(clause))) facts.push(dateFact(m, parseInt(m[2], 10), MONTHS[m[1].toLowerCase()], clause));
    re = /\b(\d{1,2})[\/](\d{1,2})(?:[\/](\d{2,4}))?\b/g;
    while ((m = re.exec(clause))) {
      facts.push({ kind: 'date', day: parseInt(m[1], 10), month: parseInt(m[2], 10), role: dateRole(clause),
        raw: m[0], clause: clause, tokens: contentTokens(clause) });
    }
    var qtySpans = [];
    re = new RegExp('(\\d[\\d,]*)\\s*(?:x\\s*)?(' + QTY_NAMED_RE + ')\\b', 'gi');
    while ((m = re.exec(clause))) {
      var unit = singular(m[2].toLowerCase());
      qtySpans.push([m.index, m.index + m[0].length]);
      facts.push({ kind: 'quantity', value: parseNum(m[1]), unit: unit, item: unit, raw: m[0], clause: clause, tokens: [unit] });
    }
    /* word numbers count too: "ten chairs" is a quantity promise */
    re = new RegExp('\\b((?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one|two|three|four|five|six|seven|eight|nine)[\\s-]+){1,3}?)(' + QTY_NAMED_RE + ')\\b', 'gi');
    while ((m = re.exec(clause))) {
      var wq = wordsToNumber(m[1]); if (wq == null) continue;
      var wunit = singular(m[2].toLowerCase());
      qtySpans.push([m.index, m.index + m[0].length]);
      facts.push({ kind: 'quantity', value: wq, unit: wunit, item: wunit, raw: m[0], clause: clause, tokens: [wunit] });
    }
    /* generic pass: "<number> <plural noun>" for units the named list
       misses ("10 spotlights", "six wardrobes" is named — "10 cushions").
       The number must not belong to an amount, and the noun must pass
       countableNoun(); a span the named passes already claimed is left
       alone. */
    function qtySpanFree(s0, s1) {
      return !amtSpans.some(function (sp) { return s0 < sp[1] && sp[0] < s1; }) &&
        !qtySpans.some(function (sp) { return s0 < sp[1] && sp[0] < s1; });
    }
    re = /(\d[\d,]*)\s*(?:x\s*)?([a-z]{2,}s)\b/gi;
    while ((m = re.exec(clause))) {
      var gunit = countableNoun(m[2]);
      if (gunit == null || !qtySpanFree(m.index, m.index + m[0].length)) continue;
      facts.push({ kind: 'quantity', value: parseNum(m[1]), unit: gunit, item: gunit, raw: m[0], clause: clause, tokens: [gunit] });
    }
    re = /\b((?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one|two|three|four|five|six|seven|eight|nine)[\s-]+){1,3}?)([a-z]{2,}s)\b/gi;
    while ((m = re.exec(clause))) {
      var gv = wordsToNumber(m[1]); if (gv == null) continue;
      var gwunit = countableNoun(m[2]);
      if (gwunit == null || !qtySpanFree(m.index, m.index + m[0].length)) continue;
      facts.push({ kind: 'quantity', value: gv, unit: gwunit, item: gwunit, raw: m[0], clause: clause, tokens: [gwunit] });
    }
    var incPats = [
      { re: /\b([a-z][a-z ]{1,30}?)\s+(?:is\s+)?included\b/i, inc: true },
      { re: /\bincluding\s+([a-z][a-z ]{1,30}?)(?:[.,;]|$)/i, inc: true },
      { re: /\b([a-z][a-z ]{1,30}?)\s*[:\-\u2013\u2014]\s*included\b/i, inc: true },
      { re: /\b([a-z][a-z ]{1,30}?)\s+(?:is\s+)?extra\b/i, inc: false },
      { re: /\b([a-z][a-z ]{1,30}?)\s*[:\-\u2013\u2014]\s*extra\b/i, inc: false },
      { re: /\b([a-z][a-z ]{1,30}?)\s+not included\b/i, inc: false },
      { re: /\bextra\s+for\s+([a-z][a-z ]{1,30}?)(?:[.,;]|$)/i, inc: false }
    ];
    incPats.forEach(function (p) {
      var mm = clause.match(p.re);
      if (mm) {
        var itemToks = contentTokens(mm[1]).slice(-2);
        if (itemToks.length) facts.push({ kind: 'included', included: p.inc, item: itemToks.join(' '), tokens: itemToks, raw: mm[0], clause: clause });
      }
    });
    re = /\b(contact|Contact|ask for|Ask for|assigned to|Assigned to|owner|Owner|manager|Manager|coordinator|Coordinator|driver|Driver|engineer|Engineer|technician|Technician|supervisor|Supervisor)\s*(?::|is|will be)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/g;
    while ((m = re.exec(clause))) {
      facts.push({ kind: 'name', name: m[2], role: m[1].toLowerCase(), item: m[1].toLowerCase(), raw: m[0], clause: clause, tokens: [m[1].toLowerCase()] });
    }
  }
  function dateRole(clause) {
    return /finish|complete|completion|deliver|deadline|ready|done by/.test(clause.toLowerCase()) ? 'deadline' : 'other';
  }
  function dateFact(m, day, month, clause) {
    return { kind: 'date', day: day, month: month, role: dateRole(clause), raw: m[0], clause: clause, tokens: contentTokens(clause) };
  }

  /* ---------------- acceptance (B4) ---------------- */
  var ACCEPT_WORDS = { ok: 1, okay: 1, done: 1, deal: 1, confirmed: 1, agreed: 1, fine: 1, yes: 1, haan: 1, theek: 1, thik: 1, hai: 1,
    pakka: 1, chalega: 1, jayega: 1, perfect: 1, perfecto: 1, beleza: 1,
    vale: 1, acuerdo: 1, combinado: 1, fechado: 1, sounds: 1, good: 1, de: 1 };
  var ACCEPT_PHRASES = ['theek hai', 'thik hai', 'done hai', 'sounds good', 'go ahead', "let's do it", 'de acuerdo', 'ho jayega', 'pode ser'];
  var ACCEPT_EMOJI = ['\uD83D\uDC4D', '\uD83D\uDC4C', '\uD83E\uDD1D', '\u2705'];
  var FILLER = { thanks: 1, thank: 1, you: 1, ji: 1, please: 1, bhai: 1, great: 1, sure: 1 };
  function isAcceptance(text) {
    var t = String(text || '').trim().toLowerCase();
    if (!t) return false;
    var hasEmoji = ACCEPT_EMOJI.some(function (e) { return t.indexOf(e) >= 0; });
    var words = t.replace(/[\uD83D\uDC4D\uD83D\uDC4C\uD83E\uDD1D\u2705.,!~*]/g, ' ').split(/\s+/).filter(Boolean);
    /* numbers and bare punctuation are not words: "Done, ₹42,000" is an
       acceptance that restates the value, not a new statement */
    words = words.filter(function (w) { return /[a-z\u00E0-\u00FF\u0900-\u097F]/.test(w) && !/\d/.test(w); });
    if (!words.length) return hasEmoji;
    if (/\b(not|no|nahi|never|don't|dont)\b/.test(t)) return false;
    /* a known accept phrase counts when everything AROUND it is also
       acceptance or filler ("sounds good, go ahead", "theek hai,
       chalega") — but not when real content rides along ("theek hai
       but price zyada hai" closes nothing) */
    for (var p = 0; p < ACCEPT_PHRASES.length; p++) {
      var pw = ACCEPT_PHRASES[p].split(' ');
      for (var i = 0; i + pw.length <= words.length; i++) {
        var hit = true;
        for (var j = 0; j < pw.length; j++) if (words[i + j] !== pw[j]) { hit = false; break; }
        if (!hit) continue;
        var restOk = words.every(function (w, k) { return (k >= i && k < i + pw.length) || ACCEPT_WORDS[w] || FILLER[w]; });
        if (restOk) return true;
      }
    }
    return words.every(function (w) { return ACCEPT_WORDS[w] || FILLER[w]; }) && words.some(function (w) { return ACCEPT_WORDS[w]; });
  }
  /* "Done, 3 concepts by 20 December" (final audit, Dec 10): an
     acceptance word that OPENS the message, followed by a restatement
     of what the other person just asked for, is a yes — the FAQ itself
     says "done" counts. isAcceptance() alone refuses it, because the
     restated words ("concepts", "December") are content, not filler.
     The caller only treats it as acceptance when EVERY fact in the
     message repeats the other side's pending value; any new or changed
     value ("Done, but 2 concepts") keeps it a counter-offer. */
  function leadsWithAcceptance(text) {
    var t = String(text || '').trim().toLowerCase();
    if (!t || /\b(not|no|nahi|never|don't|dont|but|except|instead|only if)\b/.test(t)) return false;
    if (ACCEPT_EMOJI.some(function (e) { return t.indexOf(e) === 0; })) return true;
    for (var p = 0; p < ACCEPT_PHRASES.length; p++) { if (t.indexOf(ACCEPT_PHRASES[p]) === 0) return true; }
    var first = t.match(/^([a-z']+)/);
    return !!(first && ACCEPT_WORDS[first[1]] && first[1] !== 'de' && first[1] !== 'good' && first[1] !== 'sounds' && first[1] !== 'hai');
  }
  function isQuestion(text) {
    var t = String(text || '').trim();
    if (t.indexOf('?') >= 0) return true;
    return /^(can|could|shall|should|will|would|is|are|do|does|when|what|kya|kab)\b/i.test(t);
  }

  /* ---------------- agreement chains (B4) ---------------- */
  function sameValue(a, b) {
    if (a.kind !== b.kind) return false;
    if (a.kind === 'amount' || a.kind === 'quantity') return a.value === b.value;
    if (a.kind === 'date') return a.day === b.day && a.month === b.month;
    if (a.kind === 'included') return a.included === b.included;
    if (a.kind === 'name') return a.name.toLowerCase() === b.name.toLowerCase();
    return false;
  }
  function chainKeyMatch(chain, fact) {
    if (chain.kind !== fact.kind) return false;
    /* an advance/deposit never shares a chain with the total */
    if (fact.kind === 'amount' && (chain.role || null) !== (fact.role || null)) return false;
    if (fact.kind === 'date') return chain.role === fact.role || chain.role == null;
    if (fact.kind === 'quantity') return chain.unit === fact.unit;
    if (fact.kind === 'name') return chain.role === fact.role;
    if (chain.labelTokens && chain.labelTokens.length && fact.itemTokens && fact.itemTokens.length) {
      return labelMatch(chain.labelTokens, fact.itemTokens);
    }
    /* tokens that are all generic ("project", "work", "total") carry no
       item identity — the fact is effectively unlabelled and matches */
    var ct = chain.tokens.filter(function (t) { return !GENERIC_ITEM[t]; });
    var ft = fact.tokens.filter(function (t) { return !GENERIC_ITEM[t]; });
    if (!ct.length || !ft.length) return true;
    return tokensIntersect(chain.tokens, fact.tokens);
  }
  function displayValue(f) {
    /* a value stated as "1.5 lakh" keeps its stated form: ₹1.5 lakh */
    if (f.kind === 'amount' && f.scaleWord && f.scaleNum != null) {
      return (f.currency && CURR_SYMBOL[f.currency] ? CURR_SYMBOL[f.currency] : '') + f.scaleNum +
        (f.scaleWord === 'k' ? 'k' : ' ' + f.scaleWord);
    }
    if (f.kind === 'amount') return fmtMoney(f.value, f.currency);
    if (f.kind === 'date') return f.day + ' ' + MONTH_NAMES[f.month];
    if (f.kind === 'quantity') return f.value + ' ' + f.unit + (f.value === 1 ? '' : 's');
    if (f.kind === 'included') return f.included ? 'included' : 'extra';
    if (f.kind === 'name') return f.name;
    return f.raw;
  }
  function guessScale(prev, v) {
    // "45k" on the table, reply "40" -> 40k: snap to the scale closest to the open offer
    var best = 1, bestDist = Infinity;
    [1, 1e3, 1e5, 1e7].forEach(function (s) {
      var d = Math.abs(Math.log((v * s) / prev.value));
      if (d < bestDist) { bestDist = d; best = s; }
    });
    return best;
  }

  function buildChains(messages, client) {
    function sideOf(sender) { return client ? (sender === client ? 'C' : 'O') : sender; }
    var chains = [];
    function findChain(fact) {
      for (var i = chains.length - 1; i >= 0; i--) if (chainKeyMatch(chains[i], fact)) return chains[i];
      return null;
    }
    var factsByIndex = [];
    messages.forEach(function (msg, msgIdx) {
      var facts = extractFacts(msg.text);
      factsByIndex[msgIdx] = facts;
      if (!facts.length) {
        var bm = msg.text.trim().match(/^(?:\u20B9|rs\.?|inr)?\s*(\d[\d,]*\.?\d*)\s*(lakh|crore|cr|k)?\s*(?:final|total|only)?[.!]?\s*$/i);
        if (bm) {
          for (var i = chains.length - 1; i >= 0; i--) {
            if (chains[i].kind === 'amount' && chains[i].latestOffer) {
              var prev = chains[i].latestOffer.fact;
              var v = parseNum(bm[1]);
              var scale = bm[2] ? (SCALE[bm[2].toLowerCase()] || 1) : guessScale(prev, v);
              facts = [{ kind: 'amount', value: v * scale, currency: prev.currency, period: prev.period,
                item: prev.item, tokens: prev.tokens, raw: bm[0], clause: msg.text, bare: true }];
              break;
            }
          }
        }
      }
      factsByIndex[msgIdx] = facts;
      /* the other side's pending value this fact repeats. A restated
         date carries no deadline wording of its own ("Done, 3 concepts
         by 20 December" reads as a plain date), so a date with no role
         of its own may bind to the pending date whatever its role */
      function pendingMatch(fact) {
        for (var pi = chains.length - 1; pi >= 0; pi--) {
          var pc = chains[pi];
          if (pc.kind !== fact.kind || !pc.latestOffer || pc.latestOffer.side === sideOf(msg.sender)) continue;
          if (!sameValue(fact, pc.latestOffer.fact)) continue;
          if (chainKeyMatch(pc, fact) || (fact.kind === 'date' && (!fact.role || fact.role === 'other'))) return pc;
        }
        return null;
      }
      var restatesAccept = facts.length > 0 && leadsWithAcceptance(msg.text) && facts.every(function (fact) { return !!pendingMatch(fact); });
      facts.forEach(function (fact) {
        var chain = (restatesAccept && pendingMatch(fact)) || findChain(fact);
        if (!chain) {
          chain = { kind: fact.kind, tokens: fact.tokens || [], item: fact.item || '', role: fact.role || null,
            unit: fact.unit || null, labelTokens: fact.itemTokens || [], latestOffer: null, agreed: null, lateAccept: false };
          chains.push(chain);
        }
        if (!chain.labelTokens.length && fact.itemTokens && fact.itemTokens.length) chain.labelTokens = fact.itemTokens;
        if (fact.tokens && fact.tokens.length) {
          fact.tokens.forEach(function (t) { if (chain.tokens.indexOf(t) < 0) chain.tokens.push(t); });
        }
        if (chain.agreed && sameValue(fact, chain.agreed.fact)) return;
        /* Restating the other side's pending offer at the same value
           WITH acceptance words in the same message ("Done, ₹42,000")
           closes the ORIGINAL offer. A bare restatement ("ok, 120
           chairs arranged") is not itself acceptance — it becomes the
           latest statement of the value, which the other side's later
           assent can still close. */
        if (chain.latestOffer && chain.latestOffer.side !== sideOf(msg.sender) && sameValue(fact, chain.latestOffer.fact) && (isAcceptance(msg.text) || restatesAccept)) {
          chain.agreed = { fact: chain.latestOffer.fact, stateMsg: chain.latestOffer.msg, acceptMsg: msg };
          chain.latestOffer = null;
          return;
        }
        /* A new offer NEVER erases a standing agreement. It becomes the
           pending offer; only its own acceptance replaces the agreed
           value (renegotiation). Unaccepted, the agreement stands. */
        chain.latestOffer = { fact: fact, msg: msg, side: sideOf(msg.sender) };
      });
      if (isAcceptance(msg.text)) {
        /* Acceptance binds to the nearest preceding OPEN PROPOSAL from
           the other person. Walk back over small talk collecting their
           fact-stating messages (a price in one message and a date in
           the next are one proposal). Stop at a bare question of theirs
           ("can I come at 9am?") — an "ok" after it answers THAT, so
           anything older stays unaccepted — and at any earlier
           acceptance, which already closed what came before it. */
        var run = [];
        for (var j = msgIdx - 1; j >= 0; j--) {
          var mj = messages[j];
          if (mj.sender === msg.sender) { if (isAcceptance(mj.text)) break; continue; }
          if (factsByIndex[j] && factsByIndex[j].length) { run.push(j); continue; }
          if (isQuestion(mj.text)) break;
        }
        if (run.length) {
          var mySide = sideOf(msg.sender);
          var pending = chains.filter(function (c) {
            return c.latestOffer && c.latestOffer.side !== mySide &&
              run.some(function (ix) { return messages[ix] === c.latestOffer.msg; });
          });
          pending.forEach(function (c) {
            var within = msg.minutes - c.latestOffer.msg.minutes <= 2880 && msg.minutes >= c.latestOffer.msg.minutes;
            if (within) c.agreed = { fact: c.latestOffer.fact, stateMsg: c.latestOffer.msg, acceptMsg: msg };
            else if (!c.agreed) c.lateAccept = true;
          });
        }
      }
    });
    return chains;
  }

  /* ---------------- the check (B7) ---------------- */
  function docFacts(text) {
    var facts = extractFacts(text);
    String(text || '').split(/\n/).forEach(function (line) {
      var qm = line.match(/^\s*([A-Za-z][A-Za-z ]{2,40}?)\s*(?:[:\-\u2013\u2014]|\.{2,})\s*(\d{1,3}(?:,\d{3})+|\d+)\s*$/) ||
        line.match(/^\s*([A-Za-z][A-Za-z ]{2,40}?)\s+(\d{1,3}(?:,\d{3})+|\d+)\s*$/);
      if (qm) {
        var rawUnit = qm[1].trim().toLowerCase().split(/\s+/).pop();
        var unitWord = singular(rawUnit);
        /* a label line ("Lights: 12", "Ceiling fans — 6") is a quantity when
           its last word is a named unit or any countable plural noun */
        if ((QTY_NAMED_SET[unitWord] || countableNoun(rawUnit)) && !facts.some(function (f) { return f.clause === line.trim() && f.kind === 'quantity'; })) {
          facts.push({ kind: 'quantity', value: parseNum(qm[2]), unit: unitWord, item: unitWord, tokens: [unitWord], itemTokens: [unitWord], raw: qm[0].trim(), clause: line.trim() });
        }
      }
      var m = line.match(/^\s*([A-Za-z][A-Za-z ]{2,40}?)\s*(?:[:\-\u2013\u2014]|\.{2,})\s*(\u20B9|Rs\.?|INR|\$|USD|\u00A3|GBP|\u20AC|EUR|AED|R\$|BRL)?\s*(\d{1,3}(?:,\d{2,3})+|\d{3,})\s*$/);
      if (m && !facts.some(function (f) { return f.clause === line.trim() && (f.kind === 'amount' || f.kind === 'quantity'); })) {
        facts.push({ kind: 'amount', value: parseNum(m[3]), currency: m[2] ? (CURR_BY_TOKEN[m[2].toLowerCase()] || null) : null,
          period: periodOf(line), item: m[1].trim().toLowerCase(), tokens: contentTokens(m[1]), itemTokens: labelTokens(m[1]), raw: m[0].trim(), clause: line.trim() });
      }
    });
    return facts;
  }
  function quoteOf(msg) { return msg ? { date: msg.date, time: msg.time, sender: msg.sender, text: msg.text } : null; }

  function check(chatText, docText, opts) {
    opts = opts || {};
    var parsed = opts.parsed || parseChat(chatText, opts);
    if (parsed.tooLong) return { ok: false, error: 'tooLong', parsed: parsed };
    if (!parsed.looksValid) return { ok: false, error: 'notWhatsApp', parsed: parsed };
    var chains = buildChains(parsed.messages, opts.client || null);
    var facts = docFacts(docText);
    var flags = [], matches = [];
    /* Honesty bookkeeping: a value only counts as checked when it was
       actually paired with a value on the other side. Facts left unpaired
       on BOTH sides are returned as `unmatched` so the result can name
       them — it must never read as a clean pass over values nobody
       compared (a false "No mismatches found" is the worst output this
       checker can produce). */
    var comparedDoc = [], comparedChains = [];
    function markCompared(df, chain) {
      if (comparedDoc.indexOf(df) < 0) comparedDoc.push(df);
      if (chain && comparedChains.indexOf(chain) < 0) comparedChains.push(chain);
    }
    var docAmounts = facts.filter(function (f) { return f.kind === 'amount'; });
    var amountChains = chains.filter(function (c) { return c.kind === 'amount'; });
    /* Single-amount pairing: when each side carries exactly ONE amount
       and both are the same kind of charge — same currency (where either
       side names one), the same explicit period, and the same role (a
       total never pairs with an advance) — they are the same charge even
       when the words around them share nothing ("Invoice for the pilot"
       vs "confirming the renewal"). Item labels alone must not be able
       to hide a price change. Two amounts on either side disable this:
       with a choice of pairings, guessing would be worse than saying so. */
    function singleAmountChain(df) {
      if (df.kind !== 'amount' || docAmounts.length !== 1 || amountChains.length !== 1) return null;
      var c = amountChains[0];
      var cf = c.agreed ? c.agreed.fact : (c.latestOffer ? c.latestOffer.fact : null);
      if (!cf) return null;
      if ((cf.role || null) !== (df.role || null)) return null;
      if (cf.currency && df.currency && cf.currency !== df.currency) return null;
      if (!cf.period || !df.period || cf.period !== df.period) return null;
      return c;
    }
    var dateChains = chains.filter(function (c) { return c.kind === 'date'; });
    var docDates = facts.filter(function (f) { return f.kind === 'date'; });
    /* Single-date pairing, the date mirror of singleAmountChain: date
       chains are keyed by role (a deadline never pairs with a payment
       date), but when the chat holds exactly ONE date and the document
       exactly ONE, they are the same date being discussed however the
       two sides labelled it — "I need them by 20 December" in the chat
       and "Delivery date: 28 December" on the invoice are one deadline.
       Without this, a moved delivery date was never compared at all
       and surfaced only as an unmatched value (a soft mention) while
       the quantity beside it flagged as a confirmed mismatch. */
    function singleDateChain(df) {
      if (df.kind !== 'date' || docDates.length !== 1 || dateChains.length !== 1) return null;
      return dateChains[0];
    }
    facts.forEach(function (df) {
      var matching = chains.filter(function (c) { return chainKeyMatch(c, df); });
      if (!matching.length) {
        var sole = singleAmountChain(df);
        if (sole) matching = [sole];
      }
      if (!matching.length) {
        var soleDate = singleDateChain(df);
        if (soleDate) matching = [soleDate];
      }
      if (!matching.length) return;
      /* The latest ACCEPTED value is the authority. If any matching chain
         holds an agreement, the doc is judged against it alone — an
         unaccepted offer on another chain can never flag a document that
         matches what was agreed, and never supplies the "agreed" value. */
      var chain = null, agreed = null, offer = null;
      var agreedChains = matching.filter(function (c) { return c.agreed; });
      if (agreedChains.length) {
        var exact = agreedChains.filter(function (c) { return sameValue(df, c.agreed.fact); });
        chain = exact.length ? exact[exact.length - 1] : agreedChains[agreedChains.length - 1];
        agreed = chain.agreed;
      } else {
        chain = matching[matching.length - 1];
        offer = chain.latestOffer;
      }
      markCompared(df, chain);
      function flag(confidence, reason, againstFact, stateMsg, acceptMsg, isAgreed) {
        var assumed = null;
        if (df.kind === 'amount' && againstFact && !againstFact.currency && df.currency) assumed = df.currency;
        /* A Copy fix may only ever point at an ACCEPTED value. Rewriting
           a document toward a value nobody agreed is how a correct
           invoice gets "fixed" into a wrong one. */
        var fix = null;
        if (isAgreed && againstFact && df.clause && df.raw && df.clause.indexOf(df.raw) >= 0) fix = df.clause.replace(df.raw, displayValue(againstFact));
        flags.push({ type: df.kind, confidence: confidence, reason: reason || null, item: df.item || chain.item || '',
          state: isAgreed ? 'agreed' : 'offered',
          docText: df.clause || df.raw, docValue: displayValue(df), agreedValue: againstFact ? displayValue(againstFact) : null,
          chat: stateMsg ? quoteOf(stateMsg) : null,
          acceptedBy: acceptMsg ? { sender: acceptMsg.sender, time: acceptMsg.time, text: acceptMsg.text } : null,
          assumedCurrency: assumed, fix: fix });
      }
      if (agreed) {
        var periodClash = df.kind === 'amount' && df.period && agreed.fact.period && df.period !== agreed.fact.period;
        var currClash = df.kind === 'amount' && df.currency && agreed.fact.currency && df.currency !== agreed.fact.currency;
        if (sameValue(df, agreed.fact) && !periodClash && !currClash) {
          if (df.kind === 'amount') matches.push({ type: 'amount', display: displayValue(agreed.fact),
            chat: quoteOf(agreed.stateMsg), acceptedBy: { sender: agreed.acceptMsg.sender, time: agreed.acceptMsg.time, text: agreed.acceptMsg.text },
            assumedCurrency: !agreed.fact.currency && df.currency ? df.currency : null, item: chain.item || df.item || '' });
          return;
        }
        if ((periodClash || currClash) && sameValue(df, agreed.fact)) { flag('Low', 'Different period or unit', agreed.fact, agreed.stateMsg, agreed.acceptMsg, true); return; }
        if (periodClash || currClash) { flag('Low', 'Different period or unit', agreed.fact, agreed.stateMsg, agreed.acceptMsg, true); return; }
        flag('High', null, agreed.fact, agreed.stateMsg, agreed.acceptMsg, true);
        return;
      }
      if (offer && !sameValue(df, offer.fact)) flag('Low', 'Offered, not clearly accepted', offer.fact, offer.msg, null, false);
    });
    var agreements = chains.filter(function (c) { return c.agreed || c.latestOffer; }).map(function (c) {
      var src = c.agreed ? { fact: c.agreed.fact, msg: c.agreed.stateMsg } : { fact: c.latestOffer.fact, msg: c.latestOffer.msg };
      return { kind: c.kind, item: c.item || src.fact.item || '', display: displayValue(src.fact),
        state: c.agreed ? 'agreed' : 'offered', chat: quoteOf(src.msg),
        acceptedBy: c.agreed ? { sender: c.agreed.acceptMsg.sender, time: c.agreed.acceptMsg.time, text: c.agreed.acceptMsg.text } : null };
    });
    /* Whatever was never paired, per side. Only amounts, dates and
       quantities are listed: those are the values a wrong document can
       silently contradict. A side's list is only meaningful next to the
       other side's — the UI shows the notice when BOTH are non-empty. */
    function comparableDisplay(f) {
      var d = displayValue(f);
      if (f.kind === 'amount' && f.period) d += ' a ' + f.period;
      return d;
    }
    function dedupe(list) {
      var seen = {}, out = [];
      list.forEach(function (u) { var k = u.kind + '|' + u.display; if (!seen[k]) { seen[k] = 1; out.push(u); } });
      return out;
    }
    var COMPARABLE = { amount: 1, date: 1, quantity: 1 };
    var unmatchedDoc = dedupe(facts.filter(function (f) {
      return COMPARABLE[f.kind] && comparedDoc.indexOf(f) < 0;
    }).map(function (f) { return { kind: f.kind, display: comparableDisplay(f), item: f.item || '' }; }));
    var unmatchedChat = dedupe(chains.filter(function (c) {
      return COMPARABLE[c.kind] && comparedChains.indexOf(c) < 0 && (c.agreed || c.latestOffer);
    }).map(function (c) {
      var srcF = c.agreed ? c.agreed.fact : c.latestOffer.fact;
      return { kind: c.kind, display: comparableDisplay(srcF), item: c.item || srcF.item || '', state: c.agreed ? 'agreed' : 'offered' };
    }));
    return { ok: true, flags: flags, matches: matches, agreements: agreements,
      unmatched: { chat: unmatchedChat, doc: unmatchedDoc }, parsed: parsed };
  }

  /* ---------------- file reading: zip + pdf + docx (B2, B5) ---------------- */
  function zipEntries(bytes) {
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var eocd = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return [];
    var count = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true), out = [];
    for (var n = 0; n < count && off + 46 <= bytes.length; n++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      var method = dv.getUint16(off + 10, true), size = dv.getUint32(off + 20, true),
        nameLen = dv.getUint16(off + 28, true), extraLen = dv.getUint16(off + 30, true), commentLen = dv.getUint16(off + 32, true),
        localOff = dv.getUint32(off + 42, true);
      var name = new TextDecoder('utf-8').decode(bytes.subarray(off + 46, off + 46 + nameLen));
      out.push({ name: name, method: method, size: size, localOff: localOff });
      off += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  }
  function inflate(data, kind) {
    if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('no DecompressionStream'));
    var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream(kind));
    return new Response(stream).arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
  }
  function zipEntryData(bytes, entry) {
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var nameLen = dv.getUint16(entry.localOff + 26, true), extraLen = dv.getUint16(entry.localOff + 28, true);
    var start = entry.localOff + 30 + nameLen + extraLen;
    var data = bytes.subarray(start, start + entry.size);
    if (entry.method === 0) return Promise.resolve(data);
    if (entry.method === 8) return inflate(data, 'deflate-raw');
    return Promise.reject(new Error('zip method ' + entry.method));
  }
  function decodeText(bytes) {
    try {
      if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes);
      if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes);
      return new TextDecoder('utf-8').decode(bytes);
    } catch (e) { return ''; }
  }
  function readChatFile(name, bytes) {
    bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04) {
      var entries = zipEntries(bytes).filter(function (e) { return /\.txt$/i.test(e.name); });
      if (!entries.length) return Promise.resolve({ ok: false, error: 'noChatInZip' });
      entries.sort(function (x, y) {
        var xc = /_chat|chat/i.test(x.name) ? 0 : 1, yc = /_chat|chat/i.test(y.name) ? 0 : 1;
        return xc - yc || y.size - x.size;
      });
      return zipEntryData(bytes, entries[0]).then(function (data) { return { ok: true, text: decodeText(data) }; },
        function () { return { ok: false, error: 'zipRead' }; });
    }
    return Promise.resolve({ ok: true, text: decodeText(bytes) });
  }
  function docxText(bytes) {
    var entry = null;
    zipEntries(bytes).forEach(function (e) { if (e.name === 'word/document.xml') entry = e; });
    if (!entry) return Promise.resolve(null);
    return zipEntryData(bytes, entry).then(function (raw) {
      var s = new TextDecoder('utf-8').decode(raw);
      s = s.replace(/<w:tab\b[^>]*\/?>/g, '\t').replace(/<w:br\b[^>]*\/?>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
      s = s.replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
        .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)); })
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
      return s;
    }, function () { return null; });
  }
  function byteString(bytes) {
    // true byte->code-point identity ("latin1" decoders are windows-1252 and
    // would corrupt binary stream bytes 0x80-0x9F)
    var out = '';
    for (var i = 0; i < bytes.length; i += 8192) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return out;
  }
  function pdfText(bytes) {
    /* hand-rolled text-layer reader: inflate FlateDecode streams, pull Tj/TJ strings */
    var raw = byteString(bytes);
    var streams = [], re = /stream\r?\n/g, m;
    while ((m = re.exec(raw))) {
      var end = raw.indexOf('endstream', m.index + m[0].length);
      if (end < 0) break;
      var chunk = raw.slice(m.index + m[0].length, end);
      var data = new Uint8Array(chunk.length);
      for (var i = 0; i < chunk.length; i++) data[i] = chunk.charCodeAt(i) & 0xff;
      var dn = data.length;
      while (dn > 0 && (data[dn - 1] === 0x0a || data[dn - 1] === 0x0d)) dn--; // EOL before "endstream" is not stream data
      streams.push({ dict: raw.slice(Math.max(0, m.index - 400), m.index), data: data.subarray(0, dn) });
      re.lastIndex = end + 9;
    }
    function unesc(s) {
      return s.replace(/\\([nrtbf()\\])/g, function (_, c) { return { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[c]; })
        .replace(/\\([0-7]{1,3})/g, function (_, o) { return String.fromCharCode(parseInt(o, 8)); });
    }
    function fromContent(content) {
      var out = [], line = [];
      var tok = /\((?:\\.|[^\\()])*\)\s*(?:Tj|')|\[(?:[^\]])*\]\s*TJ|\bTd\b|\bTD\b|T\*(?=\s|$)/g, t;
      while ((t = tok.exec(content))) {
        var str = t[0];
        if (/^(Td|TD|T\*)$/.test(str)) { out.push(line.join('')); line = []; continue; }
        var parts = str.match(/\((?:\\.|[^\\()])*\)/g) || [];
        parts.forEach(function (p) { line.push(unesc(p.slice(1, -1))); });
      }
      out.push(line.join(''));
      return out.join('\n');
    }
    var jobs = streams.map(function (s) {
      if (/FlateDecode/.test(s.dict)) return inflate(s.data, 'deflate').then(function (d) { return byteString(d); }, function () { return ''; });
      return Promise.resolve(byteString(s.data));
    });
    return Promise.all(jobs).then(function (contents) {
      var text = contents.map(fromContent).filter(function (t) { return t.trim(); }).join('\n');
      return text.trim() ? text : null;
    });
  }
  function readDocFile(name, bytes) {
    bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    var ext = (String(name || '').match(/\.([a-z0-9]+)$/i) || [])[1];
    ext = ext ? ext.toLowerCase() : '';
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04) {
      return docxText(bytes).then(function (t) { return t != null ? { ok: true, text: t, format: 'docx' } : { ok: false, format: 'docx' }; });
    }
    if (ext === 'pdf' || (bytes.length >= 5 && decodeText(bytes.subarray(0, 5)) === '%PDF-')) {
      var readPdf = (typeof window !== 'undefined' && window.proofaroReadPdf) ? window.proofaroReadPdf : pdfText;
      return readPdf(bytes).then(function (t) { return t != null ? { ok: true, text: t, format: 'pdf' } : { ok: false, format: 'pdf' }; }, function () { return { ok: false, format: 'pdf' }; });
    }
    var text = decodeText(bytes);
    return Promise.resolve(text ? { ok: true, text: text, format: 'text' } : { ok: false, format: null });
  }

  /* ---------------- Feature C templates (verbatim from the spec) ---------------- */
  var LOCKIN_INTRO = 'Send this before you start, so you both agree in writing.';
  /* Hindi, Spanish and Portuguese are written by a native speaker before
     release — NOT machine-translated. The table is structured for all five
     languages; the three pending ones stay unselectable until then. */
  var LOCKIN_LANGS = [
    { id: 'en', label: 'English', live: true },
    { id: 'hinglish', label: 'Hinglish', live: true },
    { id: 'hi', label: 'Hindi', live: false },
    { id: 'es', label: 'Spanish', live: false },
    { id: 'pt', label: 'Portuguese', live: false }
  ];
  function buildLockin(lang, data) {
    var name = data.name ? ' ' + data.name : '';
    var list = (data.items || []).map(function (it) { return '\u2022 ' + it.item + ': ' + it.value; }).join('\n');
    var inc = (data.included || '').trim();
    var incLine = inc ? (/[.!?]$/.test(inc) ? inc : inc + '.') : '';
    if (lang === 'hinglish') {
      return 'Hi' + name + ', jo humne decide kiya woh confirm kar raha/rahi hoon:\n' + list + '.' +
        (incLine ? ' ' + incLine : '') +
        (data.date ? ' ' + data.date + ' tak kaam complete.' : '') + ' Please OK reply kar dijiye. Thanks!';
    }
    return 'Hi' + name + ', just confirming what we agreed:\n' + list +
      (incLine ? '\n' + incLine : '') +
      (data.date ? '\nFinish by ' + data.date + '.' : '') + ' Please reply OK to confirm. Thanks!';
  }
  function shortenQuote(text, max) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    var cut = t.slice(0, max - 1);
    var sp = cut.lastIndexOf(' ');
    if (sp > max * 0.5) cut = cut.slice(0, sp);
    return cut + '\u2026';
  }
  function buildReminder(tone, data) {
    var name = data.name ? ' ' + data.name : '';
    var q = shortenQuote(data.quote, 80);
    if (tone === 'firm') {
      return 'Hi' + name + ', following up on the invoice for ' + data.amount + ', as agreed on ' + data.date + ' at ' + data.time + ' ("' + q + '"). Please confirm the payment date. Thank you.';
    }
    return 'Hi' + name + ', a gentle reminder about the invoice for ' + data.amount + '. As we agreed on ' + data.date + ' at ' + data.time + ' ("' + q + '"), the amount is ' + data.amount + '. Could you let me know when to expect payment? Thank you!';
  }

  /* ---------------- sample (B9) ---------------- */
  var SAMPLE = {
    chat: [
      '12/11/2026, 10:02 am - Ravi Kumar: Hi, quoting for the kitchen renovation: \u20B940,000 total, tiles included, we finish by 15 Dec',
      '12/11/2026, 10:05 am - Meera Shah: 40,000 includes the tiles also?',
      '12/11/2026, 10:06 am - Ravi Kumar: Yes, tiles included in the 40,000, and we finish by 15 Dec',
      '12/11/2026, 10:07 am - Meera Shah: Ok done \uD83D\uDC4D'
    ].join('\n'),
    invoice: [
      'Invoice \u2014 Ravi Kumar Renovations',
      'Kitchen renovation: \u20B948,000',
      'Tiles: extra',
      'Completion date: 20 December'
    ].join('\n')
  };

  return {
    parseChat: parseChat, extractFacts: extractFacts, check: check, isAcceptance: isAcceptance,
    readChatFile: readChatFile, readDocFile: readDocFile, pdfText: pdfText,
    buildLockin: buildLockin, buildReminder: buildReminder, shortenQuote: shortenQuote,
    LOCKIN_INTRO: LOCKIN_INTRO, LOCKIN_LANGS: LOCKIN_LANGS, SAMPLE: SAMPLE,
    _internal: { fmtMoney: fmtMoney, wordsToNumber: wordsToNumber, displayValue: displayValue }
  };
});
