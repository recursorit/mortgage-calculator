import { createServer } from 'node:http';
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { mkdirSync, statSync, createReadStream } from 'node:fs';
import { resolve, extname, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeFollowUpBoss } from './follow-up-boss.mjs';
import { makeBoldTrail } from './boldtrail.mjs';
import { makeLofty } from './lofty.mjs';
import { makeMls } from './mls.mjs';
import { makeZipForm } from './zipform.mjs';
import { makeDealRoutes } from './deals.mjs';
import { parseBrokerReport } from '../src/lib/brokerSchema.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(root, 'dist');
const dataPath = resolve(
  root,
  process.env.BROKER_DB_PATH || './data/broker.sqlite',
);
const password = process.env.BROKER_PASSWORD || '';
const crms = {
  'follow-up-boss': process.env.FOLLOW_UP_BOSS_API_KEY
    ? makeFollowUpBoss(process.env.FOLLOW_UP_BOSS_API_KEY)
    : null,
  boldtrail: process.env.BOLDTRAIL_API_TOKEN
    ? makeBoldTrail(process.env.BOLDTRAIL_API_TOKEN)
    : null,
  lofty: process.env.LOFTY_API_KEY
    ? makeLofty(process.env.LOFTY_API_KEY)
    : null,
};
const mls =
  process.env.MLS_REPORT_USE_APPROVED === 'true' &&
  process.env.MLS_BRIDGE_DATASET &&
  process.env.MLS_BRIDGE_ACCESS_TOKEN &&
  process.env.MLS_REPORT_ATTRIBUTION?.trim()
    ? makeMls({
        dataset: process.env.MLS_BRIDGE_DATASET,
        accessToken: process.env.MLS_BRIDGE_ACCESS_TOKEN,
      })
    : null;
const zipform = process.env.ZIPFORM_SHARED_KEY
  ? makeZipForm({
      sharedKey: process.env.ZIPFORM_SHARED_KEY,
      contextId: process.env.ZIPFORM_CONTEXT_ID,
      externalId: process.env.ZIPFORM_EXTERNAL_ID,
      environment: process.env.ZIPFORM_ENVIRONMENT || 'staging',
    })
  : null;
const insecureLocal = process.env.BROKER_ALLOW_HTTP === 'true';
const port = Number(process.env.PORT || 3000);
const origin = new URL(
  process.env.BROKER_PUBLIC_ORIGIN ||
    (insecureLocal ? `http://localhost:${port}` : 'https://localhost'),
);
if ((password && password.length < 16) || (!password && !process.env.DEAL_ACCOUNTS_JSON))
  throw new Error(
    'Configure named deal accounts or set BROKER_PASSWORD to at least 16 characters for legacy reports.',
  );
if (
  origin.pathname !== '/' ||
  origin.search ||
  origin.hash ||
  origin.username ||
  origin.password ||
  (origin.protocol !== 'https:' &&
    !(
      insecureLocal &&
      ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) &&
      origin.protocol === 'http:'
    ))
) {
  throw new Error(
    'Set BROKER_PUBLIC_ORIGIN to an HTTPS origin. HTTP is only supported for local testing.',
  );
}
process.umask(0o077);
mkdirSync(dirname(dataPath), { recursive: true });
const db = new DatabaseSync(dataPath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS reports (token TEXT PRIMARY KEY, payload TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS reports_expires ON reports(expires);
  CREATE TABLE IF NOT EXISTS verified_actions (token TEXT PRIMARY KEY, session_hash TEXT NOT NULL,
    provider TEXT NOT NULL, target TEXT NOT NULL, report_token TEXT NOT NULL, expires INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS verified_actions_expires ON verified_actions(expires);
`);

const ttl = 30 * 24 * 60 * 60_000;
const mlsTtlHours = Number(process.env.MLS_REPORT_TTL_HOURS ?? '24');
if (
  mls &&
  (!Number.isFinite(mlsTtlHours) || mlsTtlHours < 1 || mlsTtlHours > 720)
)
  throw new Error('MLS_REPORT_TTL_HOURS must be from 1 to 720.');

const sessionTtl = 8 * 60 * 60_000;
const cookieName =
  origin.protocol === 'https:' ? '__Host-broker_session' : 'broker_session';
const cookie = (value, age) =>
  `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${origin.protocol === 'https:' ? '; Secure' : ''}`;
const tokenHash = (raw) =>
  createHmac('sha256', password).update(raw).digest('hex');
const passwordHash = (value) => createHash('sha256').update(value).digest();
const getToken = (req) =>
  req.headers.cookie
    ?.split(/; */)
    .find((part) => part.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1) || '';
const isToken = (value) => /^[A-Za-z0-9_-]{43}$/.test(value);
const authorized = (req) => {
  const raw = getToken(req);
  return (
    isToken(raw) &&
    Boolean(
      db
        .prepare('SELECT 1 FROM sessions WHERE token_hash=? AND expires>?')
        .get(tokenHash(raw), Date.now()),
    )
  );
};
const newToken = () => randomBytes(32).toString('base64url');
const json = (res, code, value) => {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(value));
};
class BadRequest extends Error {}
async function body(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new BadRequest('Expected JSON.');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 16_384) {
      req.resume();
      throw new BadRequest('Request too large.');
    }
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new BadRequest('Invalid JSON.');
  }
}

const dealRoute = makeDealRoutes(db, {
  secure: origin.protocol === 'https:', body, json, BadRequest,
});

const sweep = () => {
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
  db.prepare('DELETE FROM reports WHERE expires<=?').run(now);
  db.prepare('DELETE FROM verified_actions WHERE expires<=?').run(now);
};
sweep();
setInterval(sweep, 60 * 60_000).unref();
let loginWindow = { start: 0, count: 0 };

function currentReport(value) {
  if (typeof value !== 'string' || !isToken(value))
    throw new BadRequest('Select an active report.');
  return db
    .prepare(
      "SELECT payload, created, json_extract(payload,'$.kind') AS kind FROM reports WHERE token=? AND expires>?",
    )
    .get(value, Date.now());
}
function verifyAction(req, provider, target, reportToken) {
  const confirmation = newToken();
  db.prepare('INSERT INTO verified_actions VALUES (?, ?, ?, ?, ?, ?)').run(
    confirmation,
    tokenHash(getToken(req)),
    provider,
    target,
    reportToken,
    Date.now() + 5 * 60_000,
  );
  return confirmation;
}
function consumeAction(req, confirmation, provider, target, reportToken) {
  if (
    typeof confirmation !== 'string' ||
    !isToken(confirmation) ||
    !db
      .prepare(
        'DELETE FROM verified_actions WHERE token=? AND session_hash=? AND provider=? AND target=? AND report_token=? AND expires>?',
      )
      .run(
        confirmation,
        tokenHash(getToken(req)),
        provider,
        target,
        reportToken,
        Date.now(),
      ).changes
  ) {
    throw new BadRequest('Verify the destination again before sending.');
  }
}

async function api(req, res, pathname) {
  const method = req.method;
  if (
    !['GET', 'HEAD'].includes(method) &&
    req.headers.origin !== origin.origin
  ) {
    return json(res, 403, { error: 'Request origin is not allowed.' });
  }
  if (/^\/api\/(deals|deal-plans)(?:\/|$)/.test(pathname))
    return dealRoute(req, res, pathname);
  if (!password) return json(res, 404, { error: 'Legacy report tools are disabled.' });
  if (method === 'GET' && pathname === '/api/broker/session')
    return json(res, 200, { signedIn: authorized(req) });
  if (method === 'POST' && pathname === '/api/broker/login') {
    const now = Date.now();
    if (now - loginWindow.start > 60_000)
      loginWindow = { start: now, count: 0 };
    if (++loginWindow.count > 12) {
      res.setHeader('Retry-After', '60');
      return json(res, 429, {
        error: 'Too many attempts. Try again in a minute.',
      });
    }
    const input = await body(req);
    if (
      typeof input?.password !== 'string' ||
      !timingSafeEqual(passwordHash(input.password), passwordHash(password))
    ) {
      return json(res, 401, { error: 'Invalid broker password.' });
    }
    const old = getToken(req);
    if (isToken(old))
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(old));
    const token = newToken();
    db.prepare('INSERT INTO sessions VALUES (?, ?)').run(
      tokenHash(token),
      now + sessionTtl,
    );
    res.setHeader('Set-Cookie', cookie(token, sessionTtl / 1000));
    return json(res, 200, { signedIn: true });
  }
  if (method === 'POST' && pathname === '/api/broker/logout') {
    const token = getToken(req);
    if (isToken(token))
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(
        tokenHash(token),
      );
    res.setHeader('Set-Cookie', cookie('', 0));
    return json(res, 200, { signedIn: false });
  }
  if (pathname === '/api/integrations' && method === 'GET') {
    if (!authorized(req))
      return json(res, 401, { error: 'Sign in to the broker workspace.' });
    return json(res, 200, {
      crm: Object.keys(crms).filter((key) => crms[key]),
      mls: Boolean(mls),
      zipform: Boolean(zipform),
    });
  }
  const integration = pathname.match(
    /^\/api\/integrations\/(follow-up-boss|boldtrail|lofty)\/(notes|lookup)$/,
  );
  if (integration) {
    if (!authorized(req))
      return json(res, 401, { error: 'Sign in to the broker workspace.' });
    const [, provider, action] = integration;
    const crm = crms[provider];
    if (!crm) return json(res, 404, { error: 'This CRM is not configured.' });
    if (method !== 'POST')
      return json(res, 405, { error: 'Method not allowed.' });
    const input = await body(req);
    const raw = input?.contactId;
    if (typeof raw !== 'string' || !/^[1-9]\d{0,18}$/.test(raw))
      throw new BadRequest('Enter a valid contact ID.');
    let id = raw;
    if (provider === 'lofty') {
      if (BigInt(raw) > 9223372036854775807n)
        throw new BadRequest('Enter a valid Lofty contact ID.');
    } else {
      id = Number(raw);
      if (
        !Number.isSafeInteger(id) ||
        (provider === 'follow-up-boss' && id > 2147483647)
      )
        throw new BadRequest('Enter a valid contact ID.');
    }
    const report = currentReport(input?.reportToken);
    if (!report)
      return json(res, 404, { error: 'This report is no longer active.' });
    if (action === 'lookup') {
      try {
        const name = await crm.contact(id);
        return json(res, 200, {
          id: raw,
          name,
          confirmation: verifyAction(req, provider, raw, input.reportToken),
        });
      } catch (error) {
        return json(res, 502, { error: error.message });
      }
    }
    consumeAction(req, input.confirmation, provider, raw, input.reportToken);
    try {
      await crm.addReportNote(id, report.kind);
      return json(res, 201, { saved: true });
    } catch (error) {
      return json(res, 502, { error: error.message });
    }
  }
  if (pathname === '/api/integrations/mls/lookup' && method === 'POST') {
    if (!authorized(req))
      return json(res, 401, { error: 'Sign in to the broker workspace.' });
    if (!mls)
      return json(res, 404, {
        error: 'Licensed MLS report import is not configured.',
      });
    const input = await body(req);
    if (
      typeof input?.listingId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,40}$/.test(input.listingId.trim())
    )
      throw new BadRequest('Enter a valid MLS listing ID.');
    try {
      const listing = await mls.findListing(input.listingId.trim());
      if (!listing)
        return json(res, 404, {
          error: 'No accessible listing was found for that ID.',
        });
      return json(res, 200, {
        ...listing,
        attribution: process.env.MLS_REPORT_ATTRIBUTION.trim().slice(0, 360),
      });
    } catch (error) {
      return json(res, error.status === 503 ? 503 : 502, {
        error: error.message,
      });
    }
  }
  if (
    pathname === '/api/integrations/zipform/lookup' ||
    pathname === '/api/integrations/zipform/documents'
  ) {
    if (!authorized(req))
      return json(res, 401, { error: 'Sign in to the broker workspace.' });
    if (!zipform)
      return json(res, 404, {
        error: 'zipForm Partner API is not configured.',
      });
    if (method !== 'POST')
      return json(res, 405, { error: 'Method not allowed.' });
    const input = await body(req);
    const transactionId =
      typeof input?.transactionId === 'string'
        ? input.transactionId.trim().toLowerCase()
        : '';
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(transactionId))
      throw new BadRequest('Enter a valid zipForm transaction ID.');
    const record = currentReport(input?.reportToken);
    if (!record)
      return json(res, 404, { error: 'This report is no longer active.' });
    if (pathname.endsWith('/lookup')) {
      try {
        const transaction = await zipform.getTransaction(transactionId);
        return json(res, 200, {
          ...transaction,
          confirmation: verifyAction(
            req,
            'zipform',
            transactionId,
            input.reportToken,
          ),
        });
      } catch (error) {
        return json(res, 502, { error: error.message });
      }
    }
    consumeAction(
      req,
      input.confirmation,
      'zipform',
      transactionId,
      input.reportToken,
    );
    const report = parseBrokerReport(JSON.parse(record.payload));
    const [{ renderToBuffer }, { documentFor }] = await Promise.all([
      import('@react-pdf/renderer'),
      import('../src/pdf/BrokerReportDocument.ts'),
    ]);
    const pdf = await renderToBuffer(documentFor(report, record.created));
    const buyer = report.kind === 'buyer';
    try {
      await zipform.uploadPdf({
        transactionId,
        pdf,
        filename: buyer ? 'buyer-comparison.pdf' : 'seller-net-sheet.pdf',
        description: buyer
          ? 'Buyer comparison planning estimate'
          : 'Seller net sheet planning estimate',
      });
      return json(res, 201, { uploaded: true });
    } catch (error) {
      return json(res, 502, { error: error.message });
    }
  }
  const match = pathname.match(/^\/api\/reports\/([A-Za-z0-9_-]{43})$/);
  if (method === 'GET' && match) {
    const row = db
      .prepare(
        'SELECT payload, created, expires FROM reports WHERE token=? AND expires>?',
      )
      .get(match[1], Date.now());
    if (!row)
      return json(res, 404, {
        error: 'This report is unavailable, expired, or was revoked.',
      });
    return json(res, 200, {
      report: JSON.parse(row.payload),
      created: row.created,
      expires: row.expires,
    });
  }
  if (pathname === '/api/reports' || match) {
    if (!authorized(req))
      return json(res, 401, { error: 'Sign in to the broker workspace.' });
    if (method === 'GET' && !match) {
      const rows = db
        .prepare(
          "SELECT token, created, expires, json_extract(payload,'$.kind') AS kind, json_extract(payload,'$.scenarios[0].label') AS label FROM reports WHERE expires>? ORDER BY created DESC LIMIT 100",
        )
        .all(Date.now());
      return json(res, 200, { reports: rows });
    }
    if (method === 'POST' && !match) {
      const input = await body(req);
      let report;
      try {
        report = parseBrokerReport(input);
      } catch (e) {
        throw new BadRequest(e.message);
      }
      const token = newToken();
      const created = Date.now();
      const licensed =
        report.kind === 'buyer' &&
        report.scenarios.some((scenario) => scenario.listingAttribution);
      if (licensed && !mls)
        throw new BadRequest('Licensed MLS report publishing is not enabled.');
      const expires = created + (licensed ? mlsTtlHours * 60 * 60_000 : ttl);
      db.prepare('INSERT INTO reports VALUES (?, ?, ?, ?)').run(
        token,
        JSON.stringify(report),
        created,
        expires,
      );
      return json(res, 201, { token, created, expires });
    }
    if (method === 'DELETE' && match) {
      db.prepare('DELETE FROM reports WHERE token=?').run(match[1]);
      return json(res, 200, { revoked: true });
    }
  }
  return json(res, 404, { error: 'Not found.' });
}
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};
const server = createServer(
  { requestTimeout: 15_000, headersTimeout: 10_000 },
  async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    try {
      const pathname = decodeURIComponent(
        new URL(req.url, 'http://localhost').pathname,
      );
      if (pathname.startsWith('/api/')) return await api(req, res, pathname);
      if (!['GET', 'HEAD'].includes(req.method))
        return json(res, 405, { error: 'Method not allowed.' });
      const path = resolve(
        dist,
        '.' + (pathname === '/' ? '/index.html' : pathname),
      );
      if (!path.startsWith(dist + sep))
        return json(res, 404, { error: 'Not found.' });
      let stat;
      try {
        stat = statSync(path);
      } catch {
        return json(res, 404, {
          error: 'Not found. Run npm run build before starting the server.',
        });
      }
      if (!stat.isFile()) return json(res, 404, { error: 'Not found.' });
      res.writeHead(200, {
        'Content-Type': types[extname(path)] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'no-cache',
      });
      if (req.method === 'HEAD') return res.end();
      createReadStream(path)
        .on('error', () => res.destroy())
        .pipe(res);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof BadRequest || e instanceof URIError)
        return json(res, 400, { error: e.message });
      console.error('Broker server request failed:', e.code || e.name);
      return json(res, 500, { error: 'Server error.' });
    }
  },
);
server.listen(port, process.env.HOST || '127.0.0.1', () =>
  console.log(`Broker server listening on port ${port}.`),
);
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () =>
    server.close(() => {
      db.close();
      process.exit(0);
    }),
  );
