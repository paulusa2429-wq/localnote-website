/*
 * WhatsApp mode UI — shared wiring for /check (source switch) and
 * /whatsapp-check (standalone). Everything runs locally; chat and document
 * text are never sent anywhere and never stored. Events fired are GoatCounter
 * names only (wa_check_run, wa_catch_found/<type>, wa_flag_wrong/<type>,
 * wa_sample_used, wa_proof_pdf, wa_lockin_created, wa_reminder_created/<tone>,
 * wa_installed, wa_shared_in).
 */
(function () {
  'use strict';
  var W = window.ProofaroWhatsApp;
  if (!W) return;
  function $(id) { return document.getElementById(id); }
  function gc(name) { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'events/' + name, event: true }); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function words(t) { var m = String(t || '').trim().match(/\S+/g); return m ? m.length : 0; }
  function firstName(sender) { return String(sender || '').trim().split(/\s+/)[0] || ''; }
  function isTouch() { return window.matchMedia && window.matchMedia('(pointer: coarse)').matches; }

  var state = { parsed: null, dateOrder: null, client: null, lastResult: null, sampleUsed: false, checkedOnce: false };

  /* ---------- inputs ---------- */
  var chatEl = $('waChat'), docEl = $('waDoc');
  if (!chatEl || !docEl) return;

  function setMsg(t, isError) { var m = $('waMsg'); if (m) { m.textContent = t || ''; m.classList.toggle('err', !!isError); } }

  function refreshChatMeta() {
    var text = chatEl.value;
    if (!text.trim()) { state.parsed = null; $('waChatCount').textContent = '0 messages'; $('waDateSwitch').hidden = true; $('waClientRow').hidden = true; return; }
    state.parsed = W.parseChat(text, state.dateOrder ? { dateOrder: state.dateOrder } : {});
    var p = state.parsed;
    $('waChatCount').textContent = p.messages.length + (p.messages.length === 1 ? ' message' : ' messages');
    var sw = $('waDateSwitch');
    if (p.dateAmbiguous && p.messages.length) {
      sw.hidden = false;
      sw.innerHTML = '';
      var span = document.createElement('span');
      span.textContent = p.dateOrder === 'DMY' ? 'Dates read as day/month. ' : 'Dates read as month/day. ';
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'helpLink';
      btn.textContent = p.dateOrder === 'DMY' ? 'Switch to month/day' : 'Switch to day/month';
      btn.addEventListener('click', function () {
        state.dateOrder = state.parsed.dateOrder === 'DMY' ? 'MDY' : 'DMY';
        refreshChatMeta();
      });
      sw.appendChild(span); sw.appendChild(btn);
    } else sw.hidden = true;
    var row = $('waClientRow'), sel = $('waClient');
    if (p.senders.length > 2) {
      row.hidden = false;
      var cur = state.client;
      sel.innerHTML = '';
      p.senders.forEach(function (s) {
        var o = document.createElement('option'); o.value = s; o.textContent = s; sel.appendChild(o);
      });
      if (cur && p.senders.indexOf(cur) >= 0) sel.value = cur;
      state.client = sel.value;
    } else { row.hidden = true; state.client = null; }
  }
  var metaTimer = null;
  chatEl.addEventListener('input', function () { clearTimeout(metaTimer); metaTimer = setTimeout(refreshChatMeta, 250); });
  docEl.addEventListener('input', function () { $('waDocCount').textContent = words(docEl.value) + ' words'; });
  var clientSel = $('waClient');
  if (clientSel) clientSel.addEventListener('change', function () { state.client = clientSel.value; });

  $('waExportHelpBtn').addEventListener('click', function () {
    var h = $('waExportHelp'); h.hidden = !h.hidden;
  });

  function loadChatFile(file) {
    if (!file) return;
    file.arrayBuffer().then(function (buf) {
      return W.readChatFile(file.name, new Uint8Array(buf));
    }).then(function (r) {
      if (!r.ok) { setMsg("That file couldn't be read as a chat export.", true); return; }
      chatEl.value = r.text; state.dateOrder = null; refreshChatMeta(); setMsg('');
    }).catch(function () { setMsg("That file couldn't be read.", true); });
  }
  function loadDocFile(file) {
    if (!file) return;
    file.arrayBuffer().then(function (buf) {
      return W.readDocFile(file.name, new Uint8Array(buf));
    }).then(function (r) {
      if (!r.ok) { setMsg("That document couldn't be read. Paste the text instead.", true); return; }
      docEl.value = r.text; $('waDocCount').textContent = words(r.text) + ' words'; setMsg('');
    }).catch(function () { setMsg("That document couldn't be read. Paste the text instead.", true); });
  }
  $('waChatFile').addEventListener('change', function () { loadChatFile(this.files[0]); this.value = ''; });
  $('waDocFile').addEventListener('change', function () { loadDocFile(this.files[0]); this.value = ''; });

  $('waSampleBtn').addEventListener('click', function () {
    chatEl.value = W.SAMPLE.chat; docEl.value = W.SAMPLE.invoice;
    state.dateOrder = null; state.sampleUsed = true;
    refreshChatMeta(); $('waDocCount').textContent = words(docEl.value) + ' words';
    setMsg('Sample loaded. Press Check it.');
  });

  /* ---------- results ---------- */
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtQDate(iso) {
    var p = String(iso || '').split('-');
    if (p.length !== 3) return iso;
    return parseInt(p[2], 10) + ' ' + MON[parseInt(p[1], 10) - 1] + ' ' + p[0];
  }
  function chatLine(q) {
    return 'Chat, ' + fmtQDate(q.date) + ' ' + q.time + ', ' + q.sender + ': "' + q.text + '"';
  }
  function agreedLine(f) {
    var s = chatLine(f.chat);
    if (f.acceptedBy) s += ' · Accepted by ' + f.acceptedBy.sender + ' at ' + f.acceptedBy.time + ': "' + f.acceptedBy.text + '"';
    return s;
  }
  function copyText(t, btn) {
    var done = function () { if (btn) { var old = btn.textContent; btn.textContent = 'Copied ✓'; setTimeout(function () { btn.textContent = old; }, 1600); } };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, done);
    else done();
  }

  /* Values that exist on both sides but were never paired must be named,
     never silently passed over: a bare "No mismatches found" over values
     nobody compared is a false clean. The notice applies only when BOTH
     sides have leftovers — one side mentioning an extra value is normal. */
  function unmatchedOf(r) {
    var u = r.unmatched || { chat: [], doc: [] };
    return (u.chat.length && u.doc.length) ? u : null;
  }
  function unmatchedText(u) {
    var parts = [];
    u.chat.forEach(function (x) { parts.push(x.display + ' (chat)'); });
    u.doc.forEach(function (x) { parts.push(x.display + ' (invoice)'); });
    return parts.join(' · ');
  }

  /* the heading counts the cards still showing: "Not a mismatch" takes a card away, so the
     number over the cards must drop with it (QA, Dec 11) */
  function retitle(r) {
    var subEl = $('waResultsSub');
    var live = r.flags.filter(function (f) { return !f._dismissed; });
    var highs = live.filter(function (f) { return f.confidence === 'High'; });
    var lows = live.filter(function (f) { return f.confidence === 'Low'; });
    var un = unmatchedOf(r);
    if (live.length === 0) {
      $('waResultsTitle').textContent = un ? 'No mismatches — but some values couldn\'t be matched' : 'No mismatches found';
      if (subEl) subEl.hidden = true;
    } else if (highs.length === 0) {
      $('waResultsTitle').textContent = lows.length + (lows.length === 1 ? ' thing worth a look' : ' things worth a look');
      if (subEl) { subEl.textContent = 'No confirmed mismatches'; subEl.hidden = false; }
    } else {
      $('waResultsTitle').textContent = highs.length + (highs.length === 1 ? ' mismatch' : ' mismatches') + (lows.length ? ' · ' + lows.length + ' worth a look' : '');
      if (subEl) subEl.hidden = true;
    }
  }
  function renderResults(r) {
    state.lastResult = r;
    var box = $('waResults'); box.hidden = false;
    var highs = r.flags.filter(function (f) { return f.confidence === 'High'; });
    var lows = r.flags.filter(function (f) { return f.confidence === 'Low'; });
    var un = unmatchedOf(r);
    /* Heading rule (JP, Dec 6): never lead with the reassuring number.
       Only-Low results lead with the look-at count; the reassurance
       ("No confirmed mismatches") goes smaller underneath. */
    retitle(r);
    // match box (G1)
    var mb = $('waMatchBox'); mb.innerHTML = '';
    if (r.matches.length) {
      var m = r.matches[0];
      var div = document.createElement('div'); div.className = 'matchBox';
      var line = document.createElement('p'); line.className = 'matchLine';
      line.textContent = '✓ Your invoice matches what was agreed';
      div.appendChild(line);
      var sub = document.createElement('p'); sub.className = 'matchSub';
      sub.textContent = agreedLine({ chat: m.chat, acceptedBy: m.acceptedBy });
      div.appendChild(sub);
      if (m.assumedCurrency) {
        var an = document.createElement('p'); an.className = 'assumeLine';
        an.textContent = 'Chat amount had no currency; assumed ' + m.assumedCurrency;
        div.appendChild(an);
      }
      var rb = document.createElement('button'); rb.type = 'button'; rb.className = 'toolBtn'; rb.textContent = 'Write a payment reminder';
      rb.addEventListener('click', function () { showReminder(m); });
      div.appendChild(rb);
      mb.appendChild(div);
    }
    // cards
    var wrap = $('waCards'); wrap.innerHTML = '';
    r.flags.forEach(function (f) {
      var card = document.createElement('article');
      card.className = 'flag ' + (f.confidence === 'High' ? 'high' : 'low');
      var head = document.createElement('div'); head.className = 'flagHead';
      var sev = document.createElement('span'); sev.className = 'sev ' + (f.confidence === 'High' ? 'sevHigh' : 'sevLow');
      sev.textContent = f.confidence === 'High' ? 'Mismatch' : 'Worth a look';
      head.appendChild(sev);
      var what = document.createElement('span'); what.className = 'what';
      what.textContent = f.type === 'amount' ? 'Amount differs' : f.type === 'date' ? 'Date differs' : f.type === 'quantity' ? 'Quantity differs' : f.type === 'included' ? 'Included vs extra' : 'Name differs';
      head.appendChild(what);
      card.appendChild(head);
      var doc = document.createElement('p'); doc.className = 'vsRow';
      doc.innerHTML = '<span class="vsLabel">Your document says</span> ' + esc(f.docText);
      card.appendChild(doc);
      if (f.chat) {
        var ag = document.createElement('p'); ag.className = 'vsRow meetingLine';
        /* an unaccepted offer must never wear the word "agreed" */
        ag.innerHTML = '<span class="vsLabel">' + (f.state === 'offered' ? 'Offered in the chat' : 'The chat agreed') + '</span> ' + esc(agreedLine(f));
        card.appendChild(ag);
      }
      if (f.reason) {
        var rs = document.createElement('p'); rs.className = 'reasonLine'; rs.textContent = f.reason;
        card.appendChild(rs);
      }
      if (f.assumedCurrency) {
        var an2 = document.createElement('p'); an2.className = 'assumeLine';
        an2.textContent = 'Chat amount had no currency; assumed ' + f.assumedCurrency;
        card.appendChild(an2);
      }
      var acts = document.createElement('div'); acts.className = 'flagActions';
      if (f.fix) {
        var cf = document.createElement('button'); cf.type = 'button'; cf.className = 'miniBtn'; cf.textContent = 'Copy fix';
        cf.addEventListener('click', function () { copyText(f.fix, cf); });
        acts.appendChild(cf);
      }
      var nm = document.createElement('button'); nm.type = 'button'; nm.className = 'miniBtn ghost'; nm.textContent = 'Not a mismatch';
      nm.addEventListener('click', function () { card.remove(); f._dismissed = true; retitle(r); });
      acts.appendChild(nm);
      var ww = document.createElement('button'); ww.type = 'button'; ww.className = 'miniBtn ghost'; ww.textContent = 'Was this wrong?';
      ww.addEventListener('click', function () {
        gc('wa_flag_wrong/' + f.type); ww.textContent = 'Thanks, noted'; ww.disabled = true;
      });
      acts.appendChild(ww);
      card.appendChild(acts);
      wrap.appendChild(card);
    });
    // honesty notice: values on both sides that were never paired
    var oldNotice = $('waUnmatched');
    if (oldNotice) oldNotice.remove();
    if (un) {
      var nb = document.createElement('div'); nb.className = 'unmatchedBox'; nb.id = 'waUnmatched';
      var nh = document.createElement('p'); nh.className = 'unmatchedLine';
      nh.textContent = 'Couldn\'t match these to each other — check them yourself:';
      nb.appendChild(nh);
      var np = document.createElement('p'); np.className = 'unmatchedSub';
      np.textContent = unmatchedText(un);
      nb.appendChild(np);
      wrap.parentNode.insertBefore(nb, wrap.nextSibling);
    }
    var dealSecEl = $('confirm-deal');
    if (dealSecEl && !$('dealOpenLine')) {
      var dl = document.createElement('p'); dl.className = 'dealLineWrap';
      var db = document.createElement('button'); db.type = 'button'; db.id = 'dealOpenLine'; db.className = 'dealOpenLink';
      db.textContent = 'Next time, confirm the deal before you start \u2192';
      db.addEventListener('click', function () { openDeal('results'); });
      dl.appendChild(db);
      var ctaEl = box.querySelector('.ctaResults');
      if (ctaEl) box.insertBefore(dl, ctaEl); else box.appendChild(dl);
    }
    $('waReminder').innerHTML = '';
    buildLockinPanel(r);
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('waCheckBtn').addEventListener('click', function () {
    setMsg('');
    var chatText = chatEl.value, docText = docEl.value;
    if (!chatText.trim() || !docText.trim()) { setMsg('Paste what was said and what you wrote, then press Check.', true); if (!chatText.trim()) chatEl.focus(); else docEl.focus(); return; }
    if (!state.parsed) refreshChatMeta();
    var r = W.check(chatText, docText, { parsed: state.parsed, client: state.client, dateOrder: state.dateOrder || undefined });
    if (!r.ok) {
      if (r.error === 'tooLong') { setMsg('That chat is very long. Export a shorter date range and try again.', true); return; }
      setMsg("This doesn't look like a WhatsApp chat export", true); return;
    }
    var waSrc = state.sampleUsed ? 'example' : 'own';
    gc('wa_check_run');
    gc('wa_check_run/' + waSrc);
    try { sessionStorage.setItem('pf_checker_ran', '1'); } catch (e) {}
    if (state.sampleUsed) { gc('wa_sample_used'); state.sampleUsed = false; }
    var seen = {};
    r.flags.forEach(function (f) { if (!seen[f.type]) { seen[f.type] = 1; gc('wa_catch_found/' + f.type); gc('wa_catch_found/' + f.type + '/' + waSrc); } });
    state.checkedOnce = true;
    renderResults(r);
    maybeOfferInstall();
  });

  /* ---------- proof PDF (B7) ---------- */
  function buildPrint(r) {
    var live = r.flags.filter(function (f) { return !f._dismissed; });
    var pr = $('printReport');
    if (!pr) return;
    var html = '<h1>WhatsApp check: proof</h1>';
    var un = unmatchedOf(r);
    var pHighs = live.filter(function (f) { return f.confidence === 'High'; });
    var pLows = live.filter(function (f) { return f.confidence === 'Low'; });
    if (pHighs.length) html += '<p><b>' + pHighs.length + (pHighs.length === 1 ? ' mismatch' : ' mismatches') + (pLows.length ? ' &middot; ' + pLows.length + ' worth a look.</b></p>' : ' found.</b></p>');
    else if (pLows.length) html += '<p><b>' + pLows.length + (pLows.length === 1 ? ' thing' : ' things') + ' worth a look.</b> No confirmed mismatches.</p>';
    if (!live.length && !un) html += '<p>No mismatches found.</p>';
    if (!live.length && un) html += '<p>No mismatches in the values that could be matched.</p>';
    live.forEach(function (f) {
      html += '<div class="prFlag"><h2>' + esc(f.type) + (f.confidence === 'Low' ? ' (worth a look)' : '') + '</h2>' +
        '<p>Your document says: ' + esc(f.docText) + '</p>' +
        (f.chat ? '<p>' + esc(agreedLine(f)) + '</p>' : '') +
        (f.reason ? '<p>' + esc(f.reason) + '</p>' : '') + '</div>';
    });
    if (un) html += '<div class="prFlag"><h2>Couldn\'t match these to each other — check them yourself</h2><p>' + esc(unmatchedText(un)) + '</p></div>';
    html += '<p class="prFoot">Made on your device with proofaro.ai/whatsapp-check. This is a reading aid, not a legal certification.</p>';
    pr.innerHTML = html;
  }
  var proofBtn = $('waProofBtn');
  if (proofBtn) proofBtn.addEventListener('click', function () {
    if (!state.lastResult) return;
    buildPrint(state.lastResult);
    gc('wa_proof_pdf');
    window.print();
  });

  /* ---------- Confirm the deal in writing (L1) ---------- */
  function lockinLangOptions(sel) {
    sel.innerHTML = '';
    W.LOCKIN_LANGS.forEach(function (l) {
      if (!l.live) return; /* pending languages are not shown at all (JP: no "coming soon" anywhere) */
      var o = document.createElement('option');
      o.value = l.id; o.textContent = l.label;
      sel.appendChild(o);
    });
  }
  function lockinBlock(getData) {
    var wrap = document.createElement('div'); wrap.className = 'lockinBlock';
    var intro = document.createElement('p'); intro.className = 'lockinIntro'; intro.textContent = W.LOCKIN_INTRO;
    wrap.appendChild(intro);
    var row = document.createElement('div'); row.className = 'lockinRow';
    var langSel = document.createElement('select'); langSel.setAttribute('aria-label', 'Message language');
    lockinLangOptions(langSel);
    row.appendChild(langSel);
    wrap.appendChild(row);
    var ta = document.createElement('textarea'); ta.className = 'lockinText'; ta.rows = 7; ta.setAttribute('aria-label', 'Your confirmation message');
    wrap.appendChild(ta);
    var acts = document.createElement('div'); acts.className = 'flagActions';
    var gen = document.createElement('button'); gen.type = 'button'; gen.className = 'toolBtn'; gen.textContent = 'Write the message';
    var cp = document.createElement('button'); cp.type = 'button'; cp.className = 'miniBtn'; cp.textContent = 'Copy';
    var wa = document.createElement('button'); wa.type = 'button'; wa.className = 'miniBtn'; wa.textContent = 'Open WhatsApp';
    if (!isTouch()) wa.hidden = true; // desktop: Copy only (LC5)
    function generate() {
      var d = getData();
      ta.value = W.buildLockin(langSel.value, d);
    }
    gen.addEventListener('click', generate);
    langSel.addEventListener('change', function () { if (ta.value) generate(); });
    cp.addEventListener('click', function () { if (!ta.value) generate(); copyText(ta.value, cp); gc('wa_lockin_created'); });
    wa.addEventListener('click', function () {
      if (!ta.value) generate();
      gc('wa_lockin_created');
      window.location.href = 'whatsapp://send?text=' + encodeURIComponent(ta.value);
    });
    acts.appendChild(gen); acts.appendChild(cp); acts.appendChild(wa);
    wrap.appendChild(acts);
    wrap.generate = generate;
    return wrap;
  }
  function buildLockinPanel(r) {
    var host = $('waLockin'); host.innerHTML = '';
    var btn = $('waLockinBtn');
    var items = r.agreements.map(function (a, i) {
      return { idx: i, kind: a.kind, item: a.item || a.kind, display: a.display, state: a.state,
        dateDisplay: a.kind === 'date' ? a.display : null };
    });
    function show() {
      host.innerHTML = '';
      var h = document.createElement('h3'); h.textContent = 'Confirm the deal in writing'; host.appendChild(h);
      var list = document.createElement('div'); list.className = 'lockinList';
      var checks = [];
      items.forEach(function (it) {
        var row = document.createElement('label'); row.className = 'lockinItem';
        var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = true;
        var name = document.createElement('input'); name.type = 'text'; name.value = it.item; name.className = 'lockinItemName';
        var val = document.createElement('input'); val.type = 'text'; val.value = it.display; val.className = 'lockinItemValue';
        var st = document.createElement('span'); st.className = 'lockinState'; st.textContent = it.state;
        row.appendChild(cb); row.appendChild(name); row.appendChild(val); row.appendChild(st);
        list.appendChild(row);
        checks.push({ cb: cb, name: name, val: val, kind: it.kind });
      });
      host.appendChild(list);
      var nameRow = document.createElement('div'); nameRow.className = 'lockinRow';
      var nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.placeholder = "Client's first name"; nameInput.className = 'lockinClientName';
      var acceptedByName = '';
      r.agreements.forEach(function (a) { if (!acceptedByName && a.acceptedBy) acceptedByName = firstName(a.acceptedBy.sender); });
      if (state.client) nameInput.value = firstName(state.client);
      else if (acceptedByName) nameInput.value = acceptedByName;
      nameRow.appendChild(nameInput); host.appendChild(nameRow);
      var extraRow = document.createElement('div'); extraRow.className = 'lockinRow';
      var extraInput = document.createElement('input'); extraInput.type = 'text'; extraInput.placeholder = 'Included / extra, e.g. Tiles included, delivery extra'; extraInput.className = 'lockinExtra';
      extraInput.style.flex = '1';
      extraRow.appendChild(extraInput); host.appendChild(extraRow);
      var block = lockinBlock(function () {
        var picked = checks.filter(function (c) { return c.cb.checked; });
        var dateAgr = items.filter(function (it) { return it.kind === 'date'; })[0];
        var pickedItems = picked.filter(function (c) { return c.kind !== 'date'; }).map(function (c) { return { item: c.name.value, value: c.val.value }; });
        /* the Included / extra line this form asks for must land in the
           message it writes — never silently dropped */
        return {
          name: nameInput.value.trim(),
          items: pickedItems,
          included: extraInput.value.trim(),
          date: dateAgr ? dateAgr.display : ''
        };
      });
      host.appendChild(block);
      block.generate();
      host.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (btn) btn.onclick = show;
  }

  /* ---------- Get paid (G1) ---------- */
  function showReminder(m) {
    var host = $('waReminder'); host.innerHTML = '';
    var h = document.createElement('h3'); h.textContent = 'Payment reminder'; host.appendChild(h);
    var toneRow = document.createElement('div'); toneRow.className = 'lockinRow';
    var toneSel = document.createElement('select'); toneSel.setAttribute('aria-label', 'Tone');
    toneSel.innerHTML = '<option value="friendly">Friendly</option><option value="firm">Firm</option>';
    toneRow.appendChild(toneSel); host.appendChild(toneRow);
    var ta = document.createElement('textarea'); ta.className = 'lockinText'; ta.rows = 6; ta.setAttribute('aria-label', 'Your payment reminder');
    host.appendChild(ta);
    var clientName = state.client ? firstName(state.client) : (m.acceptedBy ? firstName(m.acceptedBy.sender) : '');
    function generate() {
      ta.value = W.buildReminder(toneSel.value, {
        name: clientName, amount: m.display,
        date: fmtQDate(m.chat.date), time: m.chat.time, quote: m.chat.text
      });
    }
    toneSel.addEventListener('change', generate);
    var acts = document.createElement('div'); acts.className = 'flagActions';
    var cp = document.createElement('button'); cp.type = 'button'; cp.className = 'miniBtn'; cp.textContent = 'Copy';
    cp.addEventListener('click', function () { copyText(ta.value, cp); gc('wa_reminder_created/' + toneSel.value); });
    var wa = document.createElement('button'); wa.type = 'button'; wa.className = 'miniBtn'; wa.textContent = 'Open WhatsApp';
    if (!isTouch()) wa.hidden = true;
    wa.addEventListener('click', function () {
      gc('wa_reminder_created/' + toneSel.value);
      window.location.href = 'whatsapp://send?text=' + encodeURIComponent(ta.value);
    });
    var dp = document.createElement('button'); dp.type = 'button'; dp.className = 'miniBtn'; dp.textContent = 'Download proof (PDF)';
    dp.addEventListener('click', function () { if (state.lastResult) { buildPrint(state.lastResult); gc('wa_proof_pdf'); window.print(); } });
    acts.appendChild(cp); acts.appendChild(wa); acts.appendChild(dp);
    host.appendChild(acts);
    generate();
    host.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- Confirm a deal on WhatsApp (standalone form) ---------- */
  var dealSec = $('confirm-deal');
  var dealOpenedOnce = false;
  function openDeal(source) {
    if (!dealSec) return;
    dealSec.hidden = false;
    if (!dealOpenedOnce) {
      dealOpenedOnce = true;
      var evName = 'deal_opened/' + (source || 'results'), evSent = false;
      var fireEv = function () { if (!evSent && window.goatcounter && window.goatcounter.count) { evSent = true; gc(evName); } };
      fireEv(); setTimeout(fireEv, 1500); /* count.js loads async; an init-time open must not lose its event */
    }
    dealSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  if (dealSec) {
    var dealLang = $('dealLang'), dealPrev = $('dealPreview');
    function dealData() {
      var items = [];
      dealSec.querySelectorAll('.dealRow').forEach(function (row) {
        var item = row.querySelector('.dealItem').value.trim(), value = row.querySelector('.dealValue').value.trim();
        if (item || value) items.push({ item: item, value: value });
      });
      return { name: $('dealName').value.trim(), items: items, included: $('dealExtra').value.trim(), date: $('dealDate').value.trim() };
    }
    function dealRender() { dealPrev.textContent = W.buildLockin(dealLang.value, dealData()); }
    dealSec.addEventListener('input', dealRender);
    dealLang.addEventListener('change', dealRender);
    var addBtn = $('dealAddItem');
    addBtn.addEventListener('click', function () {
      if (dealSec.querySelectorAll('.dealRow').length >= 5) return;
      var row = document.createElement('div'); row.className = 'dealRow';
      var i1 = document.createElement('input'); i1.className = 'dealItem'; i1.type = 'text'; i1.placeholder = 'Item';
      var i2 = document.createElement('input'); i2.className = 'dealValue'; i2.type = 'text'; i2.placeholder = 'Value';
      row.appendChild(i1); row.appendChild(i2);
      addBtn.parentNode.insertBefore(row, addBtn);
      if (dealSec.querySelectorAll('.dealRow').length >= 5) addBtn.hidden = true;
      i1.focus();
    });
    $('dealCopy').addEventListener('click', function () { copyText(dealPrev.textContent, $('dealCopy')); gc('deal_message_copied'); });
    $('dealWA').addEventListener('click', function () { gc('deal_whatsapp_opened'); window.open('https://wa.me/?text=' + encodeURIComponent(dealPrev.textContent), '_blank'); });
    dealRender();
    if (window.location.hash === '#confirm-deal') openDeal('tools');
  }

  /* ---------- PWA: service worker, share target, install offer (S1) ---------- */
  var deferredInstall = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferredInstall = e; });
  window.addEventListener('appinstalled', function () { gc('wa_installed'); hideInstallOffer(); });
  function hideInstallOffer() { var o = $('waInstallOffer'); if (o) o.hidden = true; }
  function maybeOfferInstall() {
    var offer = $('waInstallOffer');
    if (!offer || !deferredInstall) return;
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return;
    try { if (localStorage.getItem('proofaroWaInstallDismissed')) return; } catch (e) {}
    offer.hidden = false;
    var add = $('waInstallAdd'), no = $('waInstallNo');
    if (add) add.onclick = function () {
      hideInstallOffer();
      deferredInstall.prompt();
      deferredInstall.userChoice.then(function (c) { if (c.outcome === 'accepted') gc('wa_installed'); deferredInstall = null; });
    };
    if (no) no.onclick = function () {
      hideInstallOffer();
      try { localStorage.setItem('proofaroWaInstallDismissed', '1'); } catch (e) {}
    };
  }
  if (window.WA_STANDALONE) {
    // The share-target service worker was retired on 2026-12-06: the share
    // flow needed an installed PWA and install is now off. Unregister the old
    // worker in every browser that still has it and drop its cache, so no
    // visitor keeps a worker that could serve a stale copy.
    if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then(function (rs) { rs.forEach(function (r) { r.unregister(); }); }).catch(function () {});
    if ('caches' in window) caches.delete('proofaro-share').catch(function () {});
  }
})();
