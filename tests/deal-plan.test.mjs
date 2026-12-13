import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dealSummary,
  emptyDraft,
  parseDealDraft,
  validatePublish,
} from '../src/lib/dealPlan.ts';

const at = (overrides = {}) =>
  parseDealDraft({
    ...emptyDraft,
    title: 'Maple Street',
    salePrice: 50_000_000,
    payoff: 30_000_000,
    saleCosts: 3_000_000,
    concessions: 1_000_000,
    saleClose: '2027-01-10',
    proceedsDate: '2027-01-12',
    saleStatus: 'confirmed',
    confirmedBy: 'Settlement agent',
    funds: 7_000_000,
    reserve: 3_000_000,
    cashToClose: 11_000_000,
    purchaseClose: '2027-01-11',
    ...overrides,
  });

test('late proceeds do not fund the purchase or preserve reserves', () => {
  const summary = dealSummary(at());
  assert.equal(summary.sellerNet, 16_000_000);
  assert.equal(summary.timing, 'late');
  assert.equal(summary.usableProceeds, 0);
  assert.equal(summary.closingGap, 4_000_000);
  assert.equal(summary.reserveGap, 7_000_000);
});

test('same-day proceeds require affirmative ordering, estimates never count', () => {
  assert.equal(
    dealSummary(at({ proceedsDate: '2027-01-11' })).timing,
    'same-day-unconfirmed',
  );
  assert.equal(
    dealSummary(at({ proceedsDate: '2027-01-11', sameDayVerified: true }))
      .usableProceeds,
    16_000_000,
  );
  assert.equal(
    dealSummary(at({ proceedsDate: '2027-01-10', saleStatus: 'estimated' }))
      .usableProceeds,
    0,
  );
});

test('changed offer with timely confirmed proceeds shows post-closing liquidity', () => {
  const summary = dealSummary(
    at({ concessions: 2_500_000, proceedsDate: '2027-01-10' }),
  );
  assert.equal(summary.usableProceeds, 14_500_000);
  assert.equal(summary.afterClosing, 10_500_000);
  assert.equal(summary.reserveGap, 0);
});

test('underwater sale reserves cash instead of crediting proceeds', () => {
  const summary = dealSummary(at({ salePrice: 31_000_000 }));
  assert.equal(summary.sellerNet, -3_000_000);
  assert.equal(summary.saleCashNeeded, 3_000_000);
  assert.equal(summary.closingGap, 7_000_000);
});

test('validates dates, amounts, explicit confirmation and publishing minimums', () => {
  assert.throws(() => at({ proceedsDate: '2027-01-09' }), /before the sale/);
  assert.throws(() => at({ saleClose: '2027-02-30' }), /valid date/);
  assert.throws(() => at({ salePrice: 23.25 }), /valid nonnegative/);
  assert.throws(() => at({ confirmedBy: '' }), /who confirmed/);
  assert.throws(
    () => validatePublish(at({ purchaseClose: '' })),
    /purchase closing date/,
  );
});

test('single-sided deals drop irrelevant inputs and total independently', () => {
  const seller = at({ kind: 'seller' });
  assert.equal(seller.funds, 0);
  assert.equal(seller.confirmedBy, '');
  assert.equal(dealSummary(seller).sellerNet, 16_000_000);
  const buyer = at({ kind: 'buyer' });
  assert.equal(buyer.salePrice, 0);
  assert.equal(dealSummary(buyer).closingGap, 4_000_000);
  validatePublish(buyer);
  validatePublish(seller);
});
