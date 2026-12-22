// Food sold by amount at the till ("waakye of 10"): minimum enforced, one cart line per amount,
// and fixed-price items built exactly as before.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url);
const { amountProblem, quickAmountsFor, buildAmountCartItem, buildCartItem } = await jiti.import('../src/pages/pos/pricing.ts');

const waakye = {
  itemId: 'WAAKYE', productName: 'Waakye', image: '', itemKind: 'amount', trackStock: false,
  minAmount: 5, quickAmounts: [], sellingPrice: 5, singleSellingPrice: 5, singleCostPrice: 0, costPrice: 0,
  wholesaleSellingPrice: 0, wholesaleCostPrice: 0, halfSellingPrice: 0, quarterSellingPrice: 0, quantityPerBox: 0, currentStock: 0,
};

test('amounts below the lowest amount are refused', () => {
  assert.match(amountProblem(waakye, 3, '₵'), /lowest amount for Waakye is ₵5\.00/);
  assert.equal(amountProblem(waakye, 5, '₵'), null);
  assert.equal(amountProblem(waakye, 12.5, '₵'), null);
  assert.ok(amountProblem(waakye, 0, '₵'));
  assert.ok(amountProblem(waakye, Number.NaN, '₵'));
  assert.ok(amountProblem(waakye, 20000, '₵'));
});

test('quick amounts: owner list (sorted, at or above minimum) or multiples of the minimum', () => {
  assert.deepEqual(quickAmountsFor(waakye), [5, 10, 15, 20]);
  assert.deepEqual(quickAmountsFor({ ...waakye, quickAmounts: [20, 2, 10, 10] }), [10, 20]);
});

test('by-amount cart line: price is the amount, code kept, one line per amount', () => {
  const ten = buildAmountCartItem(waakye, 10);
  assert.equal(ten.price, 10);
  assert.equal(ten.productCode, 'WAAKYE');
  assert.equal(ten.byAmount, true);
  assert.equal(ten.madeToOrder, true);
  assert.equal(ten.costPrice, 0);
  assert.notEqual(ten.id, buildAmountCartItem(waakye, 5).id);
  assert.equal(ten.id, buildAmountCartItem(waakye, 10).id);
});

test('fixed-price items are unchanged', () => {
  const egg = { ...waakye, itemId: 'EGG', productName: 'Egg', itemKind: 'goods', trackStock: true, minAmount: 0, sellingPrice: 3, singleSellingPrice: 3, singleCostPrice: 1, costPrice: 1, currentStock: 10 };
  const line = buildCartItem(egg, 'Single');
  assert.equal(line.id, 'EGG');
  assert.equal(line.price, 3);
  assert.equal(line.byAmount, undefined);
  assert.equal(line.productCode, undefined);
  assert.equal(line.stock, 10);
});
