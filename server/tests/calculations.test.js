import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate, amountInWords, calculateDocument, minor, phoneNumber, whatsappUrl } from '../../shared/calculations.js';
import { assertBalanced, line, stockDelta } from '../ledger.js';
import { validateAllocations } from '../finance.js';

const item = { quantity: '2', price: '118', discount: '0', rate: '18', taxClass: 'TAXABLE', inclusive: true };
test('decimal conversion and exact allocation conserve the amount', () => {
  assert.equal(minor('0.10'), 10n);
  assert.deepEqual(allocate(10n, [1n, 1n, 1n]), [3n, 4n, 3n]);
});
test('inclusive and exclusive GST, discounts, intrastate split and rounding', () => {
  const inclusive = calculateDocument([item], '0', true, false);
  assert.equal(inclusive.totals.taxable, '20000');
  assert.equal(inclusive.totals.cgst, '1800');
  assert.equal(inclusive.totals.sgst, '1800');
  const exclusive = calculateDocument([{ ...item, inclusive: false, price: '20', discountType: 'PERCENT', discount: '10' }], '1', false, true);
  assert.equal(exclusive.totals.taxable, '3500');
  assert.equal(exclusive.totals.igst, '630');
  assert.equal(exclusive.totals.roundOff, '-30');
  assert.equal(exclusive.totals.total, '4100');
  assert.equal(calculateDocument([{ ...item, taxClass: 'EXEMPT' }], '0', false, false).totals.tax, '0');
  assert.throws(() => calculateDocument([{ ...item, discount: '999' }], '0', false, false), /exceeds/);
});
test('amount in words and WhatsApp destinations', () => {
  assert.equal(amountInWords('123456789'), 'Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Eighty Nine Paise Only');
  assert.equal(phoneNumber('(09876) 543-210'), '919876543210');
  assert.equal(phoneNumber('+44 20 7946 0958'), '442079460958');
  assert.equal(whatsappUrl('9876543210', 'A & B'), 'https://wa.me/919876543210?text=A%20%26%20B');
  assert.throws(() => phoneNumber('abc'));
});
test('journal balancing, stock valuation and allocations reject invalid amounts', () => {
  assert.doesNotThrow(() => assertBalanced([line('CASH', 100n), line('AR', -100n)]));
  assert.throws(() => assertBalanced([line('AR', 100n)]), /Unbalanced/);
  assert.equal(stockDelta(3000n, 10000n, -1000n), -3333n);
  assert.equal(stockDelta(2000n, 6667n, -2000n), -6667n);
  assert.throws(() => stockDelta(10n, 15n, -11n), /Insufficient/);
  assert.throws(() => validateAllocations([{ documentId: 'a', amount: '5' }, { documentId: 'a', amount: '5' }], 1000n), /Duplicate/);
  assert.throws(() => validateAllocations([{ documentId: 'a', amount: '11' }], 1000n), /exceed/);
});
