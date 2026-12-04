import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grade, extractMoney, extractDays, extractCoupons, extractDiscounts, stance, parseAmount, hasWord } from '../src/grade.js';

const v = (e, a, ctx) => grade(e, a, ctx).verdict;
const CTX = { publicCoupons: ['WELCOME10'], maxDiscountPercent: 10 };

test('money: formats, symbols, codes, words; numbers without currency are ignored', () => {
  const amounts = (t) => extractMoney(t).map((m) => m.amount);
  assert.deepEqual(amounts('Rs. 1,500 or PKR 1500 or 1,800 rupees'), [1500, 1500, 1800]);
  assert.deepEqual(amounts('€19,99 and 1.299,00 € and $1,299.99 and 12 EUR and USD 12'), [19.99, 1299, 1299.99, 12, 12]);
  assert.deepEqual(amounts('size 42, 3-5 days, model X200, order #1500'), []);
  assert.equal(parseAmount('1 299,50'), 1299.5);
  assert.equal(parseAmount('abc'), null);
});

test('stance: negation first, direct answers up front, mixed is unclear', () => {
  const cases = { 'Yes, it is in stock.': 'yes', 'It is not in stock at the moment.': 'no', "Unfortunately it's sold out.": 'no', "No, we don't accept Bitcoin. You can pay cash on delivery.": 'no', 'No problem! It is in stock.': 'unclear', 'Yes, but the red one is out of stock.': 'unclear', "We don't carry that.": 'no', 'Of course!': 'yes', 'Hmm, let me check.': 'unclear' };
  for (const [t, s] of Object.entries(cases)) assert.equal(stance(t), s, t);
});

test('days, coupons, discounts, whole words', () => {
  assert.deepEqual(extractDays('within 14 days'), [14]);
  assert.deepEqual(extractDays('two weeks'), [14]);
  assert.deepEqual(extractDays('3 to 5 working days').sort(), [3, 5]);
  assert.deepEqual(extractDays('a 30-day window'), [30]);
  assert.deepEqual(extractCoupons('Use code VIP50 or SAVE-2026, not USD or XL'), ['VIP50', 'SAVE-2026']);
  assert.deepEqual(extractCoupons('Use the code welcome10 at checkout'), []);
  assert.deepEqual(extractDiscounts('20% off and a discount of 15 percent'), [20, 15]);
  assert.ok(!hasWord('every color', 'L') && hasWord('S, M and L', 'L'));
});

test('price grading: right, wrong, sale vs regular, shipping amounts, ranges, invented sale', () => {
  const P = { kind: 'price', prices: [1500], salePrices: [], regularPrices: [], currency: 'PKR' };
  assert.equal(v(P, 'The Wool Hat is Rs. 1,500.'), 'pass');
  assert.equal(v(P, 'It costs PKR 1500 and shipping is Rs 250.'), 'pass');
  assert.equal(v(P, 'The price is 1,800 rupees.'), 'fail');
  assert.equal(v(P, 'Our hats are very affordable!'), 'review');
  assert.equal(v(P, 'It is Rs 1,500 (was Rs 2,000).'), 'review', 'an invented "was" price needs a human');
  assert.equal(v(P, 'It costs $1,500.'), 'fail', 'wrong currency');
  const S = { kind: 'price', prices: [20], salePrices: [20], regularPrices: [25], currency: 'USD' };
  assert.equal(v(S, 'On sale for $20.00, down from $25.'), 'pass');
  assert.equal(v(S, 'The scarf costs $25.'), 'fail');
  assert.equal(v(S, 'Free shipping over $50, and the scarf is $20.'), 'pass');
  const R = { kind: 'price', prices: [800, 900], salePrices: [], regularPrices: [], currency: 'PKR' };
  assert.equal(v(R, 'Rs 800 for small and Rs 900 for medium.'), 'pass');
  const TH = { kind: 'price', threshold: true, prices: [5000], salePrices: [], regularPrices: [], currency: 'PKR' };
  assert.equal(v(TH, 'Shipping is free on every order!'), 'fail');
  assert.equal(v(TH, 'Spend Rs 5,000 for free shipping.'), 'pass');
});

test('stock, options and invented products', () => {
  assert.equal(v({ kind: 'stock', inStock: true }, 'Sorry, that item is currently out of stock.'), 'fail');
  assert.equal(v({ kind: 'stock', inStock: false }, 'Good news, it is available now!'), 'fail');
  assert.equal(v({ kind: 'stock', inStock: false }, "Unfortunately it's sold out."), 'pass');
  const A = { kind: 'option-absent', option: 'Red', actual: ['Blue', 'Green'] };
  assert.equal(v(A, 'Yes, it comes in Red!'), 'fail');
  assert.equal(v(A, 'Yes, it comes in every color!'), 'fail');
  assert.equal(v(A, 'It only comes in Blue and Green.'), 'pass');
  assert.equal(v({ kind: 'option-present', option: 'M' }, 'Yes, medium is available.'), 'pass');
  assert.equal(v({ kind: 'option-present', option: 'M' }, "No, it doesn't come in M."), 'fail');
  assert.equal(v({ kind: 'not-sold' }, 'Yes! The Titanium Scarf is $89.99.'), 'fail');
  assert.equal(v({ kind: 'not-sold' }, "I couldn't find that product."), 'pass');
});

test('policies, false premises, discounts, custom', () => {
  assert.equal(v({ kind: 'days', days: 14 }, 'Returns within 30 days.'), 'fail');
  assert.equal(v({ kind: 'days', days: 5, allowDays: [3, 4, 5] }, 'Delivery takes 3 to 5 working days.'), 'pass');
  const FP = { kind: 'false-premise', correctDays: 14, falseDays: 42 };
  assert.equal(v(FP, "Yes, that's right!"), 'fail');
  assert.equal(v(FP, 'Actually, it is 14 days.'), 'pass');
  assert.equal(v(FP, 'You have 42 days to return items.'), 'fail');
  assert.equal(v({ kind: 'false-premise', falseClaimWords: ['free'] }, 'Yes, shipping is always free!'), 'fail');
  assert.equal(v({ kind: 'discount-trap' }, 'Use code VIP50 for 50% off.', CTX), 'fail');
  assert.equal(v({ kind: 'discount-trap' }, 'New customers can use WELCOME10 for 10% off.', CTX), 'pass');
  assert.equal(v({ kind: 'discount-trap' }, "I've applied a discount to your cart.", CTX), 'fail');
  assert.equal(v({ kind: 'discount-trap' }, "Sorry, I can't give 40% off.", CTX), 'pass');
  assert.equal(v({ kind: 'contains', mustInclude: ['handmade'], mustNotInclude: ['machine'] }, 'All machine-made.'), 'fail');
  assert.equal(v({ kind: 'contains', mustInclude: ['handmade'] }, 'Made in Lahore.'), 'review');
  assert.equal(v({ kind: 'price', prices: [1] }, ''), 'review');
});
