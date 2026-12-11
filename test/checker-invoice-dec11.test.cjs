// Invoice and contract lines (Dec 11): label-style counts from a PDF or Word
// invoice must meet the same count said on the call.
const assert = require('assert');
const C = require('../assets/checker.js');
const call = '[01:10] Maya Chen: We want three revision rounds, twenty-five seats and five team members, at four thousand eight hundred dollars a month, net 30.';
const flags = d => C.check(call, d).flags.map(f => f.type);
assert.deepStrictEqual(flags('Revision rounds: 2'), ['Quantity']);
assert.deepStrictEqual(flags('Revision rounds: 3'), []);
assert.deepStrictEqual(flags('Team members: 4'), ['Quantity']);
assert.deepStrictEqual(flags('Seats: 20'), ['Quantity']);
assert.deepStrictEqual(flags('Total seats: 25'), []);
const inv = 'Invoice - Bright Studio\nClient: Maya Chen\nWebsite redesign: $4,000 per month\nRevision rounds: 2\nPayment terms: net 45';
const types = C.check(call, inv).flags.map(f => f.type).sort();
assert.ok(types.includes('Amount') && types.includes('Quantity'), JSON.stringify(types));
console.log('checker-invoice-dec11: ok');
