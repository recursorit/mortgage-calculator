import test from 'node:test';
import assert from 'node:assert/strict';
import { makeLofty, parseLoftyLeadId } from '../server/lofty.mjs';

test('Lofty verifies an exact 64-bit lead id and records a minimal non-pinned note', async () => {
  const calls = [];
  const leadId = '9223372036854775807';
  const adapter = makeLofty('example-token', async (url, options) => {
    calls.push({ url, options });
    return new Response(
      options.method === 'POST'
        ? '{"noteId":9182736455463728190}'
        : '{"lead":{"leadId":' +
            leadId +
            ',"firstName":" Test ","lastName":"Buyer","emails":["private@example.test"]}}',
    );
  });
  assert.equal(await adapter.contact(leadId), 'Test Buyer');
  await adapter.addReportNote(leadId, 'buyer');
  assert.equal(calls[0].url, 'https://api.lofty.com/v1.0/leads/' + leadId);
  assert.equal(calls[1].url, 'https://api.lofty.com/v1.0/notes');
  assert.equal(calls[1].options.method, 'POST');
  assert.equal(calls[1].options.redirect, 'error');
  assert.equal(calls[1].options.headers.Authorization, 'token example-token');
  assert.equal(
    calls[1].options.body,
    '{"content":"Buyer comparison was prepared in the broker workspace.","leadId":' +
      leadId +
      ',"isPin":false}',
  );
});

test('Lofty rejects malformed or rounded ids before making an external request', async () => {
  const adapter = makeLofty('example-token', () =>
    assert.fail('unexpected fetch'),
  );
  for (const invalid of [
    1,
    '',
    '01',
    '0',
    '../1',
    '1e18',
    '9223372036854775808',
  ]) {
    assert.throws(() => parseLoftyLeadId(invalid), /valid Lofty lead ID/);
    await assert.rejects(() => adapter.contact(invalid), /valid Lofty lead ID/);
  }
  await assert.rejects(
    () => adapter.addReportNote('1', 'unexpected'),
    /valid report/,
  );
});

test('Lofty unexpectedly returning a different contact does not verify it', async () => {
  const adapter = makeLofty('example-token', () =>
    Response.json({ lead: { leadId: 500, firstName: 'Wrong contact' } }),
  );
  await assert.rejects(() => adapter.contact('501'), /could not confirm/);
});

test('Lofty failed and ambiguous writes are not retried or reported as saved', async () => {
  let calls = 0;
  const transportFailure = makeLofty('example-token', async () => {
    calls++;
    throw new Error('test transport failure');
  });
  await assert.rejects(
    () => transportFailure.addReportNote('12', 'seller'),
    /before retrying/,
  );
  assert.equal(calls, 1);
  const successWithoutNoteId = makeLofty('example-token', () =>
    Response.json({}),
  );
  await assert.rejects(
    () => successWithoutNoteId.addReportNote('12', 'seller'),
    /before retrying/,
  );
  const noAccess = makeLofty(
    'example-token',
    () => new Response('denied', { status: 403 }),
  );
  await assert.rejects(() => noAccess.contact('12'), /does not have access/);
});
