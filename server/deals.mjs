import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  dealSummary,
  parseDealDraft,
  publicDealInputs,
  validatePublish,
} from '../src/lib/dealPlan.ts';

const derive = promisify(scrypt);
const id = () => randomBytes(16).toString('hex');
const secret = () => randomBytes(32).toString('base64url');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const hour = 60 * 60_000;
const planTtl = 30 * 24 * hour;

export function makeDealRoutes(db, { secure, body, json, BadRequest }) {
  const credentials = new Map(
    Object.entries(JSON.parse(process.env.DEAL_ACCOUNTS_JSON || '{}')),
  );
  for (const [user, value] of credentials) {
    if (
      !/^[a-z0-9][a-z0-9._@-]{1,79}$/.test(user) ||
      typeof value !== 'string' ||
      !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(value)
    )
      throw new Error(
        'Invalid DEAL_ACCOUNTS_JSON entry. Generate a salted credential.',
      );
  }
  const dummyCredential =
    randomBytes(16).toString('hex') + ':' + randomBytes(64).toString('hex');
  const cookieName = secure ? '__Host-deal_session' : 'deal_session';
  const cookie = (token, age) =>
    `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const rawSession = (req) =>
    req.headers.cookie
      ?.split(/; */)
      .find((part) => part.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1) || '';
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS deal_sessions (
      hash TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS deal_sessions_expires ON deal_sessions(expires);
    CREATE TABLE IF NOT EXISTS deals (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, version INTEGER NOT NULL, draft TEXT NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS deals_owner_updated ON deals(owner, updated DESC);
    CREATE TABLE IF NOT EXISTS deal_revisions (
      deal TEXT NOT NULL REFERENCES deals(id), number INTEGER NOT NULL, draft_version INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE, payload TEXT NOT NULL, created INTEGER NOT NULL,
      expires INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('active','superseded','revoked')),
      PRIMARY KEY(deal, number), UNIQUE(deal, draft_version)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_deal_revision ON deal_revisions(deal) WHERE state='active';
  `);
  // Additive migration from the first deal-workspace build. Past sessions
  // predate credential binding and are intentionally no longer valid.
  if (
    !db
      .prepare('PRAGMA table_info(deal_sessions)')
      .all()
      .some(({ name }) => name === 'credential_version')
  )
    db.exec('ALTER TABLE deal_sessions ADD COLUMN credential_version TEXT');
  if (
    !db
      .prepare('PRAGMA table_info(deal_revisions)')
      .all()
      .some(({ name }) => name === 'link_generation')
  )
    db.exec(
      'ALTER TABLE deal_revisions ADD COLUMN link_generation INTEGER NOT NULL DEFAULT 1',
    );

  const cleanSessions = () =>
    db.prepare('DELETE FROM deal_sessions WHERE expires<=?').run(Date.now());
  cleanSessions();
  setInterval(cleanSessions, hour).unref();
  let throttle = { start: 0, count: 0 };
  let loginInFlight = 0;

  function ownerOf(req) {
    const token = rawSession(req);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const match = db
      .prepare(
        'SELECT owner, credential_version FROM deal_sessions WHERE hash=? AND expires>?',
      )
      .get(sha(token), Date.now());
    const current = match && credentials.get(match.owner);
    return current && sha(current) === match.credential_version
      ? match.owner
      : null;
  }
  function readDeal(dealId, owner) {
    const record = db
      .prepare(
        'SELECT id, version, draft, updated FROM deals WHERE id=? AND owner=?',
      )
      .get(dealId, owner);
    if (!record) return null;
    const revisions = db
      .prepare(
        `
      SELECT number, draft_version AS draftVersion, created, expires, link_generation AS linkGeneration,
        CASE WHEN state='active' AND expires<=? THEN 'expired' ELSE state END AS state
      FROM deal_revisions WHERE deal=? ORDER BY number DESC`,
      )
      .all(Date.now(), dealId);
    return { ...record, draft: JSON.parse(record.draft), revisions };
  }
  function parsed(parse, value) {
    try {
      return parse(value);
    } catch (e) {
      throw new BadRequest(e.message);
    }
  }
  function transact(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  function clientSnapshot(draft) {
    return {
      inputs: publicDealInputs(draft),
      totals: dealSummary(draft),
      calculationVersion: 1,
    };
  }

  return async function dealRoute(req, res, path) {
    const method = req.method;
    if (path === '/api/deals/session' && method === 'GET')
      return json(res, 200, {
        owner: ownerOf(req),
        configured: credentials.size > 0,
      });
    if (path === '/api/deals/login' && method === 'POST') {
      if (!credentials.size)
        return json(res, 503, { error: 'No deal accounts are configured.' });
      const now = Date.now();
      if (now - throttle.start >= 60_000) throttle = { start: now, count: 0 };
      if (throttle.count >= 15 || loginInFlight >= 4) {
        res.setHeader('Retry-After', '60');
        return json(res, 429, {
          error: 'Too many attempts. Try again shortly.',
        });
      }
      throttle.count++;
      loginInFlight++;
      try {
        const input = await body(req);
        const user =
          typeof input?.user === 'string'
            ? input.user.trim().toLowerCase()
            : '';
        const password = input?.password;
        if (typeof password !== 'string' || password.length > 256)
          return json(res, 401, { error: 'Invalid username or password.' });
        const stored = credentials.get(user);
        const [salt, hex] = (stored || dummyCredential).split(':');
        const digest = await derive(password, Buffer.from(salt, 'hex'), 64);
        if (!timingSafeEqual(digest, Buffer.from(hex, 'hex')) || !stored)
          return json(res, 401, { error: 'Invalid username or password.' });
        throttle.count = Math.max(0, throttle.count - 1);
        const token = secret();
        transact(() => {
          db.prepare('DELETE FROM deal_sessions WHERE hash=?').run(
            sha(rawSession(req)),
          );
          db.prepare(
            'INSERT INTO deal_sessions (hash,owner,expires,credential_version) VALUES(?,?,?,?)',
          ).run(sha(token), user, now + 8 * hour, sha(stored));
        });
        res.setHeader('Set-Cookie', cookie(token, (8 * hour) / 1000));
        return json(res, 200, { owner: user });
      } finally {
        loginInFlight--;
      }
    }
    if (path === '/api/deals/logout' && method === 'POST') {
      db.prepare('DELETE FROM deal_sessions WHERE hash=?').run(
        sha(rawSession(req)),
      );
      res.setHeader('Set-Cookie', cookie('', 0));
      return json(res, 200, { owner: null });
    }
    const link = path.match(/^\/api\/deal-plans\/([A-Za-z0-9_-]{43})$/);
    if (method === 'GET' && link) {
      const record = db
        .prepare(
          `
        SELECT number, payload, created, expires, state FROM deal_revisions WHERE token_hash=?
      `,
        )
        .get(sha(link[1]));
      if (!record || record.state === 'revoked' || record.expires <= Date.now())
        return json(res, 404, {
          error: 'This plan is unavailable or has expired.',
        });
      if (record.state === 'superseded')
        return json(res, 410, {
          error: 'This plan was replaced. Ask your agent for the latest link.',
        });
      const { number, created, expires } = record;
      return json(res, 200, {
        number,
        created,
        expires,
        ...JSON.parse(record.payload),
      });
    }
    const owner = ownerOf(req);
    if (!owner)
      return json(res, 401, { error: 'Sign in to your deal workspace.' });
    if (path === '/api/deals' && method === 'GET') {
      const deals = db
        .prepare(
          `
        SELECT id, json_extract(draft, '$.title') AS title, json_extract(draft, '$.kind') AS kind, updated
        FROM deals WHERE owner=? ORDER BY updated DESC, id`,
        )
        .all(owner);
      return json(res, 200, { deals });
    }
    if (path === '/api/deals' && method === 'POST') {
      const draft = parsed(parseDealDraft, await body(req));
      const dealId = id();
      db.prepare('INSERT INTO deals VALUES(?,?,1,?,?)').run(
        dealId,
        owner,
        JSON.stringify(draft),
        Date.now(),
      );
      return json(res, 201, readDeal(dealId, owner));
    }
    const target = path.match(
      /^\/api\/deals\/([a-f0-9]{32})(?:\/(publish|revoke|reissue))?$/,
    );
    if (!target) return json(res, 404, { error: 'Not found.' });
    const [, dealId, action] = target;
    if (!readDeal(dealId, owner))
      return json(res, 404, { error: 'Deal not found.' });
    if (!action && method === 'GET')
      return json(res, 200, readDeal(dealId, owner));
    if (!action && method === 'PUT') {
      const input = await body(req);
      const draft = parsed(parseDealDraft, input?.draft);
      const old = readDeal(dealId, owner).draft;
      // A confirmation applies to the amounts and dates actually reviewed.
      if (
        old.saleStatus === 'confirmed' &&
        draft.saleStatus === 'confirmed' &&
        [
          'salePrice',
          'payoff',
          'saleCosts',
          'concessions',
          'saleClose',
          'proceedsDate',
          'purchaseClose',
        ].some((key) => old[key] !== draft[key]) &&
        input?.reconfirmed !== true
      )
        return json(res, 409, {
          error:
            'Sale amounts or dates changed. Reconfirm proceeds or mark them estimated.',
        });
      if (
        !Number.isSafeInteger(input.version) ||
        !db
          .prepare(
            `
        UPDATE deals SET draft=?, version=version+1, updated=? WHERE id=? AND owner=? AND version=?
      `,
          )
          .run(JSON.stringify(draft), Date.now(), dealId, owner, input.version)
          .changes
      )
        return json(res, 409, {
          error: 'The draft changed in another tab. Reopen it before saving.',
        });
      return json(res, 200, readDeal(dealId, owner));
    }
    if (action === 'publish' && method === 'POST') {
      const input = await body(req);
      if (input?.acknowledged !== true)
        throw new BadRequest(
          'Confirm that anyone with the link can view these estimates.',
        );
      const result = transact(() => {
        const deal = readDeal(dealId, owner);
        if (
          deal.version !== input?.version ||
          deal.revisions.some((r) => r.draftVersion === deal.version)
        )
          return null;
        parsed(validatePublish, deal.draft);
        const number = (deal.revisions[0]?.number || 0) + 1;
        const token = secret();
        const now = Date.now();
        db.prepare(
          "UPDATE deal_revisions SET state='superseded' WHERE deal=? AND state='active'",
        ).run(dealId);
        db.prepare(
          "INSERT INTO deal_revisions (deal,number,draft_version,token_hash,payload,created,expires,state) VALUES(?,?,?,?,?,?,?,'active')",
        ).run(
          dealId,
          number,
          deal.version,
          sha(token),
          JSON.stringify(clientSnapshot(deal.draft)),
          now,
          now + planTtl,
        );
        return { token, deal: readDeal(dealId, owner) };
      });
      return result
        ? json(res, 201, result)
        : json(res, 409, {
            error:
              'This draft changed or was already shared. Reopen the deal before publishing.',
          });
    }
    if (action === 'reissue' && method === 'POST') {
      const input = await body(req);
      if (input?.acknowledged !== true)
        throw new BadRequest(
          'Confirm that anyone with the link can view these estimates.',
        );
      const result = transact(() => {
        const deal = readDeal(dealId, owner);
        const revision = deal.revisions[0];
        if (
          !revision ||
          deal.version !== revision.draftVersion ||
          revision.number !== input.number ||
          revision.linkGeneration !== input.linkGeneration
        )
          return null;
        const token = secret();
        db.prepare(
          `
          UPDATE deal_revisions SET token_hash=?, expires=?, state='active',
            link_generation=link_generation+1
          WHERE deal=? AND number=?
        `,
        ).run(sha(token), Date.now() + planTtl, dealId, revision.number);
        return { token, deal: readDeal(dealId, owner) };
      });
      return result
        ? json(res, 201, result)
        : json(res, 409, {
            error:
              'The draft or link changed. Reopen the deal to check the current version.',
          });
    }
    if (action === 'revoke' && method === 'POST') {
      const input = await body(req);
      if (
        !Number.isSafeInteger(input?.number) ||
        !Number.isSafeInteger(input?.linkGeneration)
      )
        throw new BadRequest('Select a plan version and link.');
      const changed = db
        .prepare(
          "UPDATE deal_revisions SET state='revoked', link_generation=link_generation+1 WHERE deal=? AND number=? AND link_generation=? AND state='active' AND expires>?",
        )
        .run(dealId, input.number, input.linkGeneration, Date.now());
      if (!changed.changes)
        return json(res, 409, {
          error:
            'That link is no longer active. Reopen the deal to check the current version.',
        });
      return json(res, 200, readDeal(dealId, owner));
    }
    return json(res, 405, { error: 'Method not allowed.' });
  };
}
