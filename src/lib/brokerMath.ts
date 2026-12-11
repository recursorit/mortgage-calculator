import { monthlyPaymentPI } from './mortgage.ts';
import type { Buyer, Seller } from './brokerSchema.ts';

const sum = (values: (number | null)[]) =>
  values.reduce<number>((total, value) => total + (value ?? 0), 0);
const missing = (values: Record<string, number | null>) =>
  Object.entries(values)
    .filter(([, value]) => value === null)
    .map(([key]) => key);

export function buyerEstimate(x: Buyer) {
  const down = (x.price * x.downPercent) / 100;
  const principal = x.price - down;
  const pi =
    x.downPercent === 100
      ? 0
      : monthlyPaymentPI(principal, x.rate, x.years * 12);
  const recurring = {
    'Property tax': x.tax,
    Insurance: x.insurance,
    'Mortgage insurance': x.pmi,
    HOA: x.hoa,
  };
  const closing = {
    'Closing fees': x.fees,
    'Prepaids and initial escrow': x.prepaids,
  };
  return {
    down,
    principal,
    pi,
    monthly:
      pi + ((x.tax ?? 0) + (x.insurance ?? 0)) / 12 + sum([x.pmi, x.hoa]),
    cash: down + sum(Object.values(closing)) - x.credits - x.deposit,
    monthlyMissing: missing(recurring),
    cashMissing: missing(closing),
  };
}

export function sellerEstimate(x: Seller) {
  const costs = {
    'Loan payoff': x.payoff,
    'Agent fees': x.agentFees,
    'Transfer fees': x.transfer,
    'Other costs': x.other,
  };
  const deductions = sum(Object.values(costs)) + x.credits;
  return { net: x.price - deductions, deductions, missing: missing(costs) };
}

export function moveUp(proceeds: number, reserve: number, buyer: Buyer) {
  const available = Math.max(0, proceeds - reserve);
  // Do not double-count a deposit already paid. Keep the entered closing assumptions.
  const closeWithoutDown = buyerEstimate({ ...buyer, downPercent: 0 }).cash;
  const down = Math.min(
    buyer.price,
    Math.max(0, available - Math.max(0, closeWithoutDown)),
  );
  return {
    available,
    down,
    estimate: buyerEstimate({
      ...buyer,
      downPercent: (down / buyer.price) * 100,
    }),
  };
}
