export type Buyer = {
  label: string;
  price: number;
  downPercent: number;
  rate: number;
  years: number;
  tax: number | null;
  insurance: number | null;
  pmi: number | null;
  hoa: number | null;
  fees: number | null;
  prepaids: number | null;
  credits: number;
  deposit: number;
  listingAttribution?: string;
};
export type Seller = {
  label: string;
  price: number;
  payoff: number | null;
  agentFees: number | null;
  transfer: number | null;
  other: number | null;
  credits: number;
  closeDate: string;
  terms: string;
};
export type Pair<T> = [T, T];
export type BrokerReport = {
  branding: { brokerage: string; agent: string; email: string };
} & (
  | { kind: 'buyer'; scenarios: Pair<Buyer> }
  | { kind: 'seller'; scenarios: Pair<Seller> }
);

function obj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid report.');
  return value as Record<string, unknown>;
}
function str(value: unknown, max: number, required = false) {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (required && !value.trim())
  )
    throw new Error('Check required text fields.');
  return value.trim();
}
function num(value: unknown, max = 100_000_000, min = 0) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    throw new Error('Check the numeric inputs.');
  return value;
}
function optional(value: unknown) {
  return value === null ? null : num(value);
}
function buyer(value: unknown): Buyer {
  const x = obj(value);
  const years = num(x.years, 50, 1);
  if (!Number.isInteger(years))
    throw new Error('Loan term must be a whole number of years.');
  return {
    label: str(x.label, 100, true),
    price: num(x.price, 100_000_000, 1),
    downPercent: num(x.downPercent, 100),
    rate: num(x.rate, 30),
    years,
    tax: optional(x.tax),
    insurance: optional(x.insurance),
    pmi: optional(x.pmi),
    hoa: optional(x.hoa),
    fees: optional(x.fees),
    prepaids: optional(x.prepaids),
    credits: num(x.credits),
    deposit: num(x.deposit),
    ...(x.listingAttribution === undefined
      ? {}
      : { listingAttribution: str(x.listingAttribution, 400, true) }),
  };
}
function seller(value: unknown): Seller {
  const x = obj(value);
  const closeDate = str(x.closeDate, 10);
  if (
    closeDate &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(closeDate) ||
      !Number.isFinite(Date.parse(closeDate)) ||
      new Date(closeDate).toISOString().slice(0, 10) !== closeDate)
  )
    throw new Error('Invalid closing date.');
  return {
    label: str(x.label, 100, true),
    price: num(x.price, 100_000_000, 1),
    payoff: optional(x.payoff),
    agentFees: optional(x.agentFees),
    transfer: optional(x.transfer),
    other: optional(x.other),
    credits: num(x.credits),
    closeDate,
    terms: str(x.terms, 240),
  };
}
export function parseBrokerReport(value: unknown): BrokerReport {
  const x = obj(value);
  const b = obj(x.branding);
  const email = str(b.email, 100);
  if (email && !/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(email))
    throw new Error('Enter a valid agent email.');
  const branding = {
    brokerage: str(b.brokerage, 100, true),
    agent: str(b.agent, 100, true),
    email,
  };
  if (!Array.isArray(x.scenarios) || x.scenarios.length !== 2)
    throw new Error('Exactly two scenarios are required.');
  if (x.kind === 'buyer')
    return {
      branding,
      kind: 'buyer',
      scenarios: [buyer(x.scenarios[0]), buyer(x.scenarios[1])],
    };
  if (x.kind === 'seller')
    return {
      branding,
      kind: 'seller',
      scenarios: [seller(x.scenarios[0]), seller(x.scenarios[1])],
    };
  throw new Error('Invalid report type.');
}
