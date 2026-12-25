/*
 * Tests for assistant-parser.js. No dependencies:
 *   node tests/assistant-parser.test.js
 *
 * Add a case whenever a real message is parsed wrongly.
 */
const assert = require('assert');
const { parseTransactionMessage: parse, parseDraftReply: reply, isUndoRequest } = require('../assistant-parser.js');

// [message, expected fields] - only the listed fields are checked.
const drafts = [
  // Amount formats
  ['sold 3 ankara gown 15k each', { type: 'income', amount: 45000, quantity: 3, unitPrice: 15000 }],
  ['sold 3 ankara gown 15k each, she pay transfer', { type: 'income', amount: 45000, channel: 'Bank transfer' }],
  ['add expense 1.5m generator', { type: 'expense', amount: 1500000, category: 'Rent & utilities' }],
  ['transport 2k', { type: 'expense', amount: 2000, category: 'Transport' }],
  ['sold 2 shoes N15,000', { type: 'income', amount: 15000 }],
  ['sold 2 shoes ₦15,000', { type: 'income', amount: 15000 }],
  ['sold 2 shoes for 15000 naira', { type: 'income', amount: 15000 }],
  ['received 2.5m from Alhaji Musa', { type: 'income', amount: 2500000, counterparty: 'Alhaji Musa' }],
  ['bought fabric 22,500', { type: 'expense', amount: 22500, category: 'Stock & supplies' }],
  ['fuel 7,500', { type: 'expense', amount: 7500, category: 'Transport' }],

  // Numbers that are not the amount
  ['sold bags for 30,000 on 12/12', { type: 'income', amount: 30000 }],
  ['sold bags for 30000 on 12/12/2026', { type: 'income', amount: 30000 }],
  ['add sale 5000 for 2 wigs', { type: 'income', amount: 5000 }],
  ['Received 50000 from Mrs Ade for invoice INV-001', { type: 'income', amount: 50000, counterparty: 'Mrs Ade' }],
  ['sold 4 crates of eggs 3500 each on 3rd dec', { type: 'income', amount: 14000, quantity: 4 }],
  ['paid 3000 for delivery to 08031234567', { type: 'expense', amount: 3000, category: 'Transport' }],

  // Direction
  ['I spent 5000 on fuel', { type: 'expense', amount: 5000, category: 'Transport' }],
  ['customer paid me 20000', { type: 'income', amount: 20000 }],
  ['I collect 25000 from my customer', { type: 'income', amount: 25000 }],
  ['paid 3000 for tax consultant', { type: 'expense', amount: 3000 }],
  ['paid shop rent 150k', { type: 'expense', amount: 150000, category: 'Rent & utilities' }],
  ['paid my apprentice 20k', { type: 'expense', amount: 20000, category: 'Payroll' }],
  ['sold 1 phone 85k cash', { type: 'income', amount: 85000, channel: 'Cash' }],
  ['customer pay 12k by pos for 2 tops', { type: 'income', amount: 12000, channel: 'POS' }],
  ['braiding service 8k', { kind: 'none' }],

  // Paid, partly paid, unpaid
  ['sold 2 gowns 40k on credit to Mrs Bello', { type: 'income', amount: 40000, paymentStatus: 'unpaid', paidAmount: 0 }],
  ['bought fabric 22,500 from Mama Chidi, still owe her 5k', { type: 'expense', amount: 22500, paymentStatus: 'partial', paidAmount: 17500 }],
  ['sold 30k of perfume, balance 10k', { type: 'income', amount: 30000, paymentStatus: 'partial', paidAmount: 20000 }]
];

// Messages that must not create a draft at all (questions, chat).
const notLogging = [
  'how much did I make this month?',
  'how much did I spend on fuel?',
  'what is my biggest expense?',
  'who never pay me?',
  'show my sales',
  'hello',
  'summarise my income and expenses',
  'what is my VAT?'
];

// Messages that look like logging but need more information.
const incomplete = [
  ['record an expense for delivery', ['amount']],
  ['add 5000 for wigs', ['direction']],
  ['sold 5000', ['description']]
];

const replies = [
  ['yes', { kind: 'confirm' }],
  ['Ok', { kind: 'confirm' }],
  ['no', { kind: 'cancel' }],
  ['cancel', { kind: 'cancel' }],
  ['no, it was 12k not 15k', { kind: 'correct', changes: { amount: 12000 } }],
  ['it was 12k', { kind: 'correct', changes: { amount: 12000 } }],
  ['make am 12k', { kind: 'correct', changes: { amount: 12000 } }],
  ['12000', { kind: 'correct', changes: { amount: 12000 } }],
  ['it was income', { kind: 'correct', changes: { type: 'income' } }],
  ['cash', { kind: 'correct', changes: { channel: 'Cash' } }],
  ['not paid', { kind: 'correct', changes: { paymentStatus: 'unpaid' } }]
];

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; }
  catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err.message}`); }
}

for (const [message, expected] of drafts) {
  check(message, () => {
    const result = parse(message);
    if (expected.kind) return assert.strictEqual(result.kind, expected.kind, `kind: got ${result.kind}`);
    assert.strictEqual(result.kind, 'draft', `expected a draft, got ${result.kind} ${JSON.stringify(result.missing || '')}`);
    for (const [key, value] of Object.entries(expected)) {
      assert.deepStrictEqual(result.draft[key], value, `${key}: got ${JSON.stringify(result.draft[key])}, expected ${JSON.stringify(value)}`);
    }
  });
}
for (const message of notLogging) {
  check(message, () => assert.strictEqual(parse(message).kind, 'none', `expected no draft, got ${JSON.stringify(parse(message))}`));
}
for (const [message, missing] of incomplete) {
  check(message, () => {
    const result = parse(message);
    assert.strictEqual(result.kind, 'incomplete', `kind: got ${result.kind}`);
    for (const m of missing) assert.ok(result.missing.includes(m), `missing should include ${m}, got ${result.missing}`);
  });
}
for (const [message, expected] of replies) {
  check(`reply: ${message}`, () => {
    const result = reply(message);
    assert.strictEqual(result.kind, expected.kind, `kind: got ${result.kind} ${JSON.stringify(result.changes || '')}`);
    if (expected.changes) assert.deepStrictEqual(result.changes, expected.changes);
  });
}
for (const message of ['undo', 'delete the last one', 'remove that']) {
  check(`undo: ${message}`, () => assert.ok(isUndoRequest(message)));
}
check('undo: not a delete request', () => assert.ok(!isUndoRequest('delete my account')));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);