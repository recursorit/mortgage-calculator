const base = 'https://api.followupboss.com/v1';

export function makeFollowUpBoss(apiKey, http = fetch) {
  const headers = {
    Authorization: 'Basic ' + Buffer.from(apiKey + ':').toString('base64'),
    Accept: 'application/json',
  };
  const request = async (path, options = {}) => {
    let response;
    try {
      response = await http(base + path, {
        ...options,
        headers: { ...headers, ...options.headers },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new Error(
        'Follow Up Boss did not confirm the request. Check the contact activity before retrying any note.',
      );
    }
    if (!response.ok) {
      if (response.status === 404)
        throw new Error(
          'Contact not found or not accessible to this Follow Up Boss account.',
        );
      if (response.status === 401 || response.status === 403)
        throw new Error(
          'The configured Follow Up Boss account does not have access.',
        );
      throw new Error(
        'Follow Up Boss did not confirm the request. Check the contact activity before retrying any note.',
      );
    }
    return response;
  };
  return {
    async contact(id) {
      const { id: returnedId, name } = await (
        await request('/people/' + id)
      ).json();
      if (returnedId !== id)
        throw new Error('Follow Up Boss did not confirm the selected contact.');
      return typeof name === 'string' && name.trim() ? name : 'Contact #' + id;
    },
    async addReportNote(id, kind) {
      const label = kind === 'buyer' ? 'Buyer comparison' : 'Seller net sheet';
      await request('/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personId: id,
          subject: label + ' prepared',
          body: label + ' was prepared in the broker workspace.',
          isHtml: false,
        }),
      });
    },
  };
}
