/* JP's live-battery regression set (2026-11-30).
   Cases are read VERBATIM from JP's own file — never re-typed:
     ~/workspace/user/files/checker-regression-cases-2026-11-30.json
   (override the path with CHECKER_JP_CASES). The GENERATE cases build
   their filler lines exactly as the file describes.
   Run: node test/checker-jp-battery.cjs  -> exit 0 only if all pass. */
'use strict';
const fs = require('fs');
const path = require('path');
const C = require(path.join(__dirname, '..', 'assets', 'checker.js'));
const specPath = process.env.CHECKER_JP_CASES || path.join(process.env.HOME, 'workspace/user/files/checker-regression-cases-2026-11-30.json');
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));

function gen(lines) {
  const out = [];
  for (let i = 0; i < lines; i++) {
    const s = i * 30, p = n => String(n).padStart(2, '0');
    out.push(`[${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}] Maya: We talked about the roadmap item number ${i + 1} and next steps for the team.`);
  }
  out.push('[01:59:00] Maya: Final price for the logo is $4,800.');
  return out.join('\n');
}
function saidOf(c) {
  if (c.said.startsWith('GENERATE: 3000')) return gen(3000);
  if (c.said.startsWith('GENERATE: 1800')) return gen(1800);
  return c.said;
}
const fmtTs = t => String(t || '').replace(/^00:/, '');
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -- ' + detail : '')); }
}
const results = {};
for (const c of spec.cases) {
  const r = C.check(saidOf(c), c.wrote);
  results[c.id] = r;
  const F = r.flags;
  const has = (type, conf) => F.some(f => f.type === type && (!conf || f.confidence === conf));
  const dump = JSON.stringify(F.map(f => f.type + '/' + f.confidence + ' d="' + f.draftFactText + '" m="' + f.meetingFactText + '" ts=' + f.timestamp));
  switch (c.id) {
    case 'jp-01':
      ok('jp-01 Amount High + Date High, ts 12:47', has('Amount', 'High') && has('Date', 'High') && F.some(f => f.type === 'Amount' && fmtTs(f.timestamp) === '12:47'), dump); break;
    case 'jp-04':
      ok('jp-04 Amount High vs agreed $4,800', F.some(f => f.type === 'Amount' && f.confidence === 'High' && /\$4,800/.test(f.meetingFactText || '')), dump); break;
    case 'jp-05': ok('jp-05 Amount High (number words)', has('Amount', 'High'), dump); break;
    case 'jp-07':
      ok('jp-07 included-vs-billed flag High', F.some(f => f.confidence === 'High' && f.draftFactText === 'billed separately' && f.meetingFactText === 'included'), dump); break;
    case 'jp-08': ok('jp-08 Date High', has('Date', 'High'), dump); break;
    case 'jp-09': ok('jp-09 Quantity High', has('Quantity', 'High'), dump); break;
    case 'jp-10': ok('jp-10 Percentage flag, High', has('Percentage', 'High'), dump); break;
    case 'jp-13': ok('jp-13 Name High', has('Name', 'High'), dump); break;
    case 'jp-15': ok('jp-15 Amount High, ts 12:47 (pasted VTT)', F.some(f => f.type === 'Amount' && f.confidence === 'High' && fmtTs(f.timestamp) === '12:47'), dump); break;
    case 'jp-16': ok('jp-16 Amount High, ts 12:47 (Otter)', F.some(f => f.type === 'Amount' && f.confidence === 'High' && fmtTs(f.timestamp) === '12:47'), dump); break;
    case 'jp-17': ok('jp-17 Amount High (no timestamp needed)', has('Amount', 'High'), dump); break;
    case 'jp-18': ok('jp-18 currency change is a red flag (currencyOnly, High; Dec 10 audit)', F.some(f => f.currencyOnly && f.confidence === 'High'), dump); break;
    case 'jp-20': ok('jp-20 Low only, no High', F.length >= 1 && F.every(f => f.confidence === 'Low'), dump); break;
    case 'jp-21-long':
      ok('jp-21 engine marks the transcript truncated', r.stats.truncatedTranscript === true, JSON.stringify(r.stats)); break;
    case 'jp-22-long-under-limit':
      ok('jp-22 exactly one Amount flag', F.length === 1 && F[0].type === 'Amount', dump); break;
    // jp-23/24/25 (JP, Dec 6): the label-mismatch family. On THIS path (the
    // main checker) pairing is by kind, not label, so jp-23 flags outright;
    // jp-24's monthly pair flags High and any cross-pairing stays Low;
    // jp-25's buried-acceptance rule belongs to the WhatsApp path alone —
    // this engine compares stated facts, so the amount flags.
    case 'jp-23':
      ok('jp-23 Amount High (labels differ: pilot vs renewal)', has('Amount', 'High'), dump); break;
    case 'jp-24':
      ok('jp-24 monthly pair High, cross-pairs never High', F.some(f => f.type === 'Amount' && f.confidence === 'High' && /4,800/.test(f.meetingFactText || '') && /4,000/.test(f.draftFactText || '')) && F.every(f => f.confidence !== 'High' || /4,000/.test(f.draftFactText || '')), dump); break;
    case 'jp-25':
      ok('jp-25 Amount High (acceptance rule is WhatsApp-path only)', has('Amount', 'High'), dump); break;
    // jp-26..35 (Dec 8): the owner-pronoun family. A name in the actor
    // slot replaced by I/we/you (or a pronoun replaced by a name) is
    // the same change as a name swap and flags Name High with both
    // sides quoted; the controls pin the no-flag side — same name,
    // pronoun on both sides, "you" that denotes the draft's own
    // addressee, and a speaker's "I" that IS the named person.
    case 'jp-26':
      ok('jp-26 Name High (Priya -> I, the reviewer pair)', F.some(f => f.type === 'Name' && f.confidence === 'High' && f.draftFactText === 'I' && f.meetingFactText === 'Priya'), dump); break;
    case 'jp-27':
      ok('jp-27 Name High (Priya -> We)', F.some(f => f.type === 'Name' && f.confidence === 'High' && f.draftFactText === 'We' && f.meetingFactText === 'Priya'), dump); break;
    case 'jp-28':
      ok('jp-28 Name High (Rahul -> You)', F.some(f => f.type === 'Name' && f.confidence === 'High' && f.draftFactText === 'You' && f.meetingFactText === 'Rahul'), dump); break;
    case 'jp-29':
      ok('jp-29 Name High (I -> Priya, reverse)', F.some(f => f.type === 'Name' && f.confidence === 'High' && f.draftFactText === 'Priya' && f.meetingFactText === 'I'), dump); break;
    case 'jp-30':
      ok('jp-30 Name High (Priya -> I\'ll)', F.some(f => f.type === 'Name' && f.confidence === 'High' && f.draftFactText === 'I' && f.meetingFactText === 'Priya'), dump); break;
    // jp-36..44 (Dec 10): the currency/range severity family. Amounts in
    // different currencies are never value-compared; words and digits
    // in the same currency are the same amount; a written value outside
    // a range the meeting explicitly stated is a confirmed mismatch
    // (High), inside it is silent; stated counts contradict at High.
    case 'jp-37':
      ok('jp-37 Amount High (outside stated range, "to" form)', has('Amount', 'High'), dump); break;
    case 'jp-39':
      ok('jp-39 Amount High (outside stated range, hyphen form)', has('Amount', 'High'), dump); break;
    case 'jp-40':
      ok('jp-40 Quantity High (2 designers vs 3 stated)', has('Quantity', 'High'), dump); break;
    case 'jp-41':
      ok('jp-41 Amount High (range stated in words)', has('Amount', 'High'), dump); break;
    case 'jp-42':
      ok('jp-42 Amount High (₹18,000 vs ₹15,000 stays caught)', has('Amount', 'High'), dump); break;
    case 'jp-43':
      ok('jp-43 same number, € vs ₹ is a red flag (currencyOnly, High; Dec 10 audit)', F.some(f => f.currencyOnly && f.confidence === 'High'), dump); break;
    default:
      if (c.expect === 'none') ok(c.id + ' none', F.length === 0, dump);
      else ok(c.id + ' (unmapped expectation)', false, c.expect);
  }
}
/* ---- the file's 4 gate rules, as assertions ---- */
console.log('\nGate rules (file wording):');
spec.rules.forEach((rule, i) => { console.log('  R' + (i + 1) + ': ' + rule); });
{
  const noneIds = spec.cases.filter(c => c.expect === 'none').map(c => c.id);
  const badHigh = noneIds.filter(id => results[id].flags.some(f => f.confidence === 'High'));
  ok('R1 "No High on a correct email (cases expecting \'none\')"', badHigh.length === 0, 'High in: ' + badHigh.join(','));
  ok('R2 (engine half) truncated input is marked in stats', results['jp-21-long'].stats.truncatedTranscript === true);
  ok('R3 (engine half) the jp-20 result is Low', results['jp-20'].flags.every(f => f.confidence === 'Low'));
  ok('R4 "The same mismatch is shown once" (jp-22)', results['jp-22-long-under-limit'].flags.length === 1);
}
console.log(`\n==== JP battery: ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
