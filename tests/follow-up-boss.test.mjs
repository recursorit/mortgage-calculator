import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFollowUpBoss } from '../server/follow-up-boss.mjs';

test('Follow Up Boss adapter confirms existing contact then posts minimal note metadata', async () => {
  const calls = [];
  const adapter = makeFollowUpBoss('fake-api-key', async (url, options) => {
    calls.push({ url, options });
    return Response.json({ id: 42, name: 'Example Contact' });
  });
  assert.equal(await adapter.contact(42), 'Example Contact');
  await adapter.addReportNote(42, 'buyer');
  assert.equal(calls[0].url, 'https://api.followupboss.com/v1/people/42');
  assert.equal(calls[1].url, 'https://api.followupboss.com/v1/notes');
  assert.equal(
    calls[1].options.headers.Authorization,
    'Basic ' + Buffer.from('fake-api-key:').toString('base64'),
  );
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    personId: 42,
    subject: 'Buyer comparison prepared',
    body: 'Buyer comparison was prepared in the broker workspace.',
    isHtml: false,
  });
});

test('failed note writes are not retried automatically', async () => {
  let calls = 0;
  const adapter = makeFollowUpBoss('fake', async () => {
    calls++;
    throw new Error('timeout');
  });
  await assert.rejects(
    () => adapter.addReportNote(2, 'seller'),
    /before retrying/,
  );
  assert.equal(calls, 1);
});
