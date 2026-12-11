/* QA gate (2026-12-11): JP's renewal email, checked on the free checker.
   The app's email check was fixed the same day to catch a restated price and a net 45; the
   free checker set both aside as "worth a look". Pinned:
   - a price in a sentence that restates the deal is a confirmed mismatch when the sentence's
     other terms (25 seats, January 12) agree with the meeting sentence it is paired with;
   - when the meeting settles one payment term ("net 30", said twice), a different "net N" in
     the draft is a confirmed mismatch, whatever else its sentence is about;
   - correct emails stay clean, and a price on a topic the call never had is not flagged.
   Run: node test/checker-qa-dec11.test.cjs -> exit 0 only if all pass. */
'use strict';
const path = require('path');
const C = require(path.join(__dirname, '..', 'assets', 'checker.js'));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -- ' + detail : '')); }
}
const CALL = "Thanks for joining, Maya and Dana \u2014 let\u2019s talk about the renewal. I know the current term is ending soon, and I want the new one landed cleanly, with nothing left vague.\nThanks. We do want to renew, and we need twenty-five seats this time \u2014 the team has grown since last year.\nTwenty-five seats is fine. On price, let me hear where you need to land first \u2014 I would rather we settle the number today than trade emails all week.\nWhere we need to land is four thousand eight hundred dollars a month. That is the number our finance team has approved for this renewal, for all twenty-five seats.\nAnd to be transparent: a competitor quoted us thirty-two hundred for the same seats. That is a real gap, so I have to raise it.\nThe competitor is cheaper, but their migration takes three weeks and we would lose our history. I would rather stay with you, if the package is right.\nThen let\u2019s make the package right. We will meet you at four thousand eight hundred a month, and we will include onboarding for the new team at no extra cost.\nIf onboarding is included, finance will sign off from our side. One thing from legal, though: they need to review the renewal terms, and I will get you legal sign-off by January 8, so nothing is hanging at the start.\nGood. Then we want the new term to start on January 12, with the new team onboarded by then \u2014 any later and the rollout slips on our side.\nAgreed \u2014 onboarding is included, and the start date is January 12. I will have the order form over to you by Friday, so legal has everything they need in good time.\nAnd billing stays as it is today: net 30, invoiced monthly. Finance does not want new payment terms landing mid-year.\nDecision then: we renew at four thousand eight hundred a month, with onboarding included, twenty-five seats, starting January 12.\nPerfect. The order form goes over to you by Friday.\nAnd legal has what they need from our side, so the January 12 start is safe.\nGreat. To recap: four thousand eight hundred a month, twenty-five seats, starting January 12 \u2014 and billing stays net 30, as it is today.\nThat\u2019s right. Thanks, both \u2014 let\u2019s get the paperwork moving.";
const flags = (email) => C.check(CALL, email).flags.filter((f) => f.draftIndex >= 0);
const high = (email) => flags(email).filter((f) => f.confidence === 'High').map((f) => f.type + ':' + f.draftFactText);
const show = (email) => JSON.stringify(flags(email).map((f) => f.type + '/' + f.confidence + ':' + f.draftFactText));

const WEBSITE = "Hi Maya and Dana,\n\nThanks for the call today. To confirm what we agreed: we'll go ahead at $4,000 per month for 25 seats, starting January 12. Onboarding for the new team is included at no extra cost, and payment is net 45.\n\nI'll send the order form by Friday.\n\nJP";
ok('website email: $4,000 and net 45 are both confirmed mismatches',
  JSON.stringify(high(WEBSITE).sort()) === JSON.stringify(['Amount:$4,000', 'Date:net 45']), show(WEBSITE));
ok('net 45 in a sentence about onboarding is confirmed',
  JSON.stringify(high('Hi Maya,\n\nOnboarding for the new team is included at no extra cost, and payment is net 45.\n\nJP')) === JSON.stringify(['Date:net 45']));
ok('Net-60 is confirmed', high('Invoices are Net-60.').length === 1, show('Invoices are Net-60.'));
ok('net 45 days is confirmed', high('We will pay net 45 days from the invoice.').length === 1);
ok('net 30 matches: no flag', flags('Payment is net 30, as before.').length === 0);
ok('restated $4,000 is confirmed', JSON.stringify(high('Hi Maya,\n\nFollowing up on our call: the renewal is $4,000 a month for all 25 seats, starting January 12.\n\nJP')) === JSON.stringify(['Amount:$4,000']));
ok('a moved start date is confirmed', high('We will go ahead with 25 seats, starting January 19.').length === 1);
ok('the right start date: no flag', flags('The new term is starting January 12.').length === 0);
ok('a price on a topic the call never had: no flag', flags('Separately, the staff holiday party budget is $4,000 for the whole office.').length === 0);
const RIGHT = 'Hi Maya and Dana,\n\nThanks for the call today. To confirm: $4,800 per month for 25 seats, starting January 12, onboarding included, net 30.\n\nJP';
ok('a correct email: no flag on what it states', flags(RIGHT).length === 0, show(RIGHT));
ok('two different net terms in the meeting: no confirmed mismatch is forced',
  C.check('We usually invoice net 30. For this client we could do net 60 if they pay the deposit.', 'Our project kickoff is next week, and the terms are net 45.').flags.filter((x) => x.draftIndex >= 0 && x.confidence === 'High').length === 0);
ok('one net term in a short call: a different net term is confirmed',
  C.check('Billing is net 30. Kickoff is next week.', 'Our project kickoff is next week, and the terms are net 45.').flags.some((x) => x.type === 'Date' && x.confidence === 'High' && x.draftFactText === 'net 45'));
console.log('==== QA Dec 11: ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail ? 1 : 0);
