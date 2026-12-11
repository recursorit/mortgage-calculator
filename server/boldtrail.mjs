const base = 'https://api.kvcore.com/v2/public';

const idPattern = /^[1-9]\d{0,15}$/;

function requireContactId(id) {
  if (
    !['string', 'number'].includes(typeof id) ||
    !idPattern.test(String(id)) ||
    !Number.isSafeInteger(Number(id))
  ) {
    throw new Error('Enter a valid BoldTrail contact ID.');
  }
  return String(id);
}

export function makeBoldTrail(apiToken, http = fetch) {
  const headers = {
    Accept: 'application/json',
    Authorization: 'Bearer ' + apiToken,
    'Content-Type': 'application/json; charset=utf-8',
  };

  async function request(path, options = {}) {
    const isWrite = options.method === 'PUT';
    const unconfirmed = isWrite
      ? 'BoldTrail did not confirm the note. Check the contact timeline before retrying.'
      : 'BoldTrail did not confirm the contact lookup. Try again.';
    let response;
    try {
      response = await http(base + path, {
        ...options,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new Error(unconfirmed);
    }

    if (response.status === 200 || (isWrite && response.status === 201)) {
      return response;
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('The configured BoldTrail account does not have access.');
    }
    if (response.status === 404) {
      throw new Error('Contact not found or not accessible in BoldTrail.');
    }
    throw new Error(unconfirmed);
  }

  return {
    async contact(id) {
      const expectedId = requireContactId(id);
      const response = await request('/contact/' + expectedId);
      let body;
      try {
        body = await response.json();
      } catch {
        throw new Error('BoldTrail returned an unreadable contact response.');
      }
      const record = body?.data ?? body;
      const name =
        typeof record?.name === 'string'
          ? record.name.trim()
          : [record?.first_name, record?.last_name]
              .filter((part) => typeof part === 'string' && part.trim())
              .map((part) => part.trim())
              .join(' ');
      if (!name || (record?.id != null && String(record.id) !== expectedId)) {
        throw new Error('BoldTrail did not verify the specified contact.');
      }
      return name.slice(0, 160);
    },

    async addReportNote(id, kind) {
      const contactId = requireContactId(id);
      if (kind !== 'buyer' && kind !== 'seller') {
        throw new Error('Select a buyer comparison or seller net sheet.');
      }
      const label = kind === 'buyer' ? 'Buyer comparison' : 'Seller net sheet';
      const response = await request('/contact/' + contactId + '/action/note', {
        method: 'PUT',
        body: JSON.stringify({
          title: label + ' prepared',
          details: label + ' was prepared in the broker workspace.',
          pin_note: false,
        }),
      });
      // The CRM may return note details. They are not needed in this app.
      await response.body?.cancel().catch(() => {});
    },
  };
}
