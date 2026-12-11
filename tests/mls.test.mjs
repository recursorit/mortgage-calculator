import assert from 'node:assert/strict';
import test from 'node:test';
import { makeMls } from '../server/mls.mjs';

const options = { dataset: 'licensed_dataset', accessToken: 'fixture-token' };
const record = {
  ListingId: 'AJ-321',
  StandardStatus: 'Active',
  PropertyType: 'Residential',
  ListPrice: 725000,
  InternetEntireListingDisplayYN: true,
  InternetAddressDisplayYN: true,
  UnparsedAddress: '12 Example Lane, Old Bridge, NJ 08857',
  TaxAnnualAmount: 8600,
  AssociationFee: 900,
  AssociationFeeFrequency: 'Quarterly',
  PrivateRemarks: 'not for clients',
  ShowingInstructions: 'not for clients',
};
const rows = (...value) => Response.json({ value });
const fixture = (...value) => makeMls(options, async () => rows(...value));

test('Bridge lookup uses server token, exact ID and minimal RESO fields; normalizes monthly HOA', async () => {
  const adapter = makeMls(options, async (url, request) => {
    assert.equal(
      url.origin + url.pathname,
      'https://api.bridgedataoutput.com/api/v2/OData/licensed_dataset/Property',
    );
    assert.equal(
      url.searchParams.get('$filter'),
      "ListingId eq 'AJ-321' and StandardStatus eq 'Active' and PropertyType eq 'Residential'",
    );
    assert.equal(url.searchParams.get('$top'), '2');
    assert.match(url.searchParams.get('$select'), /InternetAddressDisplayYN/);
    assert.doesNotMatch(
      url.searchParams.get('$select'),
      /PrivateRemarks|ShowingInstructions/,
    );
    assert.equal(url.searchParams.get('access_token'), null);
    assert.equal(request.headers.Authorization, 'Bearer fixture-token');
    assert.equal(request.method, 'GET');
    assert.equal(request.redirect, 'error');
    return rows(record);
  });
  const { fetchedAt, ...result } = await adapter.findListing(' AJ-321 ');
  assert.ok(Math.abs(fetchedAt - Date.now()) < 1000);
  assert.deepEqual(result, {
    listingId: 'AJ-321',
    address: '12 Example Lane, Old Bridge, NJ 08857',
    price: 725000,
    tax: 8600,
    hoa: 300,
    source: 'Bridge MLS',
  });
});

test('returns no result for ambiguous, hidden, insufficiently licensed, or nonactive listings', async () => {
  for (const value of [
    [],
    [record, record],
    [{ ...record, ListingId: 'other' }],
    [{ ...record, InternetEntireListingDisplayYN: false }],
    [{ ...record, InternetAddressDisplayYN: false }],
    [{ ...record, InternetEntireListingDisplayYN: undefined }],
    [{ ...record, InternetAddressDisplayYN: undefined }],
    [{ ...record, StandardStatus: 'Pending' }],
    [{ ...record, PropertyType: 'Residential Lease' }],
    [{ ...record, ListPrice: null }],
  ])
    assert.equal(await fixture(...value).findListing('AJ-321'), null);
  const paged = makeMls(options, async () =>
    Response.json({
      value: [record],
      '@odata.nextLink': 'https://example.test',
    }),
  );
  assert.equal(await paged.findListing('AJ-321'), null);
});

test('uses structured address if provided and preserves unknown amounts rather than substituting zero', async () => {
  const result = await fixture({
    ...record,
    UnparsedAddress: null,
    StreetNumber: '12',
    StreetName: 'Example',
    StreetSuffix: 'Lane',
    UnitNumber: '2',
    City: 'Old Bridge',
    StateOrProvince: 'NJ',
    PostalCode: '08857',
    TaxAnnualAmount: null,
    AssociationFeeFrequency: 'Other',
  }).findListing('AJ-321');
  assert.equal(result.address, '12 Example Lane #2, Old Bridge, NJ 08857');
  assert.equal(result.tax, null);
  assert.equal(result.hoa, null);
  assert.equal(
    (
      await fixture({
        ...record,
        AssociationFee: 0,
        AssociationFeeFrequency: null,
      }).findListing('AJ-321')
    ).hoa,
    0,
  );
});

test('invalid input and invalid configuration are rejected without provider calls', async () => {
  let calls = 0;
  const http = async () => {
    calls++;
    return rows(record);
  };
  const adapter = makeMls(options, http);
  for (const value of ['', 'AJ/321', 'AJ 321', 321])
    await assert.rejects(adapter.findListing(value), { status: 400 });
  assert.throws(
    () => makeMls({ ...options, dataset: '../unexpected' }, http),
    /Bridge MLS dataset/,
  );
  assert.throws(
    () => makeMls({ ...options, accessToken: 'invalid\nvalue' }, http),
    /server token/,
  );
  assert.equal(calls, 0);
});

test('provider failures fail closed and do not expose the upstream body or token', async () => {
  for (const [code, status] of [
    [401, 502],
    [403, 502],
    [429, 503],
    [500, 502],
  ]) {
    const adapter = makeMls(
      options,
      async () =>
        new Response('fixture-token upstream details', { status: code }),
    );
    await assert.rejects(
      adapter.findListing('AJ-321'),
      (e) => e.status === status && !e.message.includes('fixture-token'),
    );
  }
  const broken = makeMls(options, async () => {
    throw new Error('fixture-token');
  });
  await assert.rejects(
    broken.findListing('AJ-321'),
    (e) => e.status === 502 && !e.message.includes('fixture-token'),
  );
  const invalid = makeMls(options, async () => Response.json({ details: [] }));
  await assert.rejects(invalid.findListing('AJ-321'), { status: 502 });
});
