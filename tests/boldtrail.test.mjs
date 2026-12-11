import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBoldTrail } from '../server/boldtrail.mjs';

test('BoldTrail resolves one existing contact by ID and logs only minimal metadata', async () => {
  const calls = [];
  const adapter = makeBoldTrail('fixture-only-token', async (url, options) => {
    calls.push({ url, options });
    return options.method === 'PUT'
      ? Response.json({ id: 850 }, { status: 200 })
      : Response.json({
          data: {
            id: 789,
            first_name: 'Example',
            last_name: 'Contact',
            email: 'private@example.test',
            phone: '555-0100',
          },
        });
  });
  assert.equal(await adapter.contact(789), 'Example Contact');
  await adapter.addReportNote(789, 'seller');
  assert.deepEqual(
    calls.map(({ url, options }) => [url, options.method ?? 'GET']),
    [
      ['https://api.kvcore.com/v2/public/contact/789', 'GET'],
      ['https://api.kvcore.com/v2/public/contact/789/action/note', 'PUT'],
    ],
  );
  const [, { options }] = calls;
  assert.equal(options.headers.Authorization, 'Bearer fixture-only-token');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(JSON.parse(options.body), {
    title: 'Seller net sheet prepared',
    details: 'Seller net sheet was prepared in the broker workspace.',
    pin_note: false,
  });
});

test('BoldTrail does not confirm a mismatched contact or access-denied response', async () => {
  const mismatched = makeBoldTrail('fake', async () =>
    Response.json({ id: 999, name: 'Wrong Contact' }),
  );
  await assert.rejects(() => mismatched.contact(789), /did not verify/);
  const denied = makeBoldTrail('fake', async () =>
    Response.json({ message: 'Provider-only detail' }, { status: 403 }),
  );
  await assert.rejects(
    () => denied.contact(789),
    new Error('The configured BoldTrail account does not have access.'),
  );
});

test('BoldTrail validates IDs and reports and never retries an unconfirmed write', async () => {
  let calls = 0;
  const adapter = makeBoldTrail('fake', async () => {
    calls++;
    throw new Error('Network timeout');
  });
  await assert.rejects(() => adapter.contact('12/notes'), /valid BoldTrail/);
  await assert.rejects(
    () => adapter.addReportNote(12, 'unknown'),
    /Select a buyer/,
  );
  assert.equal(calls, 0);
  await assert.rejects(
    () => adapter.addReportNote(12, 'buyer'),
    /timeline before retrying/,
  );
  assert.equal(calls, 1);
});
