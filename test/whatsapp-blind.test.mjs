/* Blind-set gate for WhatsApp mode (spec: same gate as the meeting checker).
   120 pairs: 50 correct (zero High allowed), 40 planted (the planted type
   must be caught High), 30 tricky (never High). Run: node test/whatsapp-blind.test.mjs */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const W = require('../assets/whatsapp.js');
const cases = JSON.parse(readFileSync(new URL('./whatsapp-blind.json', import.meta.url), 'utf8'));

let failures = [];
const tally = { correct: 0, planted: 0, tricky: 0 };
for (const c of cases) {
  const r = W.check(c.chat, c.doc, { client: c.client || null });
  if (!r.ok) { failures.push(`${c.id}: check failed (${r.error})`); continue; }
  const highs = r.flags.filter(f => f.confidence === 'High');
  if (c.cat === 'correct') {
    if (highs.length) failures.push(`${c.id}: correct doc got High ${JSON.stringify(highs.map(h => h.type))}`);
    else tally.correct++;
  } else if (c.cat === 'planted') {
    if (highs.some(h => h.type === c.expectHighType)) tally.planted++;
    else failures.push(`${c.id}: planted ${c.expectHighType} not caught High (flags: ${JSON.stringify(r.flags.map(f => f.type + ':' + f.confidence))})`);
  } else {
    if (highs.length) failures.push(`${c.id}: tricky case got High ${JSON.stringify(highs.map(h => h.type))}`);
    else tally.tricky++;
  }
}
console.log(`correct ${tally.correct}/50 · planted ${tally.planted}/40 · tricky ${tally.tricky}/30`);
failures.forEach(f => console.log('FAIL', f));
console.log(failures.length ? `GATE FAILED (${failures.length})` : 'GATE PASSED');
process.exit(failures.length ? 1 : 0);
