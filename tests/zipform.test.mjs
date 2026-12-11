import test from 'node:test';
import assert from 'node:assert/strict';
import { makeZipForm, maxZipFormPdfBytes } from '../server/zipform.mjs';

const id = 'e1d3307e-0db3-4e7a-b274-c1b26de30614';
const pdf = Buffer.from('%PDF-1.4\nmock report\n%%EOF\n');
const config = { sharedKey: 'fake-shared-key', contextId: 'fake-context' };

test('zipForm stages lookups and returns confirmation metadata only', async () => {
  let captured;
  const adapter = makeZipForm(config, async (...args) => {
    captured = args;
    return Response.json({
      id: id.toUpperCase(),
      name: 'Synthetic transaction',
      propertyAddress: '1 Test Way',
      status: 'active',
      ownerName: 'Not needed',
      buyer: 'Not needed',
      seller: 'Not needed',
    });
  });
  assert.deepEqual(await adapter.getTransaction(id), {
    id,
    name: 'Synthetic transaction',
    propertyAddress: '1 Test Way',
    status: 'active',
  });
  const [url, options] = captured;
  assert.equal(url, 'https://api.pre.zipformplus.com/api/transactions/' + id);
  assert.equal(options.headers['X-Auth-SharedKey'], 'fake-shared-key');
  assert.equal(options.headers['X-Auth-ContextId'], 'fake-context');
  assert.equal(options.redirect, 'error');
});

test('zipForm sends PDF bytes and an encoded description with no credentials in the URL', async () => {
  let captured;
  const adapter = makeZipForm(
    {
      sharedKey: 'fake-shared-key',
      externalId: 'fake-external-id',
      environment: 'production',
    },
    async (...args) => {
      captured = args;
      return new Response(null, { status: 201 });
    },
  );
  assert.deepEqual(
    await adapter.uploadPdf({
      transactionId: id,
      filename: 'Buyer & seller.pdf',
      description: 'Planning estimate only.',
      pdf,
    }),
    { uploaded: true },
  );
  const [url, options] = captured;
  const resource = new URL(url);
  assert.equal(resource.host, 'ws.zipformplus.com');
  assert.equal(
    resource.pathname,
    '/api/transactions/' + id + '/documents/file',
  );
  assert.deepEqual(
    [...resource.searchParams],
    [
      ['Name', 'Buyer & seller.pdf'],
      ['Description', 'Planning estimate only.'],
    ],
  );
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['Content-Type'], 'application/pdf');
  assert.equal(options.headers['X-Auth-ExternalId'], 'fake-external-id');
  assert.equal(options.headers['X-Auth-ContextId'], undefined);
  assert.equal(options.body, pdf);
});

test('zipForm rejects invalid destinations and invalid PDF bytes before networking', async () => {
  const adapter = makeZipForm(config, async () =>
    assert.fail('Unexpected network call.'),
  );
  const input = {
    transactionId: id,
    filename: 'report.pdf',
    description: 'Estimate',
    pdf,
  };
  await assert.rejects(
    () => adapter.getTransaction('../other'),
    /valid zipForm transaction GUID/,
  );
  await assert.rejects(
    () => adapter.uploadPdf({ ...input, filename: '../report.pdf' }),
    /without a path/,
  );
  await assert.rejects(
    () => adapter.uploadPdf({ ...input, pdf: Buffer.from('no PDF') }),
    /no larger than 5 MiB/,
  );
  const oversized = Buffer.alloc(maxZipFormPdfBytes + 1);
  pdf.copy(oversized);
  await assert.rejects(
    () => adapter.uploadPdf({ ...input, pdf: oversized }),
    /no larger than 5 MiB/,
  );
  assert.throws(
    () => makeZipForm({ ...config, externalId: 'also set' }),
    /exactly one/,
  );
  assert.throws(
    () => makeZipForm({ ...config, environment: '__proto__' }),
    /must be staging or production/,
  );
});

test('zipForm stops on mismatch or an unconfirmed write and does not auto-retry', async () => {
  let attempts = 0;
  const adapter = makeZipForm(config, async (_url, { method }) => {
    attempts++;
    return method === 'POST'
      ? new Response('sensitive vendor response', { status: 503 })
      : Response.json({ id: 'different', name: 'Another transaction' });
  });
  await assert.rejects(
    () => adapter.getTransaction(id),
    /did not confirm the selected transaction/,
  );
  await assert.rejects(
    () =>
      adapter.uploadPdf({
        transactionId: id,
        filename: 'report.pdf',
        description: 'Estimate',
        pdf,
      }),
    /Check the transaction for the document before retrying/,
  );
  assert.equal(attempts, 2);
});
