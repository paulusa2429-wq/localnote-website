/* Feature B/C engine tests (WB, LC, GP series) for assets/whatsapp.js.
   Run: node test/whatsapp.test.mjs   (no dependencies)
   WB27/WB28 (real phones), WB29 (print render) and WB30 (network) are
   browser/device tests — see the session report; everything else is here. */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const W = require('../assets/whatsapp.js');

let fails = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + extra}`); if (!cond) fails++; };
const A = '12/11/2026, 10:02 am - Ravi Kumar: ';
const B = '12/11/2026, 10:05 am - Meera Shah: ';
const chat = (lines) => lines.join('\n');

/* WB1 Android 12h */ {
  const p = W.parseChat(chat([A + 'Hello', B + 'Hi there']), { dateOrder: 'DMY' });
  ok('WB1 android 12h parse', p.messages.length === 2 && p.messages[0].sender === 'Ravi Kumar' && p.messages[0].time === '10:02' && p.messages[0].date === '2026-11-12', JSON.stringify(p.messages[0]));
}
/* WB2 Android 24h */ {
  const p = W.parseChat('25/12/2026, 14:35 - Ravi Kumar: Hello', {});
  ok('WB2 android 24h + DMY detection', p.messages[0].time === '14:35' && p.messages[0].date === '2026-12-25');
}
/* WB3 2-digit year */ {
  const p = W.parseChat('12/11/26, 9:05 am - Ravi Kumar: Hello', { dateOrder: 'DMY' });
  ok('WB3 two-digit year', p.messages[0].date === '2026-11-12');
}
/* WB4 iPhone brackets + seconds */ {
  const p = W.parseChat('[12/11/2026, 10:02:31 am] Ravi Kumar: Hello', { dateOrder: 'DMY' });
  ok('WB4 iphone bracket + seconds', p.messages.length === 1 && p.messages[0].time === '10:02' && p.messages[0].text === 'Hello', JSON.stringify(p.messages[0]));
}
/* WB5 hidden characters U+202F / U+200E */ {
  const p = W.parseChat('[12/11/2026, 10:02:31\u202Fam] \u200ERavi Kumar: Hello', { dateOrder: 'DMY' });
  ok('WB5 narrow no-break space + LRM', p.messages.length === 1 && p.messages[0].sender === 'Ravi Kumar');
}
/* WB6 dot separators + "p. m." */ {
  const p = W.parseChat('12.11.2026, 4:32 p. m. - Ravi Kumar: Hola', { dateOrder: 'DMY' });
  ok('WB6 dot dates + p. m.', p.messages.length === 1 && p.messages[0].time === '16:32', JSON.stringify(p.messages[0]));
}
/* WB7 50k performance */ {
  const lines = [];
  for (let i = 0; i < 50000; i++) lines.push(`12/11/2026, 10:${String(i % 60).padStart(2, '0')} am - User ${i % 7}: message number ${i} about nothing much`);
  const t0 = Date.now();
  const p = W.parseChat(lines.join('\n'), {});
  const ms = Date.now() - t0;
  ok(`WB7 50,000 messages parsed in ${ms}ms (<3000)`, p.messages.length === 50000 && ms < 3000, `${p.messages.length} msgs`);
}
/* WB8 not a WhatsApp export */ {
  const r = W.check('Dear Sir,\nPlease find attached the invoice.\nRegards', 'Invoice: ₹100');
  ok('WB8 non-export rejected', r.ok === false && r.error === 'notWhatsApp', JSON.stringify(r.error));
}
/* WB9 skip lines */ {
  const p = W.parseChat(chat([
    '12/11/2026, 9:00 am - Messages and calls are end-to-end encrypted. Tap to learn more.',
    A + '<Media omitted>', B + 'image omitted', A + 'This message was deleted',
    B + 'Missed voice call', A + 'Real message here', B + '<attached: IMG-2026.jpg>'
  ]), { dateOrder: 'DMY' });
  ok('WB9 system/media/deleted/call lines skipped', p.messages.length === 1 && p.messages[0].text === 'Real message here', JSON.stringify(p.messages.map(m => m.text)));
}
/* WB10+WB11 negotiation: 45k? -> 40 final -> thumbs up = 40,000 agreed */ {
  const c = chat([A + 'Kitchen ka 45k lagega', B + '40 final', '12/11/2026, 10:06 am - Ravi Kumar: 👍']);
  const good = W.check(c, 'Kitchen: ₹40,000', { dateOrder: 'DMY' });
  const bad = W.check(c, 'Kitchen: ₹45,000', { dateOrder: 'DMY' });
  ok('WB10/11 bare-number chain agrees 40,000', good.ok && good.flags.length === 0 && good.matches.length === 1, JSON.stringify(good.flags));
  ok('WB11 doc at the old 45k is High', bad.flags.some(f => f.type === 'amount' && f.confidence === 'High'), JSON.stringify(bad.flags));
}
/* WB12 offered, never accepted -> Low only */ {
  const c = chat([A + 'I can do the kitchen for ₹40,000', B + 'Let me think about it']);
  const r = W.check(c, 'Kitchen: ₹48,000', { dateOrder: 'DMY' });
  ok('WB12 offered-not-accepted is Low with reason', r.flags.length === 1 && r.flags[0].confidence === 'Low' && r.flags[0].reason === 'Offered, not clearly accepted', JSON.stringify(r.flags));
}
/* WB13 acceptance after 48h -> Low */ {
  const c = chat([A + 'Kitchen: ₹40,000 final', '15/11/2026, 11:00 am - Meera Shah: ok done']);
  const r = W.check(c, 'Kitchen: ₹48,000', { dateOrder: 'DMY' });
  ok('WB13 late acceptance stays Low', r.flags.length === 1 && r.flags[0].confidence === 'Low', JSON.stringify(r.flags));
}
/* WB14 later agreed value replaces earlier */ {
  const c = chat([A + 'Price is ₹40,000', B + 'ok', A + 'Actually materials went up, ₹42,000 now', B + 'fine, agreed']);
  const r = W.check(c, 'Materials: ₹42,000', { dateOrder: 'DMY' });
  const r2 = W.check(c, 'Materials: ₹40,000', { dateOrder: 'DMY' });
  ok('WB14 renegotiated value wins', r.flags.length === 0 && r2.flags.some(f => f.confidence === 'High'), JSON.stringify([r.flags, r2.flags]));
}
/* WB15 currencies + shorthand */ {
  const cases = [
    ['Rs 40,000', 40000, 'INR'], ['₹1,50,000', 150000, 'INR'], ['40k', 40000, null], ['1.5L', 150000, 'INR'],
    ['1.5 lakh', 150000, 'INR'], ['2 crore', 20000000, 'INR'], ['$500', 500, 'USD'], ['£250', 250, 'GBP'],
    ['€300', 300, 'EUR'], ['AED 900', 900, 'AED'], ['R$ 700', 700, 'BRL'], ['Rs. 999', 999, 'INR']
  ];
  const allOk = cases.every(([txt, v, cur]) => {
    const f = W.extractFacts('Price: ' + txt).find(x => x.kind === 'amount');
    return f && f.value === v && f.currency === cur;
  });
  ok('WB15 currency + shorthand table', allOk, JSON.stringify(cases.map(([t]) => [t, W.extractFacts('Price: ' + t)])));
}
/* WB16 English number words */ {
  const f = W.extractFacts('The fee is forty thousand rupees').find(x => x.kind === 'amount');
  ok('WB16 number words', !!f && f.value === 40000 && f.currency === 'INR', JSON.stringify(f));
}
/* WB17 included vs extra */ {
  const r = W.check(W.SAMPLE.chat, 'Tiles: extra', { dateOrder: 'DMY' });
  ok('WB17 tiles extra vs included is High', r.flags.some(f => f.type === 'included' && f.confidence === 'High'), JSON.stringify(r.flags));
}
/* WB18 different period -> Low */ {
  const c = chat([A + 'Support is ₹40,000 per month', B + 'ok done']);
  const r = W.check(c, 'Support: ₹40,000 per year', { dateOrder: 'DMY' });
  ok('WB18 period clash is Low', r.flags.length === 1 && r.flags[0].confidence === 'Low' && r.flags[0].reason === 'Different period or unit', JSON.stringify(r.flags));
}
/* WB19 different item -> never High */ {
  const c = chat([A + 'Kitchen renovation: ₹40,000', B + 'ok']);
  const r = W.check(c, 'Bathroom renovation: ₹48,000', { dateOrder: 'DMY' });
  ok('WB19 different item never High', !r.flags.some(f => f.confidence === 'High'), JSON.stringify(r.flags));
}
/* WB20 group chat: client pick decides whose acceptance counts */ {
  const c = chat([A + 'Kitchen: ₹40,000', '12/11/2026, 10:06 am - Rohit Verma: ok', B + 'I need to check first']);
  const asClient = W.check(c, 'Kitchen: ₹48,000', { dateOrder: 'DMY', client: 'Meera Shah' });
  const asRohit = W.check(c, 'Kitchen: ₹48,000', { dateOrder: 'DMY', client: 'Rohit Verma' });
  ok('WB20 group: acceptance by non-client does not agree', !asClient.flags.some(f => f.confidence === 'High'), JSON.stringify(asClient.flags));
  ok('WB20 group: acceptance by the client agrees', asRohit.flags.some(f => f.confidence === 'High'), JSON.stringify(asRohit.flags));
}
/* WB24 multi-line message stays together */ {
  const p = W.parseChat(chat([A + 'Line one', 'line two continues', B + 'ok']), { dateOrder: 'DMY' });
  ok('WB24 multi-line message joined', p.messages.length === 2 && p.messages[0].text.includes('line two continues'), JSON.stringify(p.messages.map(m => m.text)));
}
/* WB25 chat amount without currency assumes the invoice currency on the match */ {
  const c = chat([A + 'Total 40k for the kitchen', B + 'done']);
  const r = W.check(c, 'Kitchen: ₹40,000', { dateOrder: 'DMY' });
  ok('WB25 assumed-currency note', r.matches.length === 1 && r.matches[0].assumedCurrency === 'INR', JSON.stringify(r.matches));
}
/* WB26 currency clash -> Low */ {
  const c = chat([A + 'Fee is $500', B + 'ok']);
  const r = W.check(c, 'Fee: £500', { dateOrder: 'DMY' });
  ok('WB26 currency clash is Low', r.flags.length === 1 && r.flags[0].confidence === 'Low' && r.flags[0].reason === 'Different period or unit', JSON.stringify(r.flags));
}
/* WB31 over 200k messages asks for a shorter range */ {
  const p = W.parseChat(Array.from({ length: 200001 }, (_, i) => `12/11/2026, 10:00 am - U: m${i}`).join('\n'), {});
  ok('WB31 tooLong over 200k', p.tooLong === true);
}
/* WB32 the sample catches all three */ {
  const r = W.check(W.SAMPLE.chat, W.SAMPLE.invoice, { dateOrder: 'DMY' });
  const types = r.flags.filter(f => f.confidence === 'High').map(f => f.type).sort();
  ok('WB32 sample: amount+included+date all High', JSON.stringify(types) === '["amount","date","included"]', JSON.stringify(r.flags));
}
/* LC1 lock-in from a check lists agreed + offered items */ {
  const r = W.check(W.SAMPLE.chat, W.SAMPLE.invoice, { dateOrder: 'DMY' });
  ok('LC1 agreements listed for lock-in', r.agreements.length >= 3 && r.agreements.some(a => a.state === 'agreed'), JSON.stringify(r.agreements.map(a => a.kind + ':' + a.state)));
}
/* LC2 English template verbatim shape */ {
  const msg = W.buildLockin('en', { name: 'Ravi', items: [{ item: 'Kitchen', value: '₹40,000' }], date: '15 Dec' });
  ok('LC2 english lock-in template', msg.startsWith('Hi Ravi, just confirming what we agreed:') && msg.includes('• Kitchen: ₹40,000') && msg.includes('Finish by 15 Dec.') && msg.endsWith('Please reply OK to confirm. Thanks!'), msg);
}
/* LC3 Hinglish template verbatim shape */ {
  const msg = W.buildLockin('hinglish', { name: 'Ravi', items: [{ item: 'Kitchen', value: '₹40,000' }], date: '15 Dec' });
  ok('LC3 hinglish lock-in template', msg.includes('jo humne decide kiya woh confirm kar raha/rahi hoon:') && msg.includes('15 Dec tak kaam complete.') && msg.includes('Please OK reply kar dijiye. Thanks!'), msg);
}
/* LC6 a client OK after a lock-in counts as acceptance (B4 rules) */ {
  const c = chat([A + 'Kitchen: ₹40,000. Finish by 15 Dec', B + 'OK']);
  const r = W.check(c, 'Kitchen: ₹40,000', { dateOrder: 'DMY' });
  ok('LC6 OK reply agrees the values', r.matches.length === 1, JSON.stringify(r.flags));
}
/* LC7 pending languages are structured but not live */ {
  ok('LC7 HI/ES/PT marked awaiting native speaker', W.LOCKIN_LANGS.filter(l => !l.live).map(l => l.id).join(',') === 'hi,es,pt' && W.LOCKIN_LANGS.filter(l => l.live).length === 2);
}
/* GP1 reminder appears on a match (data level) */ {
  const c = chat([A + 'Kitchen: ₹40,000', B + 'ok done']);
  const r = W.check(c, 'Kitchen: ₹40,000', { dateOrder: 'DMY' });
  ok('GP1 matched agreed amount present', r.matches.length === 1 && !!r.matches[0].chat, JSON.stringify(r.matches));
}
/* GP2 friendly template verbatim shape */ {
  const msg = W.buildReminder('friendly', { name: 'Meera', amount: '₹40,000', date: '2026-11-12', time: '10:02', quote: 'Kitchen: ₹40,000' });
  ok('GP2 friendly reminder', msg.startsWith('Hi Meera, a gentle reminder about the invoice for ₹40,000.') && msg.includes('the amount is ₹40,000') && msg.endsWith('Thank you!'), msg);
}
/* GP3 quote shortened to <=80 chars, cleanly */ {
  const long = 'word '.repeat(40).trim();
  const q = W.shortenQuote(long, 80);
  ok('GP3 quote cap 80 with ellipsis', q.length <= 80 && q.endsWith('…') && !q.endsWith(' …'), q);
}
/* GP4 templates never add threats/legal/deadline words */ {
  const all = [W.buildReminder('friendly', { name: 'X', amount: '₹1', date: 'd', time: 't', quote: 'q' }),
               W.buildReminder('firm', { name: 'X', amount: '₹1', date: 'd', time: 't', quote: 'q' }),
               W.buildLockin('en', { name: 'X', items: [], date: '' }), W.buildLockin('hinglish', { name: 'X', items: [], date: '' })].join(' ');
  ok('GP4 no threat/legal words', !/\b(legal|court|penalt|lawyer|sue|final notice|last warning|deadline|overdue charge|interest will)\b/i.test(all), all);
}
/* GP5 firm template verbatim shape */ {
  const msg = W.buildReminder('firm', { name: 'Meera', amount: '₹40,000', date: '2026-11-12', time: '10:02', quote: 'ok' });
  ok('GP5 firm reminder', msg.includes('following up on the invoice for ₹40,000, as agreed on 2026-11-12 at 10:02') && msg.includes('Please confirm the payment date.'), msg);
}

/* WB33 (JP, Dec 10): the concepts case — the client asked for 3 concepts
   by 20 December, the freelancer's "Done" accepted both, and the invoice
   moved both. BOTH are confirmed mismatches (High, agreed), and the fee
   that was also accepted stays caught at High. */
{
  const c = chat([A + 'Please make 3 concepts for the logo. I need them by 20 December. Fee ₹18,000.', B + 'Done']);
  const r = W.check(c, 'Invoice: 2 concepts delivered. Payment due 28 December. Total ₹15,000.', { dateOrder: 'DMY' });
  const byType = {}; r.flags.forEach(f => { byType[f.type] = f; });
  ok('WB33 concepts: quantity High/agreed', !!byType.quantity && byType.quantity.confidence === 'High' && byType.quantity.state === 'agreed', JSON.stringify(r.flags));
  ok('WB33 concepts: date High/agreed', !!byType.date && byType.date.confidence === 'High' && byType.date.state === 'agreed', JSON.stringify(r.flags));
  ok('WB33 concepts: amount High/agreed (₹18,000 vs ₹15,000)', !!byType.amount && byType.amount.confidence === 'High' && byType.amount.state === 'agreed', JSON.stringify(r.flags));
}
/* WB34 (JP, Dec 10): the same case with the invoice in labelled lines —
   "Delivery date: 28 December" carries the deadline role while the chat
   date carries none; with exactly one date on each side they are the
   same deadline and the move flags High (before the fix the date was
   never compared at all, only listed as unmatched). */
{
  const c = chat([A + 'Please make 3 concepts for the logo. I need them by 20 December.', B + 'Done']);
  const r = W.check(c, 'Invoice\nConcepts: 2\nDelivery date: 28 December\nAmount: ₹15,000', { dateOrder: 'DMY' });
  const dateFlag = r.flags.find(f => f.type === 'date');
  ok('WB34 labelled invoice lines: date High/agreed', !!dateFlag && dateFlag.confidence === 'High' && dateFlag.state === 'agreed', JSON.stringify(r.flags));
  ok('WB34 labelled invoice lines: quantity High/agreed', r.flags.some(f => f.type === 'quantity' && f.confidence === 'High' && f.state === 'agreed'), JSON.stringify(r.flags));
}
/* WB35 (JP, Dec 10): ordinal and numeric invoice dates pair with the
   agreed date the same way ("28th December", "28/12") */
{
  const c = chat([A + 'Please make 3 concepts by 20 December.', B + 'Done']);
  const r1 = W.check(c, 'Invoice: 2 concepts, delivery by 28th December.', { dateOrder: 'DMY' });
  ok('WB35 ordinal date High/agreed', r1.flags.some(f => f.type === 'date' && f.confidence === 'High' && f.state === 'agreed'), JSON.stringify(r1.flags));
  const r2 = W.check(c, 'Invoice: 2 concepts, delivery 28/12.', { dateOrder: 'DMY' });
  ok('WB35 numeric date High/agreed', r2.flags.some(f => f.type === 'date' && f.confidence === 'High' && f.state === 'agreed'), JSON.stringify(r2.flags));
}

console.log(fails ? `\n${fails} FAILURES` : '\nALL WHATSAPP ENGINE TESTS PASS');
process.exit(fails ? 1 : 0);
