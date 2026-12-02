/* Shorthand amounts gate (2026-12-02): k-forms and deal-speech compressed
   word amounts. JP's field cases: "eighteen five" ($18,500) and "18.5k"
   were not understood by the checker.
   Pinned readings:
   - "18.5k" / "$18.5k" / "18.5k dollars" = 18,500. A decimal k-form needs
     no money-context word; an integer k-form keeps the context gate
     (that gate is what stops "401k" becoming $401,000).
   - "eighteen five" = 18,500 (head x 1000 + digit x 100); the head may be
     a compound ("twenty three five" = 23,500) but never a bare tens word
     ("twenty one" stays the standard 21).
   - "eighteen fifty" = 1,850 (head x 100 + tens — the arithmetic the
     spoken-rate branch always used for "two forty" = 240), NOT 18,500.
   - The compressed reading is money-only: counts keep the standard
     reading ("eighteen five seats" = 23 seats), percent keeps the
     standard reading, and a bare compressed run with no money context
     in the sentence makes no fact ("room eighteen five").
   Run: node test/checker-shorthand.test.cjs -> exit 0 only if all pass. */
'use strict';
const path = require('path');
const C = require(path.join(__dirname, '..', 'assets', 'checker.js'));

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -- ' + detail : '')); }
}
const moneyOf = s => C.extractFacts(s).money.map(f => f.value);
const oneMoney = (name, s, v) => ok(name, JSON.stringify(moneyOf(s)) === JSON.stringify([v]), JSON.stringify(moneyOf(s)));
const noMoney = (name, s) => ok(name, moneyOf(s).length === 0, JSON.stringify(moneyOf(s)));

/* ---- k-forms ---- */
oneMoney('k: $18.5k', 'The total is $18.5k.', 18500);
oneMoney('k: 18.5k with money context', 'The price is 18.5k.', 18500);
oneMoney('k: 18.5k dollars', 'We agreed on 18.5k dollars.', 18500);
oneMoney('k: 18.5k bare, no context word', 'We agreed on 18.5k.', 18500);
oneMoney('k: 18.5K uppercase bare', 'We agreed on 18.5K.', 18500);
oneMoney('k: USD 18.5k', 'The total is USD 18.5k.', 18500);
oneMoney('k: 18.5k USD', 'The total is 18.5k USD.', 18500);
oneMoney('k: 18k with money context', 'The fee is 18k.', 18000);
oneMoney('k: 250K with money context', 'The budget is 250K.', 250000);
noMoney('k: 401k without context stays gated', 'We discussed the 401k and the roadmap.');

/* ---- compressed spoken forms ---- */
oneMoney('spoken: eighteen five dollars', 'We agreed on eighteen five dollars.', 18500);
oneMoney('spoken: price is eighteen five', 'The price is eighteen five.', 18500);
oneMoney('spoken: eighteen-five hyphenated', 'The price is eighteen-five.', 18500);
oneMoney('spoken: twenty three five (compound head)', 'The price is twenty three five.', 23500);
oneMoney('spoken: nine five', 'The price is nine five.', 9500);
oneMoney('spoken: eighteen fifty = 1,850 (pinned)', 'The price is eighteen fifty.', 1850);
oneMoney('spoken: two forty per seat (pre-existing)', 'It is two forty per seat.', 240);
noMoney('spoken: room eighteen five is not money', 'Let us meet in room eighteen five.');
noMoney('spoken: eighteen five with no money context', 'We can do eighteen five.');

/* ---- standard readings the compressed form must not steal ---- */
oneMoney('standard: twenty one dollars = 21', 'It costs twenty one dollars.', 21);
oneMoney('standard: forty eight hundred dollars = 4,800', 'The fee is forty eight hundred dollars.', 4800);
{
  const f = C.extractFacts('We need eighteen five seats.');
  ok('standard: eighteen five seats is a count of 23', f.money.length === 0 && f.counts.length === 1 && f.counts[0].value === 23, JSON.stringify({ m: f.money, c: f.counts }));
  const p = C.extractFacts('The discount is eighteen five percent.');
  ok('standard: eighteen five percent stays 23%', p.money.length === 0 && p.percent.length === 1 && p.percent[0].value === 23, JSON.stringify(p.percent));
}

/* ---- end-to-end: JP's gate cases ---- */
function amountFlags(said, wrote) {
  return C.check(said, wrote).flags.filter(f => f.type === 'Amount');
}
ok('e2e: said "eighteen five" vs draft $18,500 -> no Amount flag',
  amountFlags('Maya: The price is eighteen five.', 'The price is $18,500.').length === 0);
{
  const f = amountFlags('Maya: The price is eighteen five.', 'The price is $18,000.');
  ok('e2e: said "eighteen five" vs draft $18,000 -> Amount High',
    f.length === 1 && f[0].confidence === 'High', JSON.stringify(f));
}
ok('e2e: said "18.5k" vs draft $18,500 -> no Amount flag',
  amountFlags('Maya: The price is 18.5k.', 'The price is $18,500.').length === 0);
{
  const f = amountFlags('Maya: The price is 18.5k.', 'The price is $18,050.');
  ok('e2e: said "18.5k" vs draft $18,050 -> Amount High',
    f.length === 1 && f[0].confidence === 'High', JSON.stringify(f));
}
ok('e2e: draft "18.5k" vs said $18,500 -> no Amount flag',
  amountFlags('Maya: The price is $18,500.', 'The price is 18.5k.').length === 0);
ok('e2e: bare said "18.5k" (no context) vs draft $18,500 -> no Amount flag',
  amountFlags('Maya: We agreed on 18.5k.', 'The price is $18,500.').length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
