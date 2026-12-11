const apiBase = 'https://api.lofty.com/v1.0';
const maxLeadId = 9223372036854775807n;
const unconfirmed =
  'Lofty did not confirm the note. Check the lead activity before retrying.';

// IDs arrive as strings from the broker workspace. Never round them through Number.
export function parseLoftyLeadId(value) {
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d{0,18}$/.test(value) ||
    BigInt(value) > maxLeadId
  ) {
    throw new Error('Enter a valid Lofty lead ID.');
  }
  return value;
}

function readIds(json) {
  return JSON.parse(json, (key, value, context) =>
    (key === 'leadId' || key === 'noteId') && typeof value === 'number'
      ? context.source
      : value,
  );
}

export function makeLofty(apiKey, http = fetch) {
  const headers = {
    Authorization: 'token ' + apiKey,
    Accept: 'application/json',
  };

  async function request(path, options = {}) {
    const writing = options.method === 'POST';
    const fallback = writing
      ? unconfirmed
      : 'Lofty could not confirm the lead.';
    let response;
    try {
      response = await http(apiBase + path, {
        ...options,
        headers: { ...headers, ...options.headers },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new Error(fallback);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 404) {
        throw new Error(
          'This lead was not found or is not accessible in Lofty.',
        );
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error('The configured Lofty account does not have access.');
      }
      if (response.status === 429) {
        throw new Error('Lofty is rate-limiting requests. Try again later.');
      }
      throw new Error(fallback);
    }

    try {
      return readIds(await response.text());
    } catch {
      throw new Error(fallback);
    }
  }

  return {
    async contact(id) {
      const exactId = parseLoftyLeadId(id);
      const data = await request('/leads/' + exactId);
      const lead = data?.lead ?? data;
      if (lead?.leadId !== exactId)
        throw new Error('Lofty could not confirm the lead.');
      const name = [lead.firstName, lead.lastName]
        .filter((part) => typeof part === 'string')
        .map((part) => part.trim())
        .filter(Boolean)
        .join(' ')
        .slice(0, 120);
      return name || 'Lead #' + exactId;
    },
    async addReportNote(id, kind) {
      const exactId = parseLoftyLeadId(id);
      const label =
        kind === 'buyer'
          ? 'Buyer comparison'
          : kind === 'seller'
            ? 'Seller net sheet'
            : null;
      if (!label) throw new Error('Select a valid report.');
      const result = await request('/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: label + ' was prepared in the broker workspace.',
          // Lofty's JSON schema specifies an integer, not a quoted string.
          leadId: JSON.rawJSON(exactId),
          isPin: false,
        }),
      });
      if (
        typeof result?.noteId !== 'string' ||
        !/^[1-9]\d{0,18}$/.test(result.noteId) ||
        BigInt(result.noteId) > maxLeadId
      ) {
        throw new Error(unconfirmed);
      }
    },
  };
}
