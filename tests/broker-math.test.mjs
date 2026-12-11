import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buyerEstimate,
  sellerEstimate,
  moveUp,
} from '../src/lib/brokerMath.ts';
import { parseBrokerReport } from '../src/lib/brokerSchema.ts';
const buyer = {
  label: 'A',
  price: 500000,
  downPercent: 20,
  rate: 6,
  years: 30,
  tax: 6000,
  insurance: 1200,
  pmi: 0,
  hoa: 100,
  fees: 7000,
  prepaids: 3000,
  credits: 2000,
  deposit: 10000,
};
const seller = {
  label: 'A',
  price: 750000,
  payoff: 350000,
  agentFees: 30000,
  transfer: 2500,
  other: 2500,
  credits: 15000,
  closeDate: '2027-01-15',
  terms: 'Inspection',
};
test('estimated monthly cost uses recurring expenses; cash to close accounts for credits and deposit', () => {
  const r = buyerEstimate(buyer);
  assert.equal(r.monthly.toFixed(2), '3098.20');
  assert.equal(r.cash, 98000);
  assert.equal(r.principal, 400000);
  assert.deepEqual(r.monthlyMissing, []);
});
test('zero rate, all-cash and unknown costs are distinct', () => {
  assert.equal(buyerEstimate({ ...buyer, rate: 0 }).pi, 400000 / 360);
  assert.equal(buyerEstimate({ ...buyer, downPercent: 100 }).pi, 0);
  const r = buyerEstimate({ ...buyer, tax: null, fees: null, pmi: 0 });
  assert.deepEqual(r.monthlyMissing, ['Property tax']);
  assert.deepEqual(r.cashMissing, ['Closing fees']);
});
test('seller disclosure handles concessions, missing costs and negative net', () => {
  assert.equal(sellerEstimate(seller).net, 350000);
  assert.equal(
    sellerEstimate({ ...seller, price: 740000, credits: 0 }).net,
    355000,
  );
  assert.deepEqual(sellerEstimate({ ...seller, payoff: null }).missing, [
    'Loan payoff',
  ]);
  assert.ok(sellerEstimate({ ...seller, payoff: 1_000_000 }).net < 0);
});
test('move-up reserves sale proceeds and handles insufficient funds', () => {
  const r = moveUp(350000, 25000, { ...buyer, deposit: 0 });
  assert.equal(r.available, 325000);
  assert.equal(r.down, 317000);
  assert.ok(Math.abs(r.estimate.cash - 325000) < 0.001);
  assert.equal(moveUp(10000, 12000, buyer).down, 0);
});
test('report parser discards unrecognized fields and rejects malformed inputs', () => {
  const report = {
    kind: 'buyer',
    branding: {
      brokerage: 'Example',
      agent: 'Agent',
      email: 'a@example.com',
      client: 'private',
    },
    scenarios: [{ ...buyer, clientEmail: 'private' }, buyer],
  };
  const parsed = parseBrokerReport(report);
  assert.equal('client' in parsed.branding, false);
  assert.equal('clientEmail' in parsed.scenarios[0], false);
  assert.throws(() =>
    parseBrokerReport({
      ...report,
      scenarios: [{ ...buyer, downPercent: 110 }, buyer],
    }),
  );
  assert.throws(() =>
    parseBrokerReport({
      ...report,
      scenarios: [{ ...buyer, years: 2.5 }, buyer],
    }),
  );
  assert.throws(() =>
    parseBrokerReport({
      ...report,
      kind: 'seller',
      scenarios: [{ ...seller, closeDate: '2027-02-30' }, seller],
    }),
  );
});
