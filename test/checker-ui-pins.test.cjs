/* UI pins for the Dec-10 checker defects (JP):
   - the result heading counts EVERYTHING flagged, split honestly
     ("2 don't match · 3 worth a look") — never a lone mismatch count
     over more cards (homepage + /check, screen + print);
   - the empty-input error appears exactly ONCE, styled as an error
     (an .errorCard / .msg.err treatment), never in the green
     all-clear card; on the homepage the two per-field notes stay
     hidden on submit instead of duplicating the message;
   - the WhatsApp check has a single message node and its errors
     carry the error class (it never had the triple-error bug).
   These are source pins for the shipped pages; the live DOM
   behaviour is verified end to end after each deploy.
   Run: node test/checker-ui-pins.test.cjs */
'use strict';
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -- ' + detail : '')); }
}
const idx = read('index.html');
const chk = read('check.html');
const wui = read('assets/whatsapp-ui.js');
const wpg = read('whatsapp-check.html');

function errorRule(html) {
  const m = html.match(/\.errorCard\{([^}]*)\}/);
  return m ? m[1] : null;
}
// --- homepage ---
{
  const rule = errorRule(idx);
  ok('index: .errorCard rule exists and is not the green card', !!rule && !/f2fbf5|bfe6cd|14532d/.test(rule), rule || 'no rule');
  ok('index: empty submit writes ONE errorCard message', idx.includes('results.innerHTML=\'<div class="errorCard"><p><strong>Paste what was said and what you wrote, then press Check.</strong></p></div>\''));
  ok('index: empty submit no longer uses the green cleanCard', !idx.includes('cleanCard"><p><strong>Paste what was said'));
  ok('index: per-field empty notes stay hidden on submit', idx.includes('saidEmpty.hidden=true;wroteEmpty.hidden=true;'));
  ok('index: heading splits the count when Low cards exist', idx.includes("nLow===1?'1 thing worth a look':nLow+' things worth a look'"));
}
// --- /check ---
{
  const rule = errorRule(chk);
  ok('check: .errorCard rule exists and is not the green card', !!rule && !/f2fbf5|bfe6cd|14532d/.test(rule), rule || 'no rule');
  ok('check: empty submit writes the errorCard (once)', chk.includes('results.innerHTML=\'<div class="errorCard"><p>Paste what was said and what you wrote, then press Check.</p></div>\''));
  ok('check: screen summary splits the count when Low cards exist', chk.includes("&middot; '+low.length+' worth a look'"));
  ok('check: print summary splits the count when Low cards exist', chk.includes("&middot; '+pl.length+' worth a look'"));
}
// --- WhatsApp ---
{
  ok('wa: screen heading appends the worth-a-look count', wui.includes("highs.length === 1 ? ' mismatch' : ' mismatches') + (lows.length ? ' · ' + lows.length + ' worth a look' : '')"));
  ok('wa: print heading appends the worth-a-look count', wui.includes("pLows.length ? ' &middot; ' + pLows.length + ' worth a look."));
  ok('wa: single message node, error class toggled by setMsg', wui.includes("m.classList.toggle('err', !!isError)"));
  ok('wa: empty message set exactly once', (wui.match(/Paste what was said and what you wrote, then press Check\./g) || []).length === 1);
  ok('wa: .msg.err style exists', wpg.includes('.msg.err{color:#b3261e}'));
}
console.log(`\n==== Checker UI pins: ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
