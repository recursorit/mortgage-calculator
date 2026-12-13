export type DealKind = 'buyer' | 'seller' | 'linked';
export type SaleStatus = 'estimated' | 'confirmed';
export type DealDraft = {
  title: string;
  kind: DealKind;
  salePrice: number;
  payoff: number;
  saleCosts: number;
  concessions: number;
  saleClose: string;
  proceedsDate: string;
  saleStatus: SaleStatus;
  sameDayVerified: boolean;
  confirmedBy: string;
  funds: number;
  reserve: number;
  cashToClose: number;
  purchaseClose: string;
};

export const emptyDraft: DealDraft = {
  title: '',
  kind: 'linked',
  salePrice: 0,
  payoff: 0,
  saleCosts: 0,
  concessions: 0,
  saleClose: '',
  proceedsDate: '',
  saleStatus: 'estimated',
  sameDayVerified: false,
  confirmedBy: '',
  funds: 0,
  reserve: 0,
  cashToClose: 0,
  purchaseClose: '',
};

function checkedDate(value: unknown) {
  if (value === '') return '';
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value))
    throw new Error('Use a valid date.');
  const date = new Date(value + 'T00:00:00Z');
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new Error('Use a valid date.');
  return value;
}
export function parseDealDraft(raw: unknown): DealDraft {
  if (!raw || typeof raw !== 'object') throw new Error('Enter a deal plan.');
  const input = raw as Record<string, unknown>;
  const kind = input.kind;
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 100)
    throw new Error('Enter a deal nickname, up to 100 characters.');
  if (kind !== 'buyer' && kind !== 'seller' && kind !== 'linked')
    throw new Error('Choose a deal type.');
  const draft: DealDraft = { ...emptyDraft, title, kind };
  const amount = (key: keyof DealDraft) => {
    const n = input[key];
    if (
      typeof n !== 'number' ||
      !Number.isSafeInteger(n) ||
      n < 0 ||
      n > 1_000_000_000_00
    )
      throw new Error('Enter valid nonnegative dollar amounts.');
    return n;
  };
  if (kind !== 'buyer') {
    for (const key of [
      'salePrice',
      'payoff',
      'saleCosts',
      'concessions',
    ] as const)
      draft[key] = amount(key);
    draft.saleClose = checkedDate(input.saleClose);
  }
  if (kind !== 'seller') {
    for (const key of ['funds', 'reserve', 'cashToClose'] as const)
      draft[key] = amount(key);
    draft.purchaseClose = checkedDate(input.purchaseClose);
  }
  if (kind === 'linked') {
    draft.proceedsDate = checkedDate(input.proceedsDate);
    if (
      draft.proceedsDate &&
      draft.saleClose &&
      draft.proceedsDate < draft.saleClose
    )
      throw new Error('Proceeds cannot be available before the sale closing.');
    if (input.saleStatus === 'confirmed') {
      draft.confirmedBy =
        typeof input.confirmedBy === 'string' ? input.confirmedBy.trim() : '';
      if (
        !draft.saleClose ||
        !draft.proceedsDate ||
        !draft.confirmedBy ||
        draft.confirmedBy.length > 100
      )
        throw new Error(
          'Confirmed proceeds need a sale date, funds availability date and who confirmed them.',
        );
      draft.saleStatus = 'confirmed';
      draft.sameDayVerified =
        draft.proceedsDate === draft.purchaseClose &&
        input.sameDayVerified === true;
    }
  }
  return draft;
}

// Deliberately allowlist: adding fields to a private draft must not expose them.
export function publicDealInputs(draft: DealDraft) {
  return {
    kind: draft.kind,
    salePrice: draft.salePrice,
    payoff: draft.payoff,
    saleCosts: draft.saleCosts,
    concessions: draft.concessions,
    saleClose: draft.saleClose,
    proceedsDate: draft.proceedsDate,
    saleStatus: draft.saleStatus,
    sameDayVerified: draft.sameDayVerified,
    funds: draft.funds,
    reserve: draft.reserve,
    cashToClose: draft.cashToClose,
    purchaseClose: draft.purchaseClose,
  };
}

export function dealSummary(d: DealDraft) {
  const sellerNet = d.salePrice - d.payoff - d.saleCosts - d.concessions;
  const timing:
    | 'not-linked'
    | 'unconfirmed'
    | 'late'
    | 'same-day-unconfirmed'
    | 'available' =
    d.kind !== 'linked'
      ? 'not-linked'
      : d.saleStatus !== 'confirmed' || !d.proceedsDate || !d.purchaseClose
        ? 'unconfirmed'
        : d.proceedsDate > d.purchaseClose
          ? 'late'
          : d.proceedsDate === d.purchaseClose && !d.sameDayVerified
            ? 'same-day-unconfirmed'
            : 'available';
  const usableProceeds = timing === 'available' ? Math.max(0, sellerNet) : 0;
  // If a sale that costs cash closes by the purchase date, don't count those dollars twice.
  // When the sale date is unknown, conservatively reserve the full estimated shortfall.
  const saleCashNeeded =
    d.kind === 'linked' &&
    (!d.saleClose || !d.purchaseClose || d.saleClose <= d.purchaseClose)
      ? Math.max(0, -sellerNet)
      : 0;
  const afterClosing =
    d.funds + usableProceeds - saleCashNeeded - d.cashToClose;
  return {
    sellerNet,
    timing,
    usableProceeds,
    saleCashNeeded,
    afterClosing,
    closingGap: Math.max(0, -afterClosing),
    reserveGap: Math.max(0, d.reserve - afterClosing),
  };
}

export function validatePublish(draft: DealDraft) {
  if (draft.kind !== 'seller' && (!draft.purchaseClose || !draft.cashToClose))
    throw new Error(
      'Enter a purchase closing date and cash to close before sharing.',
    );
  if (draft.kind !== 'buyer' && !draft.salePrice)
    throw new Error('Enter a sale price before sharing.');
}
