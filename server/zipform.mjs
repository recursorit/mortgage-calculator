const servers = Object.freeze({
  staging: 'https://api.pre.zipformplus.com/api',
  production: 'https://ws.zipformplus.com/api',
});
export const maxZipFormPdfBytes = 5 * 1024 * 1024;
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const documentSignature = Buffer.from('%PDF-');

function transactionPath(id) {
  if (typeof id !== 'string' || !guid.test(id)) {
    throw new Error('Enter a valid zipForm transaction GUID.');
  }
  return '/transactions/' + id.toLowerCase();
}

function field(value, max) {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  if (
    !cleaned ||
    cleaned.length > max ||
    /[\u0000-\u001f\u007f]/.test(cleaned)
  ) {
    throw new Error('Enter a valid zipForm document name and description.');
  }
  return cleaned;
}

function providerText(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

export function makeZipForm(
  { sharedKey, contextId, externalId, environment = 'staging' },
  http = fetch,
) {
  if (!Object.hasOwn(servers, environment)) {
    throw new Error('ZIPFORM_ENVIRONMENT must be staging or production.');
  }
  if (!sharedKey || Boolean(contextId) === Boolean(externalId)) {
    throw new Error(
      'zipForm requires a shared key and exactly one authorized context or external ID.',
    );
  }
  const headers = {
    'X-Auth-SharedKey': sharedKey,
    ...(contextId
      ? { 'X-Auth-ContextId': contextId }
      : { 'X-Auth-ExternalId': externalId }),
  };

  async function request(path, expectedStatus, init = {}) {
    const writing = init.method === 'POST';
    let response;
    try {
      response = await http(servers[environment] + path, {
        ...init,
        headers: { ...headers, ...init.headers },
        redirect: 'error',
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new Error(
        writing
          ? 'zipForm did not confirm the upload. Check the transaction for the document before retrying.'
          : 'zipForm did not respond to the transaction lookup.',
      );
    }
    if (response.status === expectedStatus) return response;
    if (response.status === 401 || response.status === 403) {
      throw new Error('zipForm did not authorize this request.');
    }
    if (response.status === 404) {
      throw new Error(
        'The zipForm transaction is unavailable or not accessible to this account.',
      );
    }
    if (response.status === 415)
      throw new Error('zipForm rejected the PDF document format.');
    throw new Error(
      writing
        ? 'zipForm did not confirm the upload. Check the transaction for the document before retrying.'
        : 'zipForm returned an unexpected response to the transaction lookup.',
    );
  }

  return {
    async getTransaction(id) {
      const response = await request(transactionPath(id), 200, {
        headers: { Accept: 'application/json' },
      });
      let data;
      try {
        data = await response.json();
      } catch {
        throw new Error('zipForm returned invalid transaction metadata.');
      }
      const name = providerText(data?.name, 160);
      const propertyAddress = providerText(data?.propertyAddress, 240);
      if (
        typeof data?.id !== 'string' ||
        data.id.toLowerCase() !== id.toLowerCase() ||
        (!name && !propertyAddress)
      ) {
        throw new Error('zipForm did not confirm the selected transaction.');
      }
      return {
        id: id.toLowerCase(),
        name: name || propertyAddress,
        propertyAddress,
        status: providerText(data.status, 32),
      };
    },

    async uploadPdf({ transactionId, filename, description, pdf }) {
      const path = transactionPath(transactionId);
      const name = field(filename, 120);
      const summary = field(description, 250);
      if (!/\.pdf$/i.test(name) || /[\\/]/.test(name)) {
        throw new Error('Enter a PDF filename without a path.');
      }
      if (
        !(pdf instanceof Uint8Array) ||
        pdf.length > maxZipFormPdfBytes ||
        !Buffer.from(pdf.subarray(0, documentSignature.length)).equals(
          documentSignature,
        )
      ) {
        throw new Error('Select a PDF document no larger than 5 MiB.');
      }
      const query = new URLSearchParams({ Name: name, Description: summary });
      await request(path + '/documents/file?' + query, 201, {
        method: 'POST',
        headers: { 'Content-Type': 'application/pdf' },
        body: pdf,
      });
      return { uploaded: true };
    },
  };
}
