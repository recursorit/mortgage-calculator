// Bridge RESO Web API: configure an approved, IDX-only dataset and a
// server-side token scoped to it. A token alone is not a license to republish.
// https://bridgedataoutput.com/docs/explore
const bridge = 'https://api.bridgedataoutput.com/api/v2/OData/';
const fields = [
  'ListingId',
  'ListPrice',
  'StandardStatus',
  'PropertyType',
  'InternetEntireListingDisplayYN',
  'InternetAddressDisplayYN',
  'UnparsedAddress',
  'StreetNumber',
  'StreetDirPrefix',
  'StreetName',
  'StreetSuffix',
  'StreetDirSuffix',
  'UnitNumber',
  'City',
  'StateOrProvince',
  'PostalCode',
  'TaxAnnualAmount',
  'AssociationFee',
  'AssociationFeeFrequency',
];

export class MlsError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'MlsError';
    this.status = status;
  }
}

const clean = (value) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const amount = (value) =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 100_000_000
    ? value
    : null;

function monthlyAssociation(fee, frequency) {
  const value = amount(fee);
  if (value === null) return null;
  if (value === 0) return 0;
  const months = new Map([
    ['monthly', 1],
    ['quarterly', 3],
    ['semi-annually', 6],
    ['annually', 12],
  ]).get(clean(frequency).toLowerCase());
  return months ? Math.round((value / months) * 100) / 100 : null;
}

function normalize(row, listingId) {
  if (
    !row ||
    row.ListingId !== listingId ||
    row.StandardStatus !== 'Active' ||
    row.PropertyType !== 'Residential' ||
    row.InternetEntireListingDisplayYN !== true ||
    row.InternetAddressDisplayYN !== true
  )
    return null;
  const price = amount(row.ListPrice);
  if (price === null || price === 0) return null;
  const street = [
    row.StreetNumber,
    row.StreetDirPrefix,
    row.StreetName,
    row.StreetSuffix,
    row.StreetDirSuffix,
  ]
    .map(clean)
    .filter(Boolean)
    .join(' ');
  const unit = clean(row.UnitNumber);
  const city = clean(row.City);
  const state = [row.StateOrProvince, row.PostalCode]
    .map(clean)
    .filter(Boolean)
    .join(' ');
  const formatted =
    street &&
    [street + (unit ? ' #' + unit : ''), city, state]
      .filter(Boolean)
      .join(', ');
  const address = clean(row.UnparsedAddress) || formatted;
  if (!address || address.length > 100) return null;
  return {
    listingId,
    address,
    price,
    tax: amount(row.TaxAnnualAmount),
    hoa: monthlyAssociation(row.AssociationFee, row.AssociationFeeFrequency),
    source: 'Bridge MLS',
    fetchedAt: Date.now(),
  };
}

export function makeMls({ dataset, accessToken }, http = fetch) {
  if (
    typeof dataset !== 'string' ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(dataset) ||
    typeof accessToken !== 'string' ||
    !/^[\x21-\x7E]+$/.test(accessToken)
  ) {
    throw new Error(
      'Configure a valid Bridge MLS dataset ID and server token.',
    );
  }
  return {
    async findListing(input) {
      const listingId = typeof input === 'string' ? input.trim() : '';
      if (!/^[A-Za-z0-9_-]{1,60}$/.test(listingId))
        throw new MlsError('Enter a valid MLS listing ID.', 400);
      const url = new URL(dataset + '/Property', bridge);
      url.searchParams.set(
        '$filter',
        `ListingId eq '${listingId}' and StandardStatus eq 'Active' and PropertyType eq 'Residential'`,
      );
      url.searchParams.set('$select', fields.join(','));
      url.searchParams.set('$top', '2');
      let response;
      try {
        response = await http(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: 'Bearer ' + accessToken,
          },
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
      } catch {
        throw new MlsError(
          'The MLS lookup is unavailable. Try again later or enter the property manually.',
          502,
        );
      }
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new MlsError(
            'The configured MLS account does not have access to this dataset.',
            502,
          );
        }
        if (response.status === 429)
          throw new MlsError(
            'The MLS rate limit was reached. Try again later.',
            503,
          );
        throw new MlsError(
          'The MLS dataset did not accept the lookup. Verify the dataset and available fields.',
          502,
        );
      }
      let result;
      try {
        result = await response.json();
      } catch {
        throw new MlsError('The MLS returned an unreadable response.', 502);
      }
      if (!Array.isArray(result?.value))
        throw new MlsError('The MLS returned an unexpected response.', 502);
      if (result.value.length !== 1 || result['@odata.nextLink']) return null;
      return normalize(result.value[0], listingId);
    },
  };
}
