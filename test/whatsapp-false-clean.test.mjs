/* False-clean regression tests (Dec 6) for assets/whatsapp.js.
   The defect: chat "…renewal at 4,800 dollars a month…" vs invoice
   "Invoice for the pilot: 4,000 dollars a month…" returned
   "No mismatches found" — the amounts were never paired because their
   item labels share no words. Two fixes are gated here:
   (B) single-amount pairing — exactly one amount per side, same
       currency / explicit period / role → compare even if labels differ;
   (A) honesty — values that exist on both sides but were never paired
       are returned in `unmatched`, so the result can name them instead
       of reading as a clean pass.
   Run: node test/whatsapp-false-clean.test.mjs   (no dependencies) */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const W = require('../assets/whatsapp.js');

let fails = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + extra}`); if (!cond) fails++; };
const chat = (lines) => lines.join('\n');
const bareClean = (r) => r.flags.length === 0 && !(r.unmatched && r.unmatched.chat.length && r.unmatched.doc.length);

/* FC1 the original failing pair: assent buried in a content message
   keeps the amount "offered" (rule unchanged), but the single-amount
   pairing must still compare it — Low, never a bare clean. */
{
  const c = chat([
    '12/01/26, 10:15 AM - Maya Chen: Hi, confirming the renewal at 4,800 dollars a month for all twenty-five seats.',
    '12/01/26, 10:16 AM - Dana Park: Perfect. Onboarding is included, and we start January 12.',
    '12/01/26, 10:17 AM - Maya Chen: Agreed. Net 30 terms as usual.'
  ]);
  const r = W.check(c, 'Invoice for the pilot: 4,000 dollars a month, starting January 12. Onboarding included.');
  const f = r.flags.find((x) => x.type === 'amount');
  ok('FC1 original pair flags the amount (Low, offered)', !!f && f.confidence === 'Low' && f.state === 'offered' && f.reason === 'Offered, not clearly accepted', JSON.stringify(r.flags));
  ok('FC1 original pair is not a bare clean', !bareClean(r), JSON.stringify(r.unmatched));
}

/* FC2 pure acceptance as its own message + mismatched labels:
   the amount is agreed, so the same pairing must flag High. */
{
  const c = chat([
    '12/01/26, 10:15 AM - Maya Chen: Hi, confirming the renewal at 4,800 dollars a month for all twenty-five seats.',
    '12/01/26, 10:16 AM - Dana Park: Perfect.',
    '12/01/26, 10:17 AM - Dana Park: Onboarding is included, and we start January 12.'
  ]);
  const r = W.check(c, 'Invoice for the pilot: 4,000 dollars a month, starting January 12. Onboarding included.');
  ok('FC2 accepted + label mismatch flags High', r.flags.some((x) => x.type === 'amount' && x.confidence === 'High'), JSON.stringify(r.flags));
}

/* FC3 (jp-24) two amounts per side: NO cross-pairing, no flags from the
   single-amount rule — and all four amounts are listed as unmatched. */
{
  const c = chat([
    '12/01/26, 10:15 AM - Maya Chen: Confirming the renewal at 4,800 dollars a month.',
    '12/01/26, 10:16 AM - Maya Chen: The redesign is a one-time 2,000 dollars.',
    '12/01/26, 10:17 AM - Dana Park: Ok done'
  ]);
  const doc = 'Pilot fee: 4,000 dollars a month\nHosting: 500 dollars a year';
  const r = W.check(c, doc);
  ok('FC3 two-per-side: no flags at all', r.flags.length === 0, JSON.stringify(r.flags));
  const cd = (r.unmatched.chat || []).map((u) => u.display).join(' | ');
  const dd = (r.unmatched.doc || []).map((u) => u.display).join(' | ');
  ok('FC3 unmatched lists both chat amounts', cd.includes('$4,800 a month') && cd.includes('$2,000'), cd);
  ok('FC3 unmatched lists both doc amounts', dd.includes('$4,000 a month') && dd.includes('$500 a year'), dd);
}

/* FC4 (jp-25) acceptance buried in a longer message: the acceptance
   rule is unchanged (no High), but the un-compared amounts must
   surface — a flag or the unmatched list — never a bare clean. */
{
  const c = chat([
    '12/01/26, 10:15 AM - Maya Chen: Hi, confirming the renewal at 4,800 dollars a month.',
    '12/01/26, 10:16 AM - Dana Park: Perfect. Also, can you send the deck?'
  ]);
  const r = W.check(c, 'Invoice for the pilot: 4,000 dollars a month.');
  ok('FC4 buried acceptance: no High flag', !r.flags.some((x) => x.confidence === 'High'), JSON.stringify(r.flags));
  ok('FC4 buried acceptance: not a bare clean', !bareClean(r), JSON.stringify({ flags: r.flags, unmatched: r.unmatched }));
}

/* FC5 the built-in SAMPLE still produces its 3 High flags. */
{
  const r = W.check(W.SAMPLE.chat, W.SAMPLE.invoice, { dateOrder: 'DMY' });
  const types = r.flags.filter((f) => f.confidence === 'High').map((f) => f.type).sort();
  ok('FC5 sample: 3 High (amount, date, included)', JSON.stringify(types) === '["amount","date","included"]', JSON.stringify(r.flags));
}

/* FC6 a genuinely matching pair (labels differ, values equal):
   a clean result is allowed — matched, no flags, nothing unmatched. */
{
  const c = chat([
    '12/01/26, 10:15 AM - Maya Chen: Confirming the renewal at 4,800 dollars a month.',
    '12/01/26, 10:16 AM - Dana Park: Ok done'
  ]);
  const r = W.check(c, 'Invoice for the pilot: 4,800 dollars a month.');
  ok('FC6 matching pair is a true clean', r.flags.length === 0 && r.matches.length === 1 &&
    r.unmatched.chat.length === 0 && r.unmatched.doc.length === 0, JSON.stringify({ flags: r.flags, matches: r.matches, unmatched: r.unmatched }));
}

/* FC7 sample-deal flow still works on the SAMPLE: lock-in builds from
   the check's agreements, reminder builds from a matched amount. */
{
  const r = W.check(W.SAMPLE.chat, W.SAMPLE.invoice, { dateOrder: 'DMY' });
  const items = r.agreements.map((a) => ({ item: a.item, value: a.display }));
  const lockin = W.buildLockin('en', { name: 'Ravi', items: items, date: '15 Dec' });
  ok('FC7 lock-in builds from SAMPLE agreements', lockin.includes('confirming what we agreed') && items.length >= 3, lockin);
  const c2 = chat(['12/11/2026, 10:02 am - Ravi Kumar: Kitchen: ₹40,000', '12/11/2026, 10:05 am - Meera Shah: ok done']);
  const r2 = W.check(c2, 'Kitchen: ₹40,000', { dateOrder: 'DMY' });
  const m = r2.matches[0];
  const rem = m && W.buildReminder('friendly', { name: 'Meera', amount: m.display, date: m.chat.date, time: m.chat.time, quote: m.chat.text });
  ok('FC7 reminder builds from a match', !!rem && rem.includes('gentle reminder'), String(rem));
}

console.log(fails ? `\n${fails} FAILURES` : '\nALL FALSE-CLEAN TESTS PASS');
process.exit(fails ? 1 : 0);
