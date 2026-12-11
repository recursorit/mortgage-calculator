import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { HeaderBar } from '../components/HeaderBar';
import { buyerEstimate, moveUp, sellerEstimate } from '../lib/brokerMath';
import {
  dateText,
  estimateNotice,
  reportCards,
  usd,
} from '../lib/brokerReportFields';
import { parseBrokerReport } from '../lib/brokerSchema';
import type { BrokerReport, Buyer, Pair, Seller } from '../lib/brokerSchema';
import './BrokerWorkspace.css';

type Saved = {
  token: string;
  created: number;
  expires: number;
  kind: BrokerReport['kind'];
  label: string;
};
type Published = Omit<Saved, 'kind' | 'label'>;
type Shared = { report: BrokerReport; created: number; expires: number };
type Field<T> = {
  key: keyof T;
  label: string;
  optional?: boolean;
  type?: 'number' | 'date' | 'text';
  max?: number;
};
const defaults = (label: string): Buyer => ({
  label,
  price: 0,
  downPercent: 20,
  rate: NaN,
  years: 30,
  tax: null,
  insurance: null,
  pmi: null,
  hoa: null,
  fees: null,
  prepaids: null,
  credits: 0,
  deposit: 0,
});
const offer = (label: string): Seller => ({
  label,
  price: 0,
  payoff: null,
  agentFees: null,
  transfer: null,
  other: null,
  credits: 0,
  closeDate: '',
  terms: '',
});
const buyerFields: Field<Buyer>[] = [
  { key: 'label', label: 'Scenario name', type: 'text', max: 100 },
  { key: 'price', label: 'Purchase price ($)' },
  { key: 'downPercent', label: 'Down payment (%)', max: 100 },
  { key: 'rate', label: 'Loan interest rate (%)', max: 30 },
  { key: 'years', label: 'Loan term (years)', max: 50 },
  { key: 'tax', label: 'Property tax / year ($)', optional: true },
  { key: 'insurance', label: 'Home insurance / year ($)', optional: true },
  { key: 'pmi', label: 'Mortgage insurance / month ($)', optional: true },
  { key: 'hoa', label: 'HOA / month ($)', optional: true },
  { key: 'fees', label: 'Closing fees ($)', optional: true },
  { key: 'prepaids', label: 'Prepaids and initial escrow ($)', optional: true },
  { key: 'credits', label: 'Total applicable credits ($)' },
  { key: 'deposit', label: 'Deposit already paid ($)' },
];
const sellerFields: Field<Seller>[] = [
  { key: 'label', label: 'Offer name', type: 'text', max: 100 },
  { key: 'price', label: 'Offer price ($)' },
  { key: 'payoff', label: 'Loan / lien payoff ($)', optional: true },
  { key: 'agentFees', label: 'Agent fees ($)', optional: true },
  { key: 'transfer', label: 'Transfer fees ($)', optional: true },
  { key: 'other', label: 'Other closing costs ($)', optional: true },
  { key: 'credits', label: 'Seller concessions ($)' },
  { key: 'closeDate', label: 'Closing date', type: 'date' },
  { key: 'terms', label: 'Contingencies or terms', type: 'text', max: 240 },
];

async function request<T>(
  path: string,
  method = 'GET',
  payload?: unknown,
): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers:
      payload === undefined ? {} : { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    cache: 'no-store',
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('The self-hosted report server is unavailable.');
  }
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data as T;
}
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong.';
const link = (token: string) =>
  new URL(`/#/report/${token}`, location.origin).href;

function Editor<T extends Buyer | Seller>({
  items,
  fields,
  onChange,
}: {
  items: Pair<T>;
  fields: Field<T>[];
  onChange: (value: Pair<T>) => void;
}) {
  return (
    <div className="broker-grid">
      {items.map((item, i) => (
        <fieldset className="broker-panel" key={i}>
          <legend>Scenario {i === 0 ? 'A' : 'B'}</legend>
          <div className="broker-fields">
            {fields.map((field) => {
              const type = field.type ?? 'number';
              return (
                <label key={String(field.key)}>
                  {field.label}
                  <input
                    type={type}
                    required={[
                      'label',
                      'price',
                      'rate',
                      'years',
                      'downPercent',
                    ].includes(String(field.key))}
                    maxLength={type === 'text' ? field.max : undefined}
                    min={
                      type === 'number'
                        ? field.key === 'price' || field.key === 'years'
                          ? 1
                          : 0
                        : undefined
                    }
                    max={
                      type === 'number' ? (field.max ?? 100_000_000) : undefined
                    }
                    step={
                      type === 'number'
                        ? field.key === 'years'
                          ? 1
                          : 0.01
                        : undefined
                    }
                    value={
                      item[field.key] == null ||
                      Number.isNaN(item[field.key]) ||
                      (field.key === 'price' && item[field.key] === 0)
                        ? ''
                        : String(item[field.key])
                    }
                    placeholder={field.optional ? 'Not entered' : undefined}
                    onChange={(e) => {
                      const raw = e.currentTarget.value;
                      const key = String(field.key);
                      const value =
                        type !== 'number'
                          ? raw
                          : raw === ''
                            ? field.optional
                              ? null
                              : ['rate', 'years', 'downPercent'].includes(key)
                                ? NaN
                                : 0
                            : Number(raw);
                      const next: Pair<T> = [...items];
                      next[i] = { ...item, [field.key]: value };
                      onChange(next);
                    }}
                  />
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function Plan({ report, created }: { report: BrokerReport; created?: number }) {
  const [pdfStatus, setPdfStatus] = useState('');
  async function pdf() {
    setPdfStatus('Preparing PDF…');
    try {
      const { downloadBrokerPdf } = await import('../pdf/BrokerReportPdf');
      await downloadBrokerPdf(report, created ?? Date.now());
      setPdfStatus('PDF downloaded.');
    } catch {
      setPdfStatus('Could not download the PDF.');
    }
  }
  return (
    <section aria-label="Estimate" className="broker-preview">
      <div className="broker-summary-heading">
        <div>
          <p className="broker-kicker">
            {report.branding.brokerage || 'Your brokerage'}
          </p>
          <h2>
            {report.kind === 'buyer' ? 'Buyer comparison' : 'Seller net sheet'}
          </h2>
          <p>
            {report.branding.agent}
            {report.branding.email && (
              <>
                {' '}
                ·{' '}
                <a href={'mailto:' + report.branding.email}>
                  {report.branding.email}
                </a>
              </>
            )}
            {created && <> · {dateText(created)}</>}
          </p>
        </div>
        <div>
          <button
            type="button"
            className="broker-secondary"
            disabled={pdfStatus === 'Preparing PDF…'}
            onClick={() => void pdf()}
          >
            Download PDF
          </button>
          <p role="status">{pdfStatus}</p>
        </div>
      </div>
      <div className="broker-grid">
        {reportCards(report).map((card, i) => (
          <article key={i} className="broker-panel">
            <h3>{card.label || `Scenario ${i + 1}`}</h3>
            {card.highlights.map((h) => (
              <div className="broker-number" key={h.label}>
                <span>{h.label}</span>
                <strong>{h.value}</strong>
                {h.missing.length > 0 && (
                  <span className="broker-missing">
                    Incomplete: {h.missing.join(', ')}
                  </span>
                )}
              </div>
            ))}
            <dl>
              {card.details.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
      <p className="broker-fineprint">{estimateNotice}</p>
    </section>
  );
}

function BuyerWhatIf({
  report,
}: {
  report: Extract<BrokerReport, { kind: 'buyer' }>;
}) {
  const [which, setWhich] = useState(0);
  const [percent, setPercent] = useState('');
  const scenario = report.scenarios[which] ?? report.scenarios[0];
  const rate = percent === '' ? scenario.downPercent : Number(percent);
  const estimate = buyerEstimate({ ...scenario, downPercent: rate });
  return (
    <section className="broker-panel">
      <h2>Try a different down payment</h2>
      <p>
        Only changes your preview. The saved report and PDF stay as your agent
        prepared them.
      </p>
      <div className="broker-fields">
        <label>
          Home
          <select
            value={which}
            onChange={(e) => {
              setWhich(Number(e.target.value));
              setPercent('');
            }}
          >
            {report.scenarios.map((x, i) => (
              <option key={i} value={i}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          What-if down payment (%)
          <input
            type="number"
            min="0"
            max="100"
            step="0.01"
            value={percent || String(scenario.downPercent)}
            onChange={(e) => {
              const value = Number(e.target.value);
              if (Number.isFinite(value) && value >= 0 && value <= 100)
                setPercent(e.target.value);
            }}
          />
        </label>
      </div>
      <p>
        Estimated monthly cost: <strong>{usd(estimate.monthly)}</strong> ·
        Estimated cash to close: <strong>{usd(estimate.cash)}</strong>
      </p>
      {(estimate.monthlyMissing.length > 0 ||
        estimate.cashMissing.length > 0) && (
        <p className="broker-missing">
          This preview uses the known costs from the report.
        </p>
      )}
      <p className="broker-fineprint">
        Mortgage insurance, credits, and other assumptions stay unchanged.
        Confirm how a new down payment affects them with your lender.
      </p>
    </section>
  );
}

export function SharedReport() {
  const { token } = useParams();
  const [result, setResult] = useState<{
    token?: string;
    data?: Shared;
    error?: string;
  }>();
  const data = result?.token === token ? result?.data : undefined;
  const error = result?.token === token ? result?.error : undefined;
  useEffect(() => {
    let current = true;
    request<Shared>('/reports/' + encodeURIComponent(token ?? '')).then(
      (result) => {
        if (current) setResult({ token, data: result });
      },
      (e) => {
        if (current) setResult({ token, error: message(e) });
      },
    );
    return () => {
      current = false;
    };
  }, [token]);
  return (
    <main className="broker broker-client" key={token}>
      <p className="broker-kicker">Prepared for your review</p>
      {data ? (
        <>
          <Plan report={data.report} created={data.created} />
          {data.report.kind === 'buyer' && (
            <BuyerWhatIf key={token} report={data.report} />
          )}
        </>
      ) : (
        <p role={error ? 'alert' : 'status'}>
          {error || 'Loading your estimate…'}
        </p>
      )}
    </main>
  );
}

type Provider = 'follow-up-boss' | 'boldtrail' | 'lofty';
type Integrations = { crm: Provider[]; mls: boolean; zipform: boolean };
const providers: Record<Provider, string> = {
  'follow-up-boss': 'Follow Up Boss',
  boldtrail: 'BoldTrail',
  lofty: 'Lofty',
};
type Listing = {
  address: string | null;
  price: number | null;
  tax: number | null;
  hoa: number | null;
  attribution: string;
};
function MlsImport({
  onApply,
}: {
  onApply: (index: number, listing: Listing) => void;
}) {
  const [id, setId] = useState('');
  const [target, setTarget] = useState(0);
  const [listing, setListing] = useState<Listing>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function lookup() {
    setError('');
    setListing(undefined);
    setBusy(true);
    try {
      setListing(
        await request('/integrations/mls/lookup', 'POST', { listingId: id }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="broker-panel">
      <h2>Import a licensed listing</h2>
      <div className="broker-fields">
        <label>
          MLS listing ID
          <input
            value={id}
            maxLength={40}
            onChange={(e) => {
              setId(e.target.value);
              setListing(undefined);
            }}
          />
        </label>
        <label>
          Import into
          <select
            value={target}
            onChange={(e) => setTarget(Number(e.target.value))}
          >
            <option value={0}>Scenario A</option>
            <option value={1}>Scenario B</option>
          </select>
        </label>
      </div>
      <div className="broker-actions">
        <button
          type="button"
          disabled={busy || !id.trim()}
          onClick={() => void lookup()}
        >
          Find listing
        </button>
        {listing && (
          <button
            type="button"
            onClick={() => {
              onApply(target, listing);
              setListing(undefined);
            }}
          >
            Use listing
          </button>
        )}
      </div>
      {listing && (
        <p>
          Verify before using: {listing.address || 'Address not supplied'} ·{' '}
          {listing.price === null ? 'No price' : usd(listing.price)} ·{' '}
          {listing.attribution}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function CrmIntegration({
  reports,
  enabled,
}: {
  reports: Saved[];
  enabled: Provider[];
}) {
  const [choice, setChoice] = useState<Provider>();
  const provider = choice ?? enabled[0];
  const [id, setId] = useState('');
  const [selected, setSelected] = useState('');
  const [contact, setContact] = useState<{
    id: string;
    name: string;
    confirmation: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  if (!provider || !reports.length) return null;
  const active = reports.some((report) => report.token === selected);
  const path = '/integrations/' + provider;
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="broker-panel">
      <h2>File a note in your CRM</h2>
      <p>
        Confirm an existing contact before sending. No report link or financial
        details are sent.
      </p>
      <div className="broker-fields">
        <label>
          CRM
          <select
            disabled={busy}
            value={provider}
            onChange={(e) => {
              setChoice(e.target.value as Provider);
              setContact(undefined);
              setId('');
              setStatus('');
              setError('');
            }}
          >
            {enabled.map((key) => (
              <option key={key} value={key}>
                {providers[key]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Active report
          <select
            disabled={busy}
            value={active ? selected : ''}
            onChange={(e) => {
              setSelected(e.target.value);
              setContact(undefined);
            }}
          >
            <option value="">Select report</option>
            {reports.map((report) => (
              <option key={report.token} value={report.token}>
                {report.label} · {dateText(report.created)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {providers[provider]} contact ID
          <input
            disabled={busy}
            inputMode="numeric"
            pattern="[0-9]+"
            maxLength={19}
            value={id}
            onChange={(e) => {
              setId(e.target.value);
              setContact(undefined);
            }}
          />
        </label>
      </div>
      <div className="broker-actions">
        {!contact ? (
          <button
            type="button"
            disabled={busy || !active || !/^[1-9]\d*$/.test(id)}
            onClick={() =>
              void run(async () =>
                setContact(
                  await request(path + '/lookup', 'POST', {
                    contactId: id,
                    reportToken: selected,
                  }),
                ),
              )
            }
          >
            Verify contact
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || !active}
            onClick={() =>
              void run(async () => {
                await request(path + '/notes', 'POST', {
                  contactId: contact.id,
                  reportToken: selected,
                  confirmation: contact.confirmation,
                });
                setStatus('Note added in ' + providers[provider] + '.');
                setContact(undefined);
                setId('');
              })
            }
          >
            Add note for {contact.name}
          </button>
        )}
      </div>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

type ZipTarget = {
  id: string;
  name: string;
  propertyAddress: string;
  status: string;
  confirmation: string;
};
function ZipFormIntegration({ reports }: { reports: Saved[] }) {
  const [selected, setSelected] = useState('');
  const [id, setId] = useState('');
  const [transaction, setTransaction] = useState<ZipTarget>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  if (!reports.length) return null;
  const active = reports.find((report) => report.token === selected);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="broker-panel">
      <h2>File a PDF in zipForm Plus</h2>
      <p>
        This sends the entire saved PDF, including estimates, to the chosen
        transaction. Check who can access the transaction before uploading.
      </p>
      <div className="broker-fields">
        <label>
          Report to file
          <select
            disabled={busy}
            value={active ? selected : ''}
            onChange={(e) => {
              setSelected(e.target.value);
              setTransaction(undefined);
            }}
          >
            <option value="">Select report</option>
            {reports.map((report) => (
              <option key={report.token} value={report.token}>
                {report.label} · {dateText(report.created)}
              </option>
            ))}
          </select>
        </label>
        <label>
          zipForm transaction ID
          <input
            disabled={busy}
            maxLength={36}
            value={id}
            onChange={(e) => {
              setId(e.target.value);
              setTransaction(undefined);
            }}
          />
        </label>
      </div>
      {transaction && (
        <p>
          Destination: <strong>{transaction.name || transaction.id}</strong>
          {transaction.propertyAddress
            ? ' · ' + transaction.propertyAddress
            : ''}
          {transaction.status ? ' · ' + transaction.status : ''}
        </p>
      )}
      <div className="broker-actions">
        {!transaction ? (
          <button
            type="button"
            disabled={busy || !active || !id.trim()}
            onClick={() =>
              void run(async () =>
                setTransaction(
                  await request('/integrations/zipform/lookup', 'POST', {
                    transactionId: id,
                    reportToken: selected,
                  }),
                ),
              )
            }
          >
            Verify transaction
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || !active}
            onClick={() =>
              void run(async () => {
                await request('/integrations/zipform/documents', 'POST', {
                  transactionId: transaction.id,
                  reportToken: selected,
                  confirmation: transaction.confirmation,
                });
                setStatus('PDF filed in zipForm Plus.');
                setTransaction(undefined);
                setId('');
              })
            }
          >
            Upload saved PDF
          </button>
        )}
      </div>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function BrokerWorkspace({ onOpenNav }: { onOpenNav?: () => void }) {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [kind, setKind] = useState<BrokerReport['kind']>('buyer');
  const [branding, setBranding] = useState({
    brokerage: '',
    agent: '',
    email: '',
  });
  const [buyers, setBuyers] = useState<Pair<Buyer>>([
    defaults('Home A'),
    defaults('Home B'),
  ]);
  const [sellers, setSellers] = useState<Pair<Seller>>([
    offer('Offer A'),
    offer('Offer B'),
  ]);
  const [sale, setSale] = useState(0);
  const [reserve, setReserve] = useState(0);
  const [latest, setLatest] = useState<Published>();
  const [saved, setSaved] = useState<Saved[]>([]);
  const [integrations, setIntegrations] = useState<Integrations>({
    crm: [],
    mls: false,
    zipform: false,
  });
  const [confirming, setConfirming] = useState<string>();
  const report: BrokerReport =
    kind === 'buyer'
      ? { kind, branding, scenarios: buyers }
      : { kind, branding, scenarios: sellers };
  const active = kind === 'buyer' ? buyers : sellers;
  const completeBuyer = (x: Buyer) =>
    x.price > 0 &&
    x.years >= 1 &&
    x.rate >= 0 &&
    x.downPercent >= 0 &&
    x.downPercent <= 100;
  const canPreview =
    active.every((x) => x.price > 0) &&
    (kind === 'seller' || buyers.every(completeBuyer));
  const refresh = async () =>
    setSaved((await request<{ reports: Saved[] }>('/reports')).reports);
  const refreshIntegrations = async () =>
    setIntegrations(await request<Integrations>('/integrations'));
  useEffect(() => {
    let current = true;
    request<{ signedIn: boolean }>('/broker/session')
      .then(async ({ signedIn }) => {
        if (!current) return;
        setSignedIn(signedIn);
        if (signedIn) {
          const { reports } = await request<{ reports: Saved[] }>('/reports');
          if (current) setSaved(reports);
          const config = await request<Integrations>('/integrations');
          if (current) setIntegrations(config);
        }
      })
      .catch((e) => {
        if (current) setError(message(e));
      });
    return () => {
      current = false;
    };
  }, []);
  async function run(action: () => Promise<void>) {
    setError('');
    setStatus('');
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(link(token));
      setStatus('Link copied.');
    } catch {
      setStatus(
        'Clipboard unavailable. Copy the link from the Open report menu or the link field.',
      );
    }
  }
  const chosen = sellers[sale] ?? sellers[0];
  const suggested =
    completeBuyer(buyers[0]) && chosen.price > 0
      ? moveUp(sellerEstimate(chosen).net, reserve, buyers[0])
      : undefined;

  return (
    <>
      <HeaderBar onOpenNav={onOpenNav} />
      <main className="broker">
        <div className="broker-hero">
          <p className="broker-kicker">Agent tools</p>
          <h1>Broker workspace</h1>
          <p>
            Prepare buyer comparisons and seller net sheets your clients can
            open without an account.
          </p>
        </div>
        {error && (
          <p role="alert" className="broker-alert">
            {error}
          </p>
        )}
        {status && (
          <p role="status" className="broker-status">
            {status}
          </p>
        )}
        {signedIn === undefined && !error && (
          <p role="status">Checking session…</p>
        )}
        {signedIn === false && (
          <form
            className="broker-panel broker-login"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await request('/broker/login', 'POST', { password });
                setPassword('');
                setSignedIn(true);
                await Promise.all([refresh(), refreshIntegrations()]);
              });
            }}
          >
            <label>
              Broker password
              <input
                required
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button disabled={busy}>Sign in</button>
          </form>
        )}
        {signedIn && (
          <>
            <div className="broker-actions broker-switch">
              <button
                type="button"
                aria-pressed={kind === 'buyer'}
                onClick={() => setKind('buyer')}
              >
                Buyer comparison
              </button>
              <button
                type="button"
                aria-pressed={kind === 'seller'}
                onClick={() => setKind('seller')}
              >
                Seller net sheet
              </button>
              <button
                type="button"
                className="broker-secondary broker-signout"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await request('/broker/logout', 'POST');
                    setSignedIn(false);
                    setSaved([]);
                    setIntegrations({ crm: [], mls: false, zipform: false });
                    setLatest(undefined);
                    setBranding({ brokerage: '', agent: '', email: '' });
                    setBuyers([defaults('Home A'), defaults('Home B')]);
                    setSellers([offer('Offer A'), offer('Offer B')]);
                    setReserve(0);
                    setConfirming(undefined);
                  })
                }
              >
                Sign out
              </button>
            </div>
            <form
              className="broker-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const result = await request<Published>(
                    '/reports',
                    'POST',
                    parseBrokerReport(report),
                  );
                  setLatest(result);
                  setStatus('Client report created.');
                  await refresh();
                });
              }}
            >
              <fieldset className="broker-panel">
                <legend>Report branding</legend>
                <div className="broker-brand">
                  <label>
                    Brokerage
                    <input
                      required
                      maxLength={100}
                      value={branding.brokerage}
                      onChange={(e) =>
                        setBranding({ ...branding, brokerage: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Agent name
                    <input
                      required
                      maxLength={100}
                      value={branding.agent}
                      onChange={(e) =>
                        setBranding({ ...branding, agent: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Agent email (optional)
                    <input
                      type="email"
                      maxLength={100}
                      value={branding.email}
                      onChange={(e) =>
                        setBranding({ ...branding, email: e.target.value })
                      }
                    />
                  </label>
                </div>
              </fieldset>
              <p className="broker-fineprint">
                Leave unknown costs blank. Enter 0 only when a cost doesn’t
                apply. Use property or scenario labels, not clients’ names.
              </p>
              {kind === 'buyer' && integrations.mls && (
                <MlsImport
                  onApply={(index, listing) => {
                    const next: Pair<Buyer> = [...buyers];
                    next[index] = {
                      ...next[index],
                      label:
                        listing.address?.slice(0, 100) || next[index].label,
                      price: listing.price ?? next[index].price,
                      tax: listing.tax,
                      hoa: listing.hoa,
                      listingAttribution: listing.attribution,
                    };
                    setBuyers(next);
                    setStatus(
                      'Listing details imported. Verify the assumptions before publishing.',
                    );
                  }}
                />
              )}
              {kind === 'buyer' ? (
                <Editor
                  items={buyers}
                  onChange={setBuyers}
                  fields={buyerFields}
                />
              ) : (
                <Editor
                  items={sellers}
                  onChange={setSellers}
                  fields={sellerFields}
                />
              )}
              <div className="broker-actions">
                <button disabled={busy}>Create client link</button>
                <span>
                  Anyone with the link can view it until it expires or you
                  revoke it.
                </span>
              </div>
            </form>
            {latest && (
              <section className="broker-panel" aria-label="New client link">
                <label>
                  Client link
                  <input
                    readOnly
                    value={link(latest.token)}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
                <p>Expires {dateText(latest.expires)}.</p>
                <div className="broker-actions">
                  <button type="button" onClick={() => void copy(latest.token)}>
                    Copy client link
                  </button>
                  <a href={link(latest.token)} target="_blank" rel="noreferrer">
                    Open client view
                  </a>
                </div>
              </section>
            )}
            {canPreview && <Plan report={report} />}
            {suggested && (
              <section className="broker-panel">
                <h2>Sell and buy</h2>
                <p>
                  Use a seller scenario to estimate how much you can put down on
                  Home A after setting money aside for closing and reserves.
                </p>
                <div className="broker-fields">
                  <label>
                    Sale scenario
                    <select
                      value={sale}
                      onChange={(e) => setSale(Number(e.target.value))}
                    >
                      {sellers.map((x, i) => (
                        <option key={i} value={i}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Cash to keep in reserve ($)
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={reserve}
                      onChange={(e) =>
                        setReserve(Math.max(0, Number(e.target.value) || 0))
                      }
                    />
                  </label>
                </div>
                <p>
                  Available after reserve:{' '}
                  <strong>{usd(suggested.available)}</strong> · Suggested down
                  payment: <strong>{usd(suggested.down)}</strong> · New monthly
                  estimate: <strong>{usd(suggested.estimate.monthly)}</strong>
                </p>
                {(sellerEstimate(chosen).missing.length > 0 ||
                  suggested.estimate.cashMissing.length > 0 ||
                  suggested.estimate.monthlyMissing.length > 0) && (
                  <p className="broker-missing">
                    Incomplete: enter sale costs, monthly expenses, and purchase
                    closing costs to refine this plan.
                  </p>
                )}
              </section>
            )}
            <section className="broker-panel" aria-label="Published links">
              <h2>Published links</h2>
              {saved.length === 0 ? (
                <p>No active reports yet.</p>
              ) : (
                <ul>
                  {saved.map((row) => (
                    <li key={row.token}>
                      <span>
                        {row.label} ·{' '}
                        {row.kind === 'buyer'
                          ? 'Buyer comparison'
                          : 'Seller net sheet'}{' '}
                        · expires {dateText(row.expires)}
                      </span>
                      <div className="broker-actions">
                        <a
                          href={link(row.token)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open report
                        </a>
                        {confirming === row.token ? (
                          <>
                            <button
                              type="button"
                              className="broker-secondary"
                              disabled={busy}
                              onClick={() =>
                                void run(async () => {
                                  await request(
                                    '/reports/' + row.token,
                                    'DELETE',
                                  );
                                  if (latest?.token === row.token)
                                    setLatest(undefined);
                                  setConfirming(undefined);
                                  await refresh();
                                  setStatus('Report link revoked.');
                                })
                              }
                            >
                              Confirm revoke
                            </button>
                            <button
                              type="button"
                              className="broker-secondary"
                              onClick={() => setConfirming(undefined)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="broker-secondary"
                            onClick={() => setConfirming(row.token)}
                          >
                            Revoke link
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <CrmIntegration reports={saved} enabled={integrations.crm} />
            {integrations.zipform && <ZipFormIntegration reports={saved} />}
          </>
        )}
      </main>
    </>
  );
}
