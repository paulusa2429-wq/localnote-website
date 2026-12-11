/* Regression tests for the 2026-12-10 final launch audit of proofaro.ai.
   Each case was a live miss or a wrong result before the fix:
     A1  mixed currencies: "£3,200 a month" was paired against the $10k-$12k
         budget (the budget "superseded" the retainer), so the real $ vs £
         mismatch on the retainer was missed
     A2  lakh / crore and Indian digit grouping (2,00,000) were not parsed;
         "two lakh rupees" vs "₹2,00,000" must agree, and a fix must keep
         the draft's own style (₹2,50,000, not ₹250,000)
     A3  the same number in a different currency is a clear mismatch, and
         its fix keeps the period ("£3,200 a month", not "£3,200")
     C1  count mismatches (5 vs 3 revisions, 2 vs 3 designers) showed as
         "Worth a look" instead of a red flag
     C2  label-style counts ("Revisions: 3") were not read at all
     W1  WhatsApp: "Done, 3 concepts by 20 December" did not count as
         accepting what the other side offered, so 2 vs 3 concepts and
         28 vs 20 December were not red flags
     A4  same number, different currency is High even after small talk
         ("Me: Ok." turn), matching jp-18/jp-43 in JP's battery
     S1  the nav band was 100vw wide on 30 pages; with classic scrollbars
         that is wider than the page and it scrolls sideways
     I1  invite forms: an optional product-updates box, unticked, whose
         value travels with the request
   Run: node test/audit-dec10.test.cjs -> exit 0 only if all pass. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'assets', 'checker.js'));
const W = require(path.join(ROOT, 'assets', 'whatsapp.js'));

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -- ' + detail : '')); }
}
const dump = r => JSON.stringify(r.flags.map(f => [f.type, f.confidence, f.meetingFactText, f.draftFactText, f.fix]));
const find = (r, type, mt, dt) => r.flags.find(f => f.type === type && (mt === undefined || (f.meetingFactText || '').includes(mt)) && (dt === undefined || (f.draftFactText || '').includes(dt)));

/* ---- A1 + A3: the audit's mixed-currency case ---- */
{
  const said = 'We agreed on two lakh rupees for the setup. The retainer is £3,200 a month. The budget is between $10k and $12k.';
  const wrote = 'Setup is ₹2,00,000. Retainer is $3,200 a month. Budget $11,000.';
  const r = C.check(said, wrote);
  const ret = find(r, 'Amount', '3,200', '3,200');
  ok('A1 retainer £ vs $ is flagged', !!ret, dump(r));
  ok('A3 currency change on the same amount is High', ret && ret.confidence === 'High', dump(r));
  ok('A3 fix keeps the period', ret && /£3,200 a month/.test(ret.fix || ''), ret && ret.fix);
  ok('A1 lakh setup is not flagged', !r.flags.some(f => /lakh|2,00,000/.test((f.meetingFactText || '') + (f.draftFactText || ''))), dump(r));
  ok('A1 $11,000 inside the $10k-$12k budget is not flagged', !r.flags.some(f => /11,000|10k|12k/.test((f.meetingFactText || '') + (f.draftFactText || ''))), dump(r));
  ok('A1 exactly one flag', r.flags.length === 1, dump(r));
}

/* ---- A4: currency-only change is High in a dialogue too ---- */
{
  const r = C.check('Client: The budget is €18,000.\nMe: Ok.', 'The budget is ₹18,000.');
  const f = r.flags.find(x => x.currencyOnly);
  ok('A4 € vs ₹ same number after "Me: Ok." is High', f && f.confidence === 'High', dump(r));
}

/* ---- A2: lakh / crore / Rs / Indian grouping ---- */
const silent = (said, wrote) => { const r = C.check(said, wrote); return r.flags.length === 0 ? true : dump(r); };
for (const [s, w] of [
  ['Setup is two lakh rupees.', 'Setup is ₹2,00,000.'],
  ['The fee is Rs 50,000.', 'The fee is fifty thousand rupees.'],
  ['The project is Rs. 1.5 crore.', 'The project is ₹1,50,00,000.'],
  ['Setup is two lakh fifty thousand rupees.', 'Setup is ₹2,50,000.'],
  ['Setup is 2 lakh.', 'Setup is INR 200,000.'],
]) {
  const v = silent(s, w);
  ok('A2 agrees: ' + s + ' / ' + w, v === true, v);
}
{
  const r = C.check('Setup is two lakh rupees.', 'Setup is ₹2,50,000.');
  const f = find(r, 'Amount');
  ok('A2 2 lakh vs ₹2,50,000 is High', f && f.confidence === 'High', dump(r));
  ok('A2 fix in Indian grouping', f && /₹2,00,000/.test(f.fix || ''), f && f.fix);
}
{
  const r = C.check('Setup is 2.5 lakh rupees.', 'Setup is ₹2,00,000.');
  const f = find(r, 'Amount');
  ok('A2 2.5 lakh vs ₹2,00,000 fix is ₹2,50,000', f && f.confidence === 'High' && /₹2,50,000/.test(f.fix || ''), dump(r));
}
{
  const r = C.check('Setup is ₹1.5L.', 'Setup is ₹1,40,000.');
  const f = find(r, 'Amount');
  ok('A2 ₹1.5L vs ₹1,40,000 is High with fix ₹1,50,000', f && f.confidence === 'High' && /₹1,50,000/.test(f.fix || ''), dump(r));
}
{
  const r = C.check('We have 2 lakh users.', 'We have 3 lakh users.');
  ok('A2 lakh as a count (users) is a quantity, not money', !!find(r, 'Quantity') && !find(r, 'Amount'), dump(r));
}

/* ---- C1 + C2: counts are red flags ---- */
for (const [s, w, m, d] of [
  ['Five revisions are included in the price.', 'The package includes 3 revisions.', 'ive revisions', '3 revisions'],
  ['We need two designers.', 'We will assign 3 designers.', 'two designers', '3 designers'],
  ['You get five revisions.', 'Revisions: 3', 'five revisions', '3'],
  ['Revisions: 5', 'You get 3 revisions.', '5', '3 revisions'],
]) {
  const r = C.check(s, w);
  const f = find(r, 'Quantity');
  ok('C count mismatch is High: ' + s + ' / ' + w, f && f.confidence === 'High', dump(r));
}
{
  const r = C.check('We agreed on the logo and five revisions.', 'We agreed on the logo and 5 revisions.');
  ok('C "and five revisions" agrees with 5 revisions', !find(r, 'Quantity'), dump(r));
}
{
  const r = C.check('Revisions: 3', 'You get 3 revisions.');
  ok('C2 label count that agrees is silent', !find(r, 'Quantity'), dump(r));
}

/* ---- W1: WhatsApp acceptance by restatement ---- */
const chatOf = lines => lines.join('\n');
const INV = 'INVOICE\nClient: Raj\nLogo design - 2 concepts\nAmount: Rs 18,000\nDue date: 28 December 2026\n';
const waFlags = chat => (W.check(chat, INV, { dateOrder: 'DMY' }).flags || []);
{
  const fl = waFlags(chatOf([
    '12/03/2026, 10:15 - Raj: Hi, for the logo project the price is 15,000 rupees',
    '12/03/2026, 10:16 - Me: Ok great',
    '12/03/2026, 10:17 - Raj: Delivery by 20 December, 3 concepts please',
    '12/03/2026, 10:18 - Me: Done, 3 concepts by 20 December',
  ]));
  const by = k => fl.find(f => (f.kind || f.type) === k);
  ok('W1 2 vs 3 concepts is High', by('quantity') && by('quantity').confidence === 'High', JSON.stringify(fl));
  ok('W1 28 vs 20 December is High', by('date') && by('date').confidence === 'High', JSON.stringify(fl));
  ok('W1 amount still High', by('amount') && by('amount').confidence === 'High', JSON.stringify(fl));
}
for (const reply of ['Done but 2 concepts by 20 December', 'Not done, 3 concepts by 20 December is too tight']) {
  const fl = waFlags(chatOf([
    '12/03/2026, 10:17 - Raj: Delivery by 20 December, 3 concepts please',
    '12/03/2026, 10:18 - Me: ' + reply,
  ]));
  const q = fl.find(f => (f.kind || f.type) === 'quantity');
  ok('W1 negative is not a clean accept: ' + reply, !(q && q.confidence === 'High' && q.agreedValue === '3 concepts'), JSON.stringify(fl));
}
{
  const fl = waFlags(chatOf([
    '12/03/2026, 10:17 - Raj: Delivery by 20 December, 3 concepts please',
    '12/03/2026, 10:18 - Me: Done, 2 concepts by 20 December',
  ]));
  const q = fl.find(f => (f.kind || f.type) === 'quantity');
  ok('W1 restating a different count is not an accept of 3', !(q && q.confidence === 'High' && q.agreedValue === '3 concepts'), JSON.stringify(fl));
}

/* ---- I1: invite opt-in box ---- */
const pages = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'test') continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.html') && fs.readFileSync(p, 'utf8').includes('id="invite-form"')) pages.push(p);
  }
})(ROOT);
ok('I1 invite forms found', pages.length >= 30, String(pages.length));
let boxOk = 0, unticked = 0, noteOk = 0, honeyOk = 0;
for (const p of pages) {
  const s = fs.readFileSync(p, 'utf8');
  const m = s.match(/<input id="invite-updates"[^>]*>/);
  if (m && /type="checkbox"/.test(m[0]) && /name="product_updates"/.test(m[0])) boxOk++;
  if (m && !/\bchecked\b/.test(m[0])) unticked++;
  // the form says updates are opt-in (Dec 11 trim reworded it to "Optional, unsubscribe any time." on the box itself)
  if ((s.includes('Product updates only if you tick the box above.') || s.includes('product updates. Optional, unsubscribe any time.')) && !s.includes('After that, occasional product updates')) noteOk++;
  if (/<input type="text" name="_honey" tabindex="-1" autocomplete="off" aria-hidden="true"/.test(s)) honeyOk++;
}
ok('I1 every invite form has the updates box', boxOk === pages.length, boxOk + '/' + pages.length);
ok('I1 the box is never pre-ticked', unticked === pages.length, unticked + '/' + pages.length);
ok('I1 the note no longer promises updates by default', noteOk === pages.length, noteOk + '/' + pages.length);
ok('I1 spam-trap field is hidden from screen readers and keyboard', honeyOk === pages.length, honeyOk + '/' + pages.length);

/* ---- S1: no page may paint a 100vw band (sideways scroll with classic scrollbars) ---- */
{
  const all = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'test') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.name.endsWith('.html')) all.push(p);
    }
  })(ROOT);
  const vw = all.filter(p => /width:100vw/.test(fs.readFileSync(p, 'utf8')));
  ok('S1 no page uses a 100vw band', vw.length === 0, vw.map(p => path.relative(ROOT, p)).join(', '));
  const navPages = all.filter(p => /\.nav::before\{/.test(fs.readFileSync(p, 'utf8')));
  const clipped = navPages.filter(p => /body\{[^}]*overflow-x:clip/.test(fs.readFileSync(p, 'utf8')));
  ok('S1 every page with the nav band clips sideways overflow', clipped.length === navPages.length, clipped.length + '/' + navPages.length);
}

/* the payload carries product_updates yes/no */
function payloadFor(page, ticked) {
  const html = fs.readFileSync(page, 'utf8');
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const endpoint = blocks.find(b => b.includes('PROOFARO_INVITE_ENDPOINT'));
  const wire = blocks.find(b => b.includes('function wireInviteForm'));
  const el = () => ({ value: '', checked: false, hidden: false, textContent: '', dataset: {}, style: {}, _l: {}, addEventListener(t, f) { (this._l[t] = this._l[t] || []).push(f); }, focus() {}, appendChild(c) { return c; } });
  const form = el(); const byId = { 'invite-form': form };
  form.elements = {
    email: Object.assign(el(), { value: 'dana@example.com' }),
    operating_system: Object.assign(el(), { value: 'macOS' }),
    _honey: el(), source: el(),
    product_updates: Object.assign(el(), { checked: ticked }),
  };
  form.reportValidity = () => true; form.reset = () => {}; form.querySelector = () => el();
  const calls = [];
  const sb = {
    document: { getElementById: id => byId[id] || (byId[id] = el()), createElement: el, createTextNode: t => ({ textContent: t }) },
    sessionStorage: { getItem: () => null },
    fetch: (url, o) => { calls.push(JSON.parse(o.body)); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ success: 'true' }) }); },
    setTimeout: (f) => 0, clearTimeout() {}, AbortController, console,
  };
  sb.window = sb; sb.goatcounter = { count() {} };
  vm.createContext(sb); vm.runInContext(endpoint, sb); vm.runInContext(wire, sb); sb.wireInviteForm();
  return form._l.submit[0]({ preventDefault() {} }).then(() => calls[0]);
}

(async () => {
  const home = path.join(ROOT, 'index.html');
  const yes = await payloadFor(home, true);
  const no = await payloadFor(home, false);
  ok('I1 ticked box sends product_updates: yes', yes && yes.product_updates === 'yes', JSON.stringify(yes));
  ok('I1 unticked box sends product_updates: no', no && no.product_updates === 'no', JSON.stringify(no));
  const priv = fs.readFileSync(path.join(ROOT, 'privacy.html'), 'utf8');
  ok('privacy: no default product updates promise', !priv.includes('After that, occasional product updates'));
  ok('privacy: EU and UK section present, no draft markers left', priv.includes('id="eu-uk"') && !/DRAFT/.test(priv));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
