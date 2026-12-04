/* Regression tests for the 2026-12-03 checker audits (JP's structured
   audit + the deeper live audit addendum). Every case here was a live
   miss or a wrong output on proofaro.ai before the fix:
     JP1 names in prose were never compared (Priya Shah -> Priya Shaw)
     JP2 a conjoined promise item vanished silently (the contract)
     JP3 European amounts were not parsed ("4.800 €")
     JP4 the same amount said 3x produced 3 warnings
     B1  "4.800 euros" parsed as 4.8 and Copy fix WROTE "4.8 euros"
         into a correct draft; copy fix may never change a value's
         order of magnitude or write an uncertain parse
     B2  amounts must pair by subject (logo vs website), not by value
     H1  a different person in the same role frame is a name mismatch
     H2  the year is part of a date's identity
     H3  "no fee for X" vs an amount for X is a conflict
     E   two texts with no comparable facts are "nothing to compare",
         never "no mismatches found" (stats.saidFacts/wroteFacts)
   Run: node test/checker-audit-dec3.test.cjs -> exit 0 only if all pass. */
'use strict';
const path = require('path');
const C = require(path.join(__dirname, '..', 'assets', 'checker.js'));

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -- ' + detail : '')); }
}
const dump = r => JSON.stringify(r.flags.map(f => [f.type, f.confidence, f.meetingFactText, f.draftFactText, f.dropped ? 'dropped' : '', f.fix]));
const has = (r, type, mt, dt) => r.flags.some(f => f.type === type && (mt === undefined || (f.meetingFactText || '').includes(mt)) && (dt === undefined || (f.draftFactText || '').includes(dt)));

/* ---- JP1: names ---- */
{
  const r = C.check('The account manager is Priya Shah. She confirmed the timeline.', 'The account manager is Priya Shaw. She confirmed the timeline.');
  ok('JP1 prose near-miss flags Name', has(r, 'Name', 'Priya Shah', 'Priya Shaw'), dump(r));
  const f = r.flags.find(x => x.type === 'Name');
  ok('JP1 near-miss fix restores the said spelling', !!f && f.fix === 'The account manager is Priya Shah.', f && f.fix);
}
{
  const r = C.check('Maya: Priya Shah will lead the design review on Tuesday.', 'Priya Shaw will lead the design review on Tuesday.');
  ok('JP1 actor-form near-miss flags Name', has(r, 'Name', 'Priya Shah', 'Priya Shaw'), dump(r));
}
{
  const r = C.check('The account manager is Priya Shah. She confirmed the timeline.', 'The account manager is Priya Shah. She confirmed the timeline.');
  ok('JP1 correct name: no flags at all', r.flags.length === 0, dump(r));
}
{
  const r = C.check('Maya: Priya Shah will lead the design review on Tuesday.', 'Priya will lead the design review on Tuesday.');
  ok('JP1 first name alone covers the full name', !r.flags.some(f => f.type === 'Name'), dump(r));
}
{
  const r = C.check('Maya: Priya Shah will lead the design review on Tuesday.', 'The design review is on Tuesday.');
  const f = r.flags.find(x => x.type === 'Name');
  ok('JP1 missing role-holder flags Name Low (dropped)', !!f && f.confidence === 'Low' && f.dropped === true, dump(r));
}

/* ---- JP2: conjoined promise items ---- */
{
  const r = C.check('Tom: I will send the signed contract and the invoice by Friday.', 'I will send the invoice by Friday.');
  const f = r.flags.find(x => x.type === 'Promise');
  ok('JP2 missing contract flags Promise', !!f && (f.meetingFactText || '').includes('contract'), dump(r));
  ok('JP2 the kept item (invoice) is not flagged', !r.flags.some(x => (x.meetingFactText || '').includes('invoice')), dump(r));
  ok('JP2 exactly one flag', r.flags.length === 1, dump(r));
}

/* ---- JP3 + B1: European amounts ---- */
{
  const r = C.check('The total comes to 4.800 € for the full package.', 'The total comes to €4,000 for the full package.');
  ok('JP3 European vs different value flags Amount', has(r, 'Amount', '4.800', '4,000'), dump(r));
}
{
  const r = C.check('The total comes to 4.800 € for the full package.', 'The total comes to €4,800 for the full package.');
  ok('JP3 European equals the same US value: no flags', r.flags.length === 0, dump(r));
}
{
  const r = C.check('Price is 4.800 euros.', 'The price is 4800 euros.');
  ok('B1 "4.800 euros" is 4800, not 4.8: no flags', r.flags.length === 0, dump(r));
}
{
  const r = C.check('Price is €4.800.', 'The price is 4800 euros.');
  ok('B1 "€4.800" is 4800, not 4.8: no flags', r.flags.length === 0, dump(r));
}
{
  // the fix-safety net itself: a real mismatch 10x apart still flags,
  // but Copy fix must not write across an order of magnitude
  const r = C.check('The budget is $500,000 for the year.', 'The budget is $500 for the year.');
  const f = r.flags.find(x => x.type === 'Amount');
  ok('B1 magnitude mismatch still flags', !!f, dump(r));
  ok('B1 magnitude mismatch offers NO copy fix', !!f && f.fix === null, f && f.fix);
}
const moneyOf = s => C.extractFacts(s).money.map(f => f.value);
const oneMoney = (name, s, v) => ok(name, JSON.stringify(moneyOf(s)) === JSON.stringify([v]), JSON.stringify(moneyOf(s)));
oneMoney('EU extract "4.800 €" = 4800', 'The total is 4.800 €.', 4800);
oneMoney('EU extract "€4.800" = 4800', 'The total is €4.800.', 4800);
oneMoney('EU extract "4.800,50 €" = 4800.5', 'The total is 4.800,50 €.', 4800.5);
oneMoney('EU extract "€4,50" = 4.5', 'The total is €4,50.', 4.5);
oneMoney('EU extract "50 €" = 50', 'The fee is 50 €.', 50);
oneMoney('EU extract "4.800 euros" = 4800', 'Price is 4.800 euros.', 4800);
oneMoney('EU extract "4,800 €" = 4800', 'The total is 4,800 €.', 4800);
oneMoney('US decimal unchanged "$4.80" = 4.8', 'The total is $4.80.', 4.8);

/* ---- JP4: one flag per distinct fact ---- */
{
  const variants = [
    'Maya: We agree $4,800 a month. We agree $4,800 a month. We agree $4,800 a month.',
    '[00:01:00] Maya: We agree $4,800 a month.\n[00:02:00] Maya: We agree $4,800 a month.\n[00:03:00] Maya: We agree $4,800 a month.',
    'Maya: We agree $4,800 a month. We agree 4,800 dollars a month. We agree $4800 a month.'
  ];
  variants.forEach((said, i) => {
    const r = C.check(said, 'The price is $4,000 a month.');
    ok('JP4 variant ' + (i + 1) + ': exactly 1 flag', r.flags.length === 1, dump(r));
  });
}

/* ---- B2: subject pairing ---- */
{
  const r = C.check('logo $4,800 and website $12,000, no fee for revisions.', 'website at $4,800, revisions $500.');
  ok('B2 website mismatch flags ($12,000 said vs $4,800 written)', has(r, 'Amount', '$12,000', '$4,800'), dump(r));
  ok('B2 revisions zero-fee conflict flags', has(r, 'Amount', 'no fee for revisions', '$500'), dump(r));
  ok('B2 no "$12,000 missing" dropped flag', !r.flags.some(f => f.dropped && (f.meetingFactText || '').includes('12,000')), dump(r));
  ok('B2 exactly two flags', r.flags.length === 2, dump(r));
}

/* ---- H1: name replacement in role slots ---- */
{
  const r = C.check('Maya will own the design.', 'Alex will own the design.');
  ok('H1 "X will own" replacement flags Name', has(r, 'Name', 'Maya', 'Alex'), dump(r));
}
{
  const r = C.check('Maya Chen approved the budget.', 'Priya Shah approved the budget.');
  ok('H1 same-frame replacement flags Name', has(r, 'Name', 'Maya Chen', 'Priya Shah'), dump(r));
}

/* ---- H2: the year is part of the date ---- */
{
  const r = C.check('The deadline is March 3, 2026.', 'The deadline is March 3, 2027.');
  ok('H2 different year flags Date', has(r, 'Date', 'March 3, 2026', 'March 3, 2027'), dump(r));
}
{
  const r = C.check('The deadline is March 3, 2026.', 'The deadline is March 3, 2026.');
  ok('H2 same year: no flags', r.flags.length === 0, dump(r));
}

/* ---- H3: zero vs amount for the same subject ---- */
{
  const r = C.check('There is no fee for revisions.', 'Revisions are $500.');
  ok('H3 "no fee for revisions" vs "$500" flags Amount', has(r, 'Amount', 'no fee for revisions', '$500'), dump(r));
}

/* ---- E: nothing-to-compare stats ---- */
{
  const r = C.check('We talked about the project and the timeline.', 'Thanks for the update on the project.');
  ok('E prose-only pair: zero comparable facts both sides', r.stats.saidFacts === 0 && r.stats.wroteFacts === 0, JSON.stringify(r.stats));
}
{
  const r = C.check('Maya: Logo is $4,800.', 'Hi Maya, logo at $4,800.');
  ok('E pair with an amount: facts counted', r.stats.saidFacts > 0 && r.stats.wroteFacts > 0, JSON.stringify(r.stats));
}

console.log(`\n==== Dec-3 audit regression: ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
