// Preloaded only in the Playwright fixture server. No request leaves the process.
import assert from 'node:assert/strict';

function minimal(body) {
  assert.doesNotMatch(
    body,
    /Example Realty|Maple Street|Agency Report|api\/reports|#\/report|\$|725000/,
  );
  assert.match(body, /prepared/);
}
globalThis.fetch = async (raw, options = {}) => {
  const url = new URL(raw);
  const method = options.method ?? 'GET';
  if (url.hostname === 'api.bridgedataoutput.com') {
    assert.equal(options.headers.Authorization, 'Bearer fixture-bridge');
    assert.match(url.searchParams.get('$filter'), /ListingId eq 'AJ-321'/);
    return Response.json({
      value: [
        {
          ListingId: 'AJ-321',
          StandardStatus: 'Active',
          PropertyType: 'Residential',
          InternetEntireListingDisplayYN: true,
          InternetAddressDisplayYN: true,
          ListPrice: 725000,
          UnparsedAddress: '12 Example Lane, Old Bridge, NJ',
          TaxAnnualAmount: 8600,
          AssociationFee: 900,
          AssociationFeeFrequency: 'Quarterly',
        },
      ],
    });
  }
  if (url.hostname === 'api.followupboss.com') {
    assert.equal(
      options.headers.Authorization,
      'Basic ' + Buffer.from('fixture-fub:').toString('base64'),
    );
    if (method === 'GET' && url.pathname === '/v1/people/42')
      return Response.json({ id: 42, name: 'Follow Up Contact' });
    assert.equal(url.pathname, '/v1/notes');
    assert.equal(JSON.parse(options.body).personId, 42);
    minimal(options.body);
    return Response.json({ id: 9001 });
  }
  if (url.hostname === 'api.kvcore.com') {
    assert.equal(options.headers.Authorization, 'Bearer fixture-bold');
    if (method === 'GET' && url.pathname === '/v2/public/contact/789')
      return Response.json({
        data: { id: 789, first_name: 'BoldTrail', last_name: 'Contact' },
      });
    assert.equal(method, 'PUT');
    assert.equal(url.pathname, '/v2/public/contact/789/action/note');
    minimal(options.body);
    return Response.json({ id: 850 });
  }
  if (url.hostname === 'api.lofty.com') {
    assert.equal(options.headers.Authorization, 'token fixture-lofty');
    if (method === 'GET' && url.pathname === '/v1.0/leads/9223372036854775807')
      return new Response(
        '{"lead":{"leadId":9223372036854775807,"firstName":"Lofty","lastName":"Contact"}}',
      );
    assert.equal(url.pathname, '/v1.0/notes');
    assert.match(options.body, /9223372036854775807/);
    minimal(options.body);
    return new Response('{"noteId":12}');
  }
  if (url.hostname === 'api.pre.zipformplus.com') {
    const id = 'e1d3307e-0db3-4e7a-b274-c1b26de30614';
    assert.equal(options.headers['X-Auth-SharedKey'], 'fixture-zip');
    if (method === 'GET' && url.pathname === '/api/transactions/' + id)
      return Response.json({
        id,
        name: 'Example transaction',
        propertyAddress: '12 Example Lane',
        status: 'active',
      });
    assert.equal(url.pathname, '/api/transactions/' + id + '/documents/file');
    assert.equal(url.searchParams.get('Name'), 'buyer-comparison.pdf');
    assert.equal(Buffer.from(options.body.subarray(0, 5)).toString(), '%PDF-');
    assert.ok(options.body.length > 1000);
    return new Response(null, { status: 201 });
  }
  throw new Error('Unexpected outbound request to a non-fixture service.');
};
