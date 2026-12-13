import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, scryptSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const credential = (password, byte) => {
  const salt = Buffer.alloc(16, byte);
  return (
    salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex')
  );
};
const password = 'synthetic-deal-account-password';
const changedPassword = 'different-synthetic-password';
const digest = (s) => createHash('sha256').update(s).digest('hex');
const sample = {
  title: 'Private deal reference',
  kind: 'linked',
  salePrice: 50_000_000,
  payoff: 30_000_000,
  saleCosts: 3_000_000,
  concessions: 1_000_000,
  saleStatus: 'confirmed',
  saleClose: '2027-02-01',
  proceedsDate: '2027-02-02',
  sameDayVerified: false,
  confirmedBy: 'Private verification source',
  funds: 7_000_000,
  reserve: 3_000_000,
  cashToClose: 11_000_000,
  purchaseClose: '2027-02-01',
};

async function install(t, { secure = false } = {}) {
  const net = createServer();
  net.listen(0, '127.0.0.1');
  await once(net, 'listening');
  const port = net.address().port;
  await new Promise((resolve) => net.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const origin = secure ? 'https://broker.example.test' : base;
  const dir = await mkdtemp(join(tmpdir(), 'deals-api-'));
  const path = join(dir, 'deals.sqlite');
  let child;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  async function start(pass = password, salt = 1, database = path) {
    child = spawn(process.execPath, ['server/index.mjs'], {
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        BROKER_ALLOW_HTTP: String(!secure),
        BROKER_PUBLIC_ORIGIN: origin,
        BROKER_PASSWORD: '',
        BROKER_DB_PATH: database,
        DEAL_ACCOUNTS_JSON: JSON.stringify({ alex: credential(pass, salt) }),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    function waitForLine(resolve) {
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('Broker server listening')) resolve();
      });
    }
    await Promise.race([
      new Promise(waitForLine),
      once(child, 'exit').then(() => {
        throw new Error(stderr || 'server exited');
      }),
    ]);
  }
  async function req(
    url,
    { method = 'GET', cookie, data, requestOrigin = origin } = {},
  ) {
    return fetch(base + '/api/' + url, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(method !== 'GET' ? { Origin: requestOrigin } : {}),
        ...(data ? { 'Content-Type': 'application/json' } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
  }
  async function login(current = password) {
    const res = await req('deals/login', {
      method: 'POST',
      data: { user: 'alex', password: current },
    });
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  }
  async function create(cookie, data = sample) {
    const res = await req('deals', { method: 'POST', cookie, data });
    assert.equal(res.status, 201);
    return await res.json();
  }
  return { start, stop, req, login, create, path, dir };
}

test(
  'publishing requires acknowledgment and is atomic under duplicate submissions',
  { timeout: 15000 },
  async (t) => {
    const { start, req, login, create } = await install(t);
    await start();
    const cookie = await login();
    const deal = await create(cookie);
    const destination = 'deals/' + deal.id + '/publish';
    assert.equal(
      (await req(destination, { method: 'POST', cookie, data: { version: 1 } }))
        .status,
      400,
    );
    assert.equal(
      (
        await req(destination, {
          method: 'POST',
          cookie,
          data: { version: 1, acknowledged: true },
          requestOrigin: 'https://other.example.test',
        })
      ).status,
      403,
    );
    const publish = () =>
      req(destination, {
        method: 'POST',
        cookie,
        data: { version: 1, acknowledged: true },
      });
    const results = await Promise.all([publish(), publish()]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const published = await results.find((r) => r.status === 201).json();
    assert.equal(published.deal.revisions.length, 1);
    const view = await req('deal-plans/' + published.token);
    assert.equal(view.status, 200);
    assert.equal(view.headers.get('cache-control'), 'no-store');
    assert.equal(view.headers.get('referrer-policy'), 'no-referrer');
    const plan = await view.json();
    assert.equal(plan.totals.closingGap, 4_000_000);
    assert.deepEqual(
      Object.keys(plan.inputs).sort(),
      [
        'cashToClose',
        'concessions',
        'funds',
        'kind',
        'payoff',
        'proceedsDate',
        'purchaseClose',
        'reserve',
        'saleClose',
        'saleCosts',
        'salePrice',
        'saleStatus',
        'sameDayVerified',
      ].sort(),
    );
  },
);

test(
  'replaced and revoked links stay invalid, including when a tab has stale link state',
  { timeout: 15000 },
  async (t) => {
    const { start, req, login, create } = await install(t);
    await start();
    const cookie = await login();
    const { id } = await create(cookie);
    const mutate = (action, data) =>
      req('deals/' + id + '/' + action, { method: 'POST', cookie, data });
    const first = await (
      await mutate('publish', { version: 1, acknowledged: true })
    ).json();
    const old = { number: 1, linkGeneration: 1, acknowledged: true };
    const replacement = await mutate('reissue', old);
    assert.equal(replacement.status, 201);
    const next = await replacement.json();
    assert.equal((await req('deal-plans/' + first.token)).status, 404);
    assert.equal((await mutate('reissue', old)).status, 409);
    assert.equal((await mutate('revoke', old)).status, 409);
    const view = await (await req('deal-plans/' + next.token)).json();
    assert.equal(view.number, 1);
    assert.equal(view.totals.closingGap, 4_000_000);
    const current = { ...old, linkGeneration: 2 };
    assert.equal((await mutate('revoke', current)).status, 200);
    assert.equal((await mutate('reissue', current)).status, 409);
    assert.equal((await req('deal-plans/' + next.token)).status, 404);
  },
);

test(
  'a confirmed plan rejects changed closing inputs without renewed verification',
  { timeout: 15000 },
  async (t) => {
    const { start, req, login, create } = await install(t);
    await start();
    const cookie = await login();
    const deal = await create(cookie);
    const path = 'deals/' + deal.id;
    const draft = { ...sample, purchaseClose: '2027-02-03' };
    const edit = (data) => req(path, { method: 'PUT', cookie, data });
    assert.equal((await edit({ version: 1, draft })).status, 409);
    const unchanged = await (await req(path, { cookie })).json();
    assert.equal(unchanged.draft.purchaseClose, sample.purchaseClose);
    assert.equal(unchanged.version, 1);
    const saved = await edit({ version: 1, draft, reconfirmed: true });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).version, 2);
  },
);

test(
  'restarts and old-schema migration preserve deals and expiry but invalidate old credentials',
  { timeout: 15000 },
  async (t) => {
    const { start, stop, req, login, create, path } = await install(t);
    await start();
    const previous = await login();
    const deal = await create(previous);
    const published = await (
      await req('deals/' + deal.id + '/publish', {
        method: 'POST',
        cookie: previous,
        data: { version: 1, acknowledged: true },
      })
    ).json();
    await stop();
    const database = new DatabaseSync(path);
    database.exec(
      'ALTER TABLE deal_sessions DROP COLUMN credential_version; ALTER TABLE deal_revisions DROP COLUMN link_generation',
    );
    database.close();
    await start();
    assert.equal(
      (await req('deals/' + deal.id, { cookie: previous })).status,
      401,
    );
    const beforeRotation = await login();
    assert.equal((await req('deal-plans/' + published.token)).status, 200);
    assert.equal(
      (await (await req('deals/' + deal.id, { cookie: beforeRotation })).json())
        .revisions[0].linkGeneration,
      1,
    );
    await stop();
    const expired = new DatabaseSync(path);
    expired
      .prepare('UPDATE deal_revisions SET expires=? WHERE token_hash=?')
      .run(Date.now() - 1000, digest(published.token));
    expired.close();
    await start(changedPassword, 2);
    assert.equal(
      (await req('deals/' + deal.id, { cookie: beforeRotation })).status,
      401,
    );
    assert.equal(
      (
        await req('deals/login', {
          method: 'POST',
          data: { user: 'alex', password },
        })
      ).status,
      401,
    );
    const afterRotation = await login(changedPassword);
    const restored = await (
      await req('deals/' + deal.id, { cookie: afterRotation })
    ).json();
    assert.equal(restored.draft.title, sample.title);
    assert.equal(restored.revisions[0].state, 'expired');
    assert.equal((await req('deal-plans/' + published.token)).status, 404);
  },
);

test(
  'online backup can restore named-account data without carrying active client links forward',
  { timeout: 15000 },
  async (t) => {
    const { start, stop, req, login, create, path, dir } = await install(t);
    await start();
    const cookie = await login();
    const deal = await create(cookie);
    const published = await (
      await req('deals/' + deal.id + '/publish', {
        method: 'POST',
        cookie,
        data: { version: 1, acknowledged: true },
      })
    ).json();
    const recovery = join(dir, 'rehearsal.sqlite');
    const source = new DatabaseSync(path, { readOnly: true });
    try {
      await backup(source, recovery);
    } finally {
      source.close();
    }
    await stop();
    const copy = new DatabaseSync(recovery);
    // Reconciliation on the isolated copy before it can accept traffic.
    copy.exec(
      "BEGIN; DELETE FROM deal_sessions; UPDATE deal_revisions SET state='revoked', link_generation=link_generation+1 WHERE state='active'; COMMIT",
    );
    copy.close();
    await start(password, 1, recovery);
    assert.equal((await req('deal-plans/' + published.token)).status, 404);
    assert.equal((await req('deals/' + deal.id, { cookie })).status, 401);
    const recovered = await (
      await req('deals/' + deal.id, { cookie: await login() })
    ).json();
    assert.deepEqual(recovered.draft, sample);
    assert.equal(recovered.revisions[0].state, 'revoked');
  },
);

test(
  'HTTPS deployment settings issue a secure named-account cookie and leave the legacy API disabled',
  { timeout: 15000 },
  async (t) => {
    const { start, req } = await install(t, { secure: true });
    await start();
    const auth = await req('deals/login', {
      method: 'POST',
      data: { user: 'alex', password },
    });
    assert.equal(auth.status, 200);
    assert.match(
      auth.headers.get('set-cookie'),
      /^__Host-deal_session=.*; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800; Secure$/,
    );
    assert.equal((await req('broker/session')).status, 404);
  },
);
