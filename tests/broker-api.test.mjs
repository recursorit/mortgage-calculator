import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fixture = () => {
  const home = {
    label: 'Maple Street',
    price: 500000,
    downPercent: 20,
    rate: 6,
    years: 30,
    tax: 6000,
    insurance: 1200,
    pmi: 0,
    hoa: 0,
    fees: 9000,
    prepaids: 1500,
    credits: 500,
    deposit: 5000,
  };
  return {
    kind: 'buyer',
    branding: {
      brokerage: 'Example Realty',
      agent: 'Example Agent',
      email: 'agent@example.test',
    },
    scenarios: [home, { ...home, label: 'Cedar Street' }],
  };
};

test(
  'broker login, public report snapshot, restart, revocation and logout',
  { timeout: 15000 },
  async (t) => {
    const portFinder = createServer();
    portFinder.listen(0, '127.0.0.1');
    await once(portFinder, 'listening');
    const { port } = portFinder.address();
    await new Promise((resolve) => portFinder.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    const dir = await mkdtemp(join(tmpdir(), 'broker-test-'));
    const password = 'Example-test-only-strong-key';
    let child;
    async function stop() {
      if (child?.exitCode === null) {
        const closed = once(child, 'exit');
        child.kill();
        await closed;
      }
    }
    t.after(async () => {
      await stop();
      await rm(dir, { recursive: true, force: true });
    });
    async function start() {
      child = spawn(process.execPath, ['server/index.mjs'], {
        env: {
          ...process.env,
          HOST: '127.0.0.1',
          PORT: String(port),
          BROKER_ALLOW_HTTP: 'true',
          BROKER_PUBLIC_ORIGIN: origin,
          BROKER_PASSWORD: password,
          BROKER_DB_PATH: join(dir, 'broker.sqlite'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      await Promise.race([
        once(child.stdout, 'data'),
        once(child, 'exit').then(([code]) => {
          throw new Error('Server exited: ' + code);
        }),
      ]);
    }
    const req = (path, method = 'GET', value, cookie, source = origin) =>
      fetch(origin + '/api' + path, {
        method,
        headers: {
          ...(method !== 'GET' ? { origin: source } : {}),
          ...(value !== undefined
            ? { 'Content-Type': 'application/json' }
            : {}),
          ...(cookie ? { cookie } : {}),
        },
        body: value === undefined ? undefined : JSON.stringify(value),
      });
    await start();
    assert.equal((await req('/reports')).status, 401);
    assert.equal((await req('/reports', 'POST', fixture())).status, 401);
    assert.equal(
      (
        await req(
          '/broker/login',
          'POST',
          { password },
          undefined,
          'https://unrelated.example',
        )
      ).status,
      403,
    );
    assert.equal(
      (await req('/broker/login', 'POST', { password: 'incorrect' })).status,
      401,
    );
    const login = await req('/broker/login', 'POST', { password });
    assert.equal(login.status, 200);
    assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await req('/reports', 'POST', {}, cookie)).status, 400);
    const created = await req('/reports', 'POST', fixture(), cookie);
    assert.equal(created.status, 201);
    const { token } = await created.json();
    assert.match(token, /^[\w-]{43}$/);
    const publicReport = await req('/reports/' + token);
    assert.equal(publicReport.headers.get('cache-control'), 'no-store');
    assert.equal(
      (await publicReport.json()).report.scenarios[0].label,
      'Maple Street',
    );
    assert.equal((await req('/reports/' + token, 'DELETE')).status, 401);
    assert.equal(
      (await (await req('/reports', 'GET', undefined, cookie)).json()).reports
        .length,
      1,
    );
    await stop();
    await start();
    assert.equal((await req('/reports/' + token)).status, 200);
    assert.equal(
      (await req('/reports/' + token, 'DELETE', undefined, cookie)).status,
      200,
    );
    assert.equal((await req('/reports/' + token)).status, 404);
    assert.equal(
      (await req('/broker/logout', 'POST', undefined, cookie)).status,
      200,
    );
    assert.equal((await req('/reports', 'GET', undefined, cookie)).status, 401);
  },
);
