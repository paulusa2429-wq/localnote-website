/* Launch audit gate (2026-12-11): fresh cases the checker had never seen.
   Before the fix it got 11 of 15. Pinned here:
   - a haggled price: a draft with any value the meeting moved past is flagged,
     the agreed final value is clean ("The best I can do is 5,500" then
     "Meet me at 5,200?" had split one haggle into two chains);
   - a rate said with no currency sign ("95 an hour", "180 a night");
   - a line total that is a count times a rate the meeting said is not flagged
     ("20 hours at $95/hr = $1,900" was "$1,900 vs $95");
   - a count answered in its own sentence ("Two rounds are included" after a
     question) is the counterpart of the draft's count;
   - "I will send" in a draft addressed to the person who said "I will send"
     is a changed owner.
   Run: node test/checker-launch-dec11.test.cjs -> exit 0 only if all pass. */
'use strict';
const path = require('path');
const C = require(path.join(__dirname, '..', 'assets', 'checker.js'));
let pass = 0, fail = 0;
const flags = (call, draft) => C.check(call, draft).flags.filter((f) => f.draftIndex >= 0);
const show = (fl) => JSON.stringify(fl.map((f) => f.type + '/' + f.confidence + ':' + f.draftFactText));
function flagged(name, call, draft) {
  const fl = flags(call, draft);
  if (fl.length) { pass++; console.log('PASS  ' + name); } else { fail++; console.log('FAIL  ' + name + '  -- nothing flagged'); }
}
function clean(name, call, draft) {
  const fl = flags(call, draft);
  if (!fl.length) { pass++; console.log('PASS  ' + name); } else { fail++; console.log('FAIL  ' + name + '  -- ' + show(fl)); }
}
const HAGGLE = 'Client: Can you do 5,000?\nMe: The best I can do is 5,500.\nClient: Meet me at 5,200?\nMe: OK, 5,200 it is.';
flagged('haggle: the client\'s first ask ($5,000) is flagged', HAGGLE, 'Confirming the project fee of $5,000.');
flagged('haggle: the superseded counter ($5,500) is flagged', HAGGLE, 'Confirming the project fee of $5,500.');
clean('haggle: the agreed $5,200 is clean', HAGGLE, 'Confirming the project fee of $5,200.');
const SITE = 'Client: What would the website cost?\nMe: For the full site it is $6,000.\nClient: That is over our budget. Could you do $5,000?\nMe: My lowest is $5,500.\nClient: Deal, $5,500.';
flagged('site haggle: the opening $6,000 is flagged', SITE, 'Confirming the fee of $6,000.');
clean('site haggle: the agreed $5,500 is clean', SITE, 'Confirming the fee of $5,500.');
const SPLIT = 'Sam: Our offer is 3,000 for the shoot.\nMe: I was hoping for 3,800.\nSam: Let us split the difference at 3,400.\nMe: 3,400 works for me.';
flagged('split the difference: the opening offer is flagged', SPLIT, 'Confirming the fee of $3,000.');
clean('split the difference: the agreed 3,400 is clean', SPLIT, 'Confirming the fee of $3,400.');
const SHOOT = 'Lena: What do you charge for a half-day shoot?\nMe: Normally 1,200.\nLena: Could you do 900?\nMe: I can stretch to 1,000.\nLena: OK, 1,000 then.';
flagged('shoot haggle: the list price is flagged', SHOOT, 'Hi Lena, confirming the half-day shoot at $1,200.');
clean('shoot haggle: the agreed price is clean', SHOOT, 'Hi Lena, confirming the half-day shoot at $1,000.');
const RATE = 'Dev: My rate is 95 an hour, billed weekly.\nClient: Fine, 95 an hour works.';
flagged('"95 an hour" vs "$110/hr" is flagged', RATE, 'Invoice: 20 hours at $110/hr = $2,200. Payment due in 14 days.');
clean('"20 hours at $95/hr = $1,900" is clean', RATE, 'Invoice: 20 hours at $95/hr = $1,900. Payment due in 14 days.');
flagged('"85 an hour" vs "$95 an hour" is flagged', 'Me: I bill 85 an hour for edits.\nClient: Sounds good.', 'Edits are billed at $95 an hour.');
clean('"85 an hour" vs "$85 an hour" is clean', 'Me: I bill 85 an hour for edits.\nClient: Sounds good.', 'Edits are billed at $85 an hour.');
flagged('"180 a night" vs "$210 a night" is flagged', 'Host: The cabin is 180 a night.\nMe: Great, three nights.', 'Booking: 3 nights at $210 a night.');
clean('3 nights at the said rate, with its total, is clean', 'Host: The cabin is 180 a night.\nMe: Great, three nights.', 'Booking: 3 nights at $180 a night, $540 total.');
clean('"2 a week" posting stays a frequency', 'Me: We do 2 a week, posted on Tuesdays and Fridays.', 'Plan: 2 posts a week, Tuesdays and Fridays.');
const ROUNDS = 'Client: How many rounds of edits do we get?\nMe: Two rounds are included.\nClient: OK.';
flagged('"Two rounds are included" vs "three rounds" is flagged', ROUNDS, 'Quote: website copy, 5 pages, $2,000, includes three rounds of revisions.');
clean('"Two rounds are included" vs "two rounds" is clean', ROUNDS, 'Quote: website copy, $2,000, includes two rounds of revisions.');
flagged('"Three concepts are part of the package" vs "four concepts"', 'Client: How many concepts will we see?\nMe: Three concepts are part of the package.', 'The package includes four concepts.');
flagged('client said "I will send", draft to them says "I will send you"', 'Priya: I will send the brand guidelines by Thursday.\nMe: Great, then I will start the mockups Friday.', 'Hi Priya, as discussed I will send you the brand guidelines by Thursday and you start the mockups Friday.');
flagged('"Dan: I will send the logo files" vs "I will send you the logo files"', 'Dan: I will send the logo files tomorrow.\nMe: Thanks.', 'Hi Dan, thanks for the call. I will send you the logo files tomorrow.');
clean('"You will send … and I will start" to the client is clean', 'Dan: I will send the logo files tomorrow.\nMe: Thanks.', 'Hi Dan, thanks. You will send the logo files tomorrow and I will start right after.');
clean('the writer\'s own promise stays clean', 'Me: I will send the proposal on Monday.\nDan: Great.', 'Hi Dan, I will send the proposal on Monday.');
console.log('==== Launch audit Dec 11: ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail ? 1 : 0);
