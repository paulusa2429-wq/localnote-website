/* Speaker-labelled first person (2026-12-11): on a line labelled with a name ("Sam: I'll send it"),
   "I" / "I'll" / "I'm" / "me" is that speaker. Before the fix, "I'll" (no space before 'll) and
   "Yes, I'll ..." slipped past the speaker rule, so "Sam will send it" in the email was flagged
   High as "Sam vs I". Pinned:
   - the right owner in the email stays clean, in each first-person form;
   - the wrong owner is still flagged, and now quotes the speaker's name, not "I";
   - a line that names someone else keeps that person as the owner.
   Run: node test/checker-speaker-i-dec11.test.cjs -> exit 0 only if all pass. */
'use strict';
const path = require('path');
const C = require(path.join(__dirname, '..', 'assets', 'checker.js'));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -- ' + detail : '')); }
}
const names = (call, email) => C.check(call, email).flags.filter((f) => f.type === 'Name').map((f) => f.draftFactText + ' vs ' + f.meetingFactText);
const show = (call, email) => JSON.stringify(names(call, email));
const clean = [
  ["Sam: I'll send the proposal by Friday.\nMaya: Great, thanks.", 'Hi Maya, Sam will send the proposal by Friday.'],
  ["Sam: I’ll send the proposal by Friday.\nMaya: Great, thanks.", 'Hi Maya, Sam will send the proposal by Friday.'],
  ['Sam: I will send the proposal by Friday.\nMaya: Great.', 'Sam will send the proposal by Friday.'],
  ["Maya: Sam, can you send the proposal by Friday?\nSam: Yes, I'll send it by Friday.", 'Sam will send the proposal by Friday.'],
  ["Sam: Leave it with me, I'll handle the invoice.\nMaya: Thanks.", 'Sam will handle the invoice.'],
  ["[00:01:12] Sam: I'll send the proposal by Friday.\n[00:01:20] Maya: Great.", 'Sam will send the proposal by Friday.'],
];
clean.forEach(([call, email], i) => ok('right owner stays clean #' + (i + 1), names(call, email).length === 0, show(call, email)));
ok('wrong owner is flagged with the speaker’s name',
  JSON.stringify(names("Sam: I'll send the proposal by Friday.\nMaya: Great, thanks.", 'Maya will send the proposal by Friday.')) === JSON.stringify(['Maya vs Sam']),
  show("Sam: I'll send the proposal by Friday.\nMaya: Great, thanks.", 'Maya will send the proposal by Friday.'));
ok('a line naming someone else keeps that owner',
  names('Sam: I think Maya will send it by Friday.\nMaya: Sure.', 'Sam will send it by Friday.').length === 1,
  show('Sam: I think Maya will send it by Friday.\nMaya: Sure.', 'Sam will send it by Friday.'));
console.log('==== Speaker first person: ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail ? 1 : 0);
