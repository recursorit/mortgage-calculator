import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  dealSummary,
  emptyDraft,
  type DealDraft,
  type publicDealInputs,
} from '../lib/dealPlan';
import './DealWorkspace.css';

type Revision = {
  number: number;
  draftVersion: number;
  linkGeneration: number;
  state: string;
  expires: number;
};
type Deal = {
  id: string;
  version: number;
  draft: DealDraft;
  revisions: Revision[];
};
type DealListEntry = { id: string; title: string; kind: DealDraft['kind'] };
type ClientInputs = ReturnType<typeof publicDealInputs>;
type ClientPlan = {
  inputs: ClientInputs;
  totals: ReturnType<typeof dealSummary>;
  number: number;
  created: number;
  expires: number;
};
const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
});
const usd = (cents: number) => money.format(cents / 100).replace(/\.00$/, '');
const types = {
  linked: 'Sell then buy',
  buyer: 'Buying only',
  seller: 'Selling only',
};
const dateLabel = (date: string) =>
  date
    ? new Intl.DateTimeFormat('en-US', {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(new Date(date + 'T00:00:00Z'))
    : 'Not set';
const expiry = (timestamp: number) =>
  new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp);

async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const result = await fetch('/api/' + path, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    ...(body
      ? {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const payload = await result.json();
  if (!result.ok) throw new Error(payload.error || 'The request failed.');
  return payload;
}
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';
const timingCopy = {
  'not-linked': '',
  unconfirmed:
    'Sale proceeds are not confirmed, so they are not counted toward purchase closing.',
  late: 'Sale funds arrive after the purchase closes. They do not count toward cash to close.',
  'same-day-unconfirmed':
    'Both dates are the same. Confirm the sale funds will clear before purchase funding.',
  available:
    'Confirmed sale proceeds are counted toward the purchase closing estimate.',
};

function PlanNumbers({
  inputs,
  totals,
}: {
  inputs: ClientInputs;
  totals: ReturnType<typeof dealSummary>;
}) {
  return (
    <div className="deal-results">
      <div className="deal-metrics">
        {inputs.kind !== 'buyer' && (
          <div>
            <span>Estimated seller proceeds</span>
            <strong>{usd(totals.sellerNet)}</strong>
          </div>
        )}
        {inputs.kind === 'linked' && (
          <div>
            <span>Sale proceeds usable at purchase closing</span>
            <strong>{usd(totals.usableProceeds)}</strong>
          </div>
        )}
        {inputs.kind !== 'seller' && (
          <div>
            <span>
              {totals.closingGap
                ? 'Cash-to-close shortfall'
                : 'Cash remaining after closing'}
            </span>
            <strong>{usd(totals.closingGap || totals.afterClosing)}</strong>
          </div>
        )}
      </div>
      {inputs.kind === 'linked' && (
        <p className="deal-notice" data-issue={totals.timing !== 'available'}>
          {timingCopy[totals.timing]}
        </p>
      )}
      <dl className="deal-ledger">
        {inputs.kind !== 'buyer' && (
          <>
            <div>
              <dt>Sale closing</dt>
              <dd>{dateLabel(inputs.saleClose)}</dd>
            </div>
            <div>
              <dt>Sale price</dt>
              <dd>{usd(inputs.salePrice)}</dd>
            </div>
            <div>
              <dt>Loan payoff</dt>
              <dd>{usd(inputs.payoff)}</dd>
            </div>
            <div>
              <dt>Selling costs and concessions</dt>
              <dd>{usd(inputs.saleCosts + inputs.concessions)}</dd>
            </div>
          </>
        )}
        {inputs.kind === 'linked' && (
          <div>
            <dt>Sale funds available</dt>
            <dd>{dateLabel(inputs.proceedsDate)}</dd>
          </div>
        )}
        {inputs.kind !== 'seller' && (
          <>
            <div>
              <dt>Purchase closing</dt>
              <dd>{dateLabel(inputs.purchaseClose)}</dd>
            </div>
            <div>
              <dt>Purchase cash to close</dt>
              <dd>{usd(inputs.cashToClose)}</dd>
            </div>
            <div>
              <dt>Cash already available</dt>
              <dd>{usd(inputs.funds)}</dd>
            </div>
            {totals.saleCashNeeded > 0 && (
              <div>
                <dt>Cash needed for sale</dt>
                <dd>{usd(totals.saleCashNeeded)}</dd>
              </div>
            )}
            <div>
              <dt>Target cash reserve</dt>
              <dd>{usd(inputs.reserve)}</dd>
            </div>
            <div>
              <dt>
                {totals.reserveGap
                  ? 'Shortfall including reserve'
                  : 'Cash above reserve'}
              </dt>
              <dd>
                {usd(totals.reserveGap || totals.afterClosing - inputs.reserve)}
              </dd>
            </div>
          </>
        )}
      </dl>
    </div>
  );
}

function MoneyField({
  label,
  cents,
  onChange,
}: {
  label: string;
  cents: number;
  onChange: (cents: number) => void;
}) {
  const inputId = useId();
  return (
    <div className="deal-money-field">
      <label htmlFor={inputId}>{label}</label>
      <div className="deal-money">
        <span aria-hidden="true">$</span>
        <input
          id={inputId}
          inputMode="decimal"
          type="number"
          min="0"
          max="1000000000"
          step="0.01"
          value={cents === 0 ? '' : cents / 100}
          placeholder="0"
          onChange={(e) => onChange(Math.round(Number(e.target.value) * 100))}
        />
      </div>
    </div>
  );
}

export function DealWorkspace({ onOpenNav }: { onOpenNav: () => void }) {
  const [session, setSession] = useState<{
    owner: string | null;
    configured: boolean;
  }>();
  const [list, setList] = useState<DealListEntry[]>([]);
  const [record, setRecord] = useState<Deal>();
  const [draft, setDraft] = useState<DealDraft>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [allowShare, setAllowShare] = useState(false);
  const [reconfirmed, setReconfirmed] = useState(false);
  const [link, setLink] = useState('');
  const owner = session?.owner;
  const dirty =
    draft &&
    (!record || JSON.stringify(draft) !== JSON.stringify(record.draft));
  const wasPublished = record?.revisions.some(
    (r) => r.draftVersion === record.version,
  );
  const active = record?.revisions.find((r) => r.state === 'active');

  useEffect(() => {
    let active = true;
    request<{ owner: string | null; configured: boolean }>('deals/session')
      .then((value) => {
        if (active) setSession(value);
      })
      .catch((error) => {
        if (active) setError(message(error));
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!owner) return;
    let active = true;
    request<{ deals: DealListEntry[] }>('deals')
      .then((value) => {
        if (active) setList(value.deals);
      })
      .catch((error) => {
        if (active) setError(message(error));
      });
    return () => {
      active = false;
    };
  }, [owner]);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  function select(next?: Deal) {
    setRecord(next);
    setDraft(next?.draft ?? { ...emptyDraft });
    setAllowShare(false);
    setReconfirmed(false);
    setLink('');
  }
  async function share(record: Deal, replacing?: Revision) {
    await act(async () => {
      const result = await request<{ token: string; deal: Deal }>(
        'deals/' + record.id + (replacing ? '/reissue' : '/publish'),
        'POST',
        replacing
          ? {
              number: replacing.number,
              linkGeneration: replacing.linkGeneration,
              acknowledged: true,
            }
          : { version: record.version, acknowledged: true },
      );
      setRecord(result.deal);
      setLink(
        location.origin + location.pathname + '#/deal-plan/' + result.token,
      );
      setAllowShare(false);
      setNotice(
        replacing
          ? 'Replacement link created. The old link no longer works.'
          : 'Client version published. Share the link with your client; publishing does not send it.',
      );
    });
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await act(async () => {
      const next = await request<{ owner: string }>('deals/login', 'POST', {
        user: form.get('user'),
        password: form.get('password'),
      });
      setSession({ owner: next.owner, configured: true });
    });
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    await act(async () => {
      const saved = record
        ? await request<Deal>('deals/' + record.id, 'PUT', {
            draft,
            version: record.version,
            reconfirmed,
          })
        : await request<Deal>('deals', 'POST', draft);
      setRecord(saved);
      setDraft(saved.draft);
      setReconfirmed(false);
      setAllowShare(false);
      setLink('');
      setList((prev) => [
        { id: saved.id, title: saved.draft.title, kind: saved.draft.kind },
        ...prev.filter((row) => row.id !== saved.id),
      ]);
      setNotice(
        'Draft saved. Clients won’t see these changes until you publish.',
      );
    });
  }
  function update<K extends keyof DealDraft>(key: K, value: DealDraft[K]) {
    setDraft((previous) => {
      if (!previous) return previous;
      const fresh = { ...previous, [key]: value };
      if (
        [
          'salePrice',
          'payoff',
          'saleCosts',
          'concessions',
          'saleClose',
          'proceedsDate',
          'purchaseClose',
        ].includes(key) &&
        value !== previous[key]
      ) {
        fresh.saleStatus = 'estimated';
        fresh.sameDayVerified = false;
        fresh.confirmedBy = '';
      }
      return fresh;
    });
    setAllowShare(false);
  }

  return (
    <main className="deal-work">
      <header className="deal-head">
        <div>
          <p className="deal-kicker">Broker workspace</p>
          <h1>Deal plans</h1>
          <p>
            Prepare a purchase, estimate a sale, or check whether one can fund
            the other.
          </p>
        </div>
        <div className="deal-actions">
          <button type="button" className="lg:hidden" onClick={onOpenNav}>
            Navigation
          </button>
          {owner && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await request('deals/logout', 'POST');
                  setSession({ owner: null, configured: true });
                  setRecord(undefined);
                  setDraft(undefined);
                  setList([]);
                  setLink('');
                })
              }
            >
              Sign out
            </button>
          )}
        </div>
      </header>
      {error && (
        <p role="alert" className="deal-notice" data-issue="true">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="deal-notice">
          {notice}
        </p>
      )}
      {!session && !error && <p>Loading workspace…</p>}
      {session && !owner && (
        <section className="deal-panel deal-login">
          <h2>Sign in</h2>
          {session.configured ? (
            <form onSubmit={signIn}>
              <label>
                Username
                <input name="user" autoComplete="username" required />
              </label>
              <label>
                Password
                <input
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                />
              </label>
              <button className="deal-primary" disabled={busy}>
                Sign in
              </button>
            </form>
          ) : (
            <p>
              Ask your self-hosted installation administrator to provision a
              named account.
            </p>
          )}
        </section>
      )}
      {owner && (
        <div className="deal-grid">
          <aside className="deal-panel deal-list" aria-label="Your deals">
            <p className="deal-kicker">Signed in as {owner}</p>
            <h2>Your deals</h2>
            <button
              type="button"
              className="deal-primary"
              disabled={busy}
              onClick={() => {
                if (!dirty || window.confirm('Discard unsaved changes?'))
                  select();
              }}
            >
              New deal
            </button>
            {list.length === 0 && <p>Saved deals appear here.</p>}
            {list.map((row) => (
              <button
                type="button"
                aria-pressed={record?.id === row.id}
                key={row.id}
                disabled={busy}
                onClick={() => {
                  if (!dirty || window.confirm('Discard unsaved changes?'))
                    void act(async () =>
                      select(await request<Deal>('deals/' + row.id)),
                    );
                }}
              >
                {row.title}
                <small>{types[row.kind]}</small>
              </button>
            ))}
            <details>
              <summary>Previous report tools</summary>
              <p>
                Standalone calculations and legacy connectors are separate from
                deal plans.
              </p>
              <Link to="/broker/reports">Open legacy reports</Link>
            </details>
          </aside>
          {!draft ? (
            <section className="deal-panel">
              <h2>Choose a deal or start a new one</h2>
              <p>Drafts stay private until you publish a client link.</p>
            </section>
          ) : (
            <div className="deal-stack">
              <section className="deal-panel">
                <h2>{record ? 'Deal draft' : 'New deal'}</h2>
                <form onSubmit={save}>
                  <div className="deal-fields">
                    <label>
                      Private deal nickname
                      <input
                        required
                        maxLength={100}
                        placeholder="e.g. Maple Street move"
                        value={draft.title}
                        onChange={(e) => update('title', e.target.value)}
                      />
                    </label>
                    <label>
                      Deal type
                      <select
                        value={draft.kind}
                        onChange={(e) =>
                          update('kind', e.target.value as DealDraft['kind'])
                        }
                      >
                        {Object.entries(types).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {draft.kind !== 'buyer' && (
                    <fieldset>
                      <legend>Sale inputs</legend>
                      <div className="deal-fields">
                        <MoneyField
                          label="Sale price"
                          cents={draft.salePrice}
                          onChange={(v) => update('salePrice', v)}
                        />
                        <MoneyField
                          label="Loan payoff"
                          cents={draft.payoff}
                          onChange={(v) => update('payoff', v)}
                        />
                        <MoneyField
                          label="Selling costs"
                          cents={draft.saleCosts}
                          onChange={(v) => update('saleCosts', v)}
                        />
                        <MoneyField
                          label="Seller concessions"
                          cents={draft.concessions}
                          onChange={(v) => update('concessions', v)}
                        />
                        <label>
                          Sale closing date
                          <input
                            type="date"
                            value={draft.saleClose}
                            onChange={(e) =>
                              update('saleClose', e.target.value)
                            }
                          />
                        </label>
                        {draft.kind === 'linked' && (
                          <label>
                            Sale funds availability date
                            <input
                              type="date"
                              value={draft.proceedsDate}
                              onChange={(e) =>
                                update('proceedsDate', e.target.value)
                              }
                            />
                          </label>
                        )}
                      </div>
                    </fieldset>
                  )}
                  {draft.kind !== 'seller' && (
                    <fieldset>
                      <legend>Purchase inputs</legend>
                      <div className="deal-fields">
                        <MoneyField
                          label="Cash currently available"
                          cents={draft.funds}
                          onChange={(v) => update('funds', v)}
                        />
                        <MoneyField
                          label="Target cash reserve"
                          cents={draft.reserve}
                          onChange={(v) => update('reserve', v)}
                        />
                        <MoneyField
                          label="Purchase cash to close"
                          cents={draft.cashToClose}
                          onChange={(v) => update('cashToClose', v)}
                        />
                        <label>
                          Purchase closing date
                          <input
                            type="date"
                            value={draft.purchaseClose}
                            onChange={(e) =>
                              update('purchaseClose', e.target.value)
                            }
                          />
                        </label>
                      </div>
                    </fieldset>
                  )}
                  {draft.kind === 'linked' && (
                    <fieldset>
                      <legend>Funds verification</legend>
                      <p>
                        Changing a date or a sale amount resets the proceeds
                        confirmation.
                      </p>
                      <label className="deal-check">
                        <input
                          type="checkbox"
                          checked={draft.saleStatus === 'confirmed'}
                          onChange={(e) => {
                            update(
                              'saleStatus',
                              e.target.checked ? 'confirmed' : 'estimated',
                            );
                            setReconfirmed(e.target.checked);
                          }}
                        />{' '}
                        I confirmed the sale amount and when funds will be
                        available.
                      </label>
                      {draft.saleStatus === 'confirmed' && (
                        <>
                          <label>
                            Who confirmed? (private)
                            <input
                              required
                              maxLength={100}
                              value={draft.confirmedBy}
                              onChange={(e) =>
                                update('confirmedBy', e.target.value)
                              }
                            />
                          </label>
                          {draft.proceedsDate &&
                            draft.proceedsDate === draft.purchaseClose && (
                              <label className="deal-check">
                                <input
                                  type="checkbox"
                                  checked={draft.sameDayVerified}
                                  onChange={(e) =>
                                    update('sameDayVerified', e.target.checked)
                                  }
                                />{' '}
                                I verified that funds will be available before
                                purchase funding that day.
                              </label>
                            )}
                        </>
                      )}
                    </fieldset>
                  )}
                  <button className="deal-primary" disabled={busy || !dirty}>
                    Save draft
                  </button>
                </form>
              </section>
              <section className="deal-panel">
                <p className="deal-kicker">Working estimate</p>
                <h2>Funds and timing</h2>
                <PlanNumbers inputs={draft} totals={dealSummary(draft)} />
              </section>
              {record && (
                <section className="deal-panel">
                  <h2>Client versions</h2>
                  <p>
                    Only the published version is visible. Publishing again
                    makes the previous link stop working. Links expire after 30
                    days.
                  </p>
                  {dirty ? (
                    <p>Save this draft before publishing.</p>
                  ) : (
                    <>
                      {wasPublished && (
                        <p>
                          A replacement link keeps the published numbers
                          unchanged and disables the old link.
                        </p>
                      )}
                      <label className="deal-check">
                        <input
                          type="checkbox"
                          checked={allowShare}
                          onChange={(e) => setAllowShare(e.target.checked)}
                        />
                        Share these financial estimates with anyone who has the
                        link.
                      </label>
                      <button
                        type="button"
                        className="deal-primary"
                        disabled={busy || !allowShare}
                        onClick={() =>
                          share(
                            record,
                            wasPublished ? record.revisions[0] : undefined,
                          )
                        }
                      >
                        {wasPublished
                          ? 'Replace client link'
                          : 'Publish client plan'}
                      </button>
                    </>
                  )}
                  {link && (
                    <div className="deal-share">
                      <label>
                        Client link (copy before leaving this deal)
                        <input
                          readOnly
                          value={link}
                          onFocus={(e) => e.target.select()}
                        />
                      </label>
                      <a href={link} target="_blank" rel="noopener noreferrer">
                        Open client view
                      </a>
                    </div>
                  )}
                  {active && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (
                          !window.confirm(
                            'Revoke this client link? It will stop working immediately.',
                          )
                        )
                          return;
                        void act(async () => {
                          setRecord(
                            await request<Deal>(
                              'deals/' + record.id + '/revoke',
                              'POST',
                              {
                                number: active.number,
                                linkGeneration: active.linkGeneration,
                              },
                            ),
                          );
                          setLink('');
                          setNotice('Client link revoked.');
                        });
                      }}
                    >
                      Revoke active link
                    </button>
                  )}
                  {record.revisions.length > 0 && (
                    <ul className="deal-revisions">
                      {record.revisions.map((r) => (
                        <li key={r.number}>
                          Version {r.number} <strong>{r.state}</strong>
                          {r.state === 'active' && (
                            <small>Expires {expiry(r.expires)}</small>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </main>
  );
}

export function SharedDealPlan() {
  const { token } = useParams();
  const [result, setResult] = useState<{
    token?: string;
    plan?: ClientPlan;
    error?: string;
  }>();
  useEffect(() => {
    let live = true;
    let requestNumber = 0;
    const refresh = async () => {
      const number = ++requestNumber;
      try {
        const plan = await request<ClientPlan>(
          'deal-plans/' + encodeURIComponent(token ?? ''),
        );
        if (live && number === requestNumber) setResult({ token, plan });
      } catch (error) {
        if (live && number === requestNumber)
          setResult({ token, error: message(error) });
      }
    };
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(onVisible, 30_000);
    return () => {
      live = false;
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [token]);
  const current = result?.token === token ? result : undefined;
  return (
    <main className="deal-work deal-client">
      <section className="deal-panel">
        <p className="deal-kicker">Your agent’s plan</p>
        {current?.plan ? (
          <>
            <h1>{types[current.plan.inputs.kind]}</h1>
            <p className="deal-snapshot">
              Version {current.plan.number} · Published{' '}
              {expiry(current.plan.created)}
            </p>
            <PlanNumbers
              inputs={current.plan.inputs}
              totals={current.plan.totals}
            />
            <p className="deal-notice">
              Planning estimates, not lender or settlement figures. Confirm
              final amounts and timing with your lender and closing agent.
            </p>
          </>
        ) : current?.error ? (
          <>
            <h1>Plan unavailable</h1>
            <p role="alert">{current.error}</p>
          </>
        ) : (
          <p role="status">Loading your plan…</p>
        )}
      </section>
    </main>
  );
}
