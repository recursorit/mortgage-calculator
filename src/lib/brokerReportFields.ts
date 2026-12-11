import { buyerEstimate, sellerEstimate } from './brokerMath.ts';
import type { BrokerReport, Buyer, Seller } from './brokerSchema.ts';

export const usd = (n: number) => {
  const rounded = Math.round(n * 100) / 100;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
  }).format(rounded);
};
const cost = (n: number | null) => (n === null ? 'Not entered' : usd(n));
export const dateText = (timestamp: number) =>
  new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(timestamp);
export const estimateNotice =
  'Planning estimates only. Not a lender quote, approval, or settlement statement. Confirm actual costs with your lender, agent, or closing professional.';

export function buyerCard(x: Buyer) {
  const e = buyerEstimate(x);
  return {
    label: x.label,
    highlights: [
      {
        label: 'Estimated monthly cost',
        value: usd(e.monthly),
        missing: e.monthlyMissing,
      },
      {
        label: 'Estimated cash to close',
        value: usd(e.cash),
        missing: e.cashMissing,
      },
    ],
    details: [
      ['Purchase price', usd(x.price)],
      ['Down payment', usd(e.down)],
      ['Loan amount', usd(e.principal)],
      ['Loan interest rate / term', `${x.rate}% / ${x.years} years`],
      ['Principal & interest / mo.', usd(e.pi)],
      ['Property tax / yr.', cost(x.tax)],
      ['Home insurance / yr.', cost(x.insurance)],
      ['Mortgage insurance / mo.', cost(x.pmi)],
      ['HOA / mo.', cost(x.hoa)],
      ['Closing fees', cost(x.fees)],
      ['Prepaids / initial escrow', cost(x.prepaids)],
      ['Credits', usd(x.credits)],
      ['Deposit already paid', usd(x.deposit)],
      ...(x.listingAttribution
        ? [['Listing source', x.listingAttribution]]
        : []),
    ],
  };
}
export function sellerCard(x: Seller) {
  const e = sellerEstimate(x);
  return {
    label: x.label,
    highlights: [
      {
        label: 'Estimated net proceeds',
        value: usd(e.net),
        missing: e.missing,
      },
    ],
    details: [
      ['Offer price', usd(x.price)],
      ['Total known deductions', usd(e.deductions)],
      ['Loan payoff', cost(x.payoff)],
      ['Agent fees', cost(x.agentFees)],
      ['Transfer fees', cost(x.transfer)],
      ['Other closing costs', cost(x.other)],
      ['Seller concessions', usd(x.credits)],
      ['Closing date', x.closeDate || 'Not entered'],
      ['Contingencies / terms', x.terms || 'Not entered'],
    ],
  };
}
export function reportCards(report: BrokerReport) {
  return report.kind === 'buyer'
    ? report.scenarios.map(buyerCard)
    : report.scenarios.map(sellerCard);
}
