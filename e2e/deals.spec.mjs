import { expect, test } from '@playwright/test';

async function signIn(page) {
  await page.goto('/#/broker');
  await page.getByLabel('Username').fill('alex');
  await page.getByLabel('Password').fill('Fake-playwright-alex-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your deals' })).toBeVisible();
}

test('a broker revises a linked deal; old client links never reveal the new version', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  await page.getByRole('button', { name: 'New deal' }).click();
  const inputs = {
    'Private deal nickname': 'Private Maple Street',
    'Sale price': '500000',
    'Loan payoff': '300000',
    'Selling costs': '30000',
    'Seller concessions': '10000',
    'Sale closing date': '2027-01-10',
    'Sale funds availability date': '2027-01-12',
    'Cash currently available': '70000',
    'Target cash reserve': '30000',
    'Purchase cash to close': '110000',
    'Purchase closing date': '2027-01-11',
  };
  for (const [label, value] of Object.entries(inputs))
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByLabel('I confirmed the sale amount').check();
  await page.getByLabel('Who confirmed?').fill('Private settlement officer');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toContainText('Draft saved');
  await page.getByLabel('Share these financial estimates').check();
  await page.getByRole('button', { name: 'Publish client plan' }).click();
  const firstLink = await page.getByLabel('Client link').inputValue();
  const client = await browser.newContext({
    viewport: { width: 375, height: 812 },
  });
  const view = await client.newPage();
  await view.goto(firstLink);
  await expect(
    view.getByRole('heading', { name: 'Sell then buy' }),
  ).toBeVisible();
  await expect(view.getByText('Version 1', { exact: false })).toBeVisible();
  await expect(
    view.getByRole('strong').filter({ hasText: '$40,000' }),
  ).toBeVisible();
  await expect(view.getByText('$70,000', { exact: true })).toHaveCount(2);
  await expect(view.getByText('Private Maple Street')).toHaveCount(0);
  const payload = await (
    await client.request.get(
      baseURL + '/api/deal-plans/' + firstLink.split('/').at(-1),
    )
  ).text();
  expect(payload).not.toContain('Private settlement officer');
  expect(payload).not.toContain('Private Maple Street');
  expect(
    await view.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);

  await page.getByLabel('Seller concessions').fill('25000');
  await page.getByLabel('Sale funds availability date').fill('2027-01-10');
  await expect(
    page.getByLabel('I confirmed the sale amount'),
  ).not.toBeChecked();
  await page.getByLabel('I confirmed the sale amount').check();
  await page.getByLabel('Who confirmed?').fill('Closing agent');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toContainText('Draft saved');
  await view.reload();
  await expect(
    view.getByRole('strong').filter({ hasText: '$40,000' }),
  ).toBeVisible();

  await page.getByLabel('Share these financial estimates').check();
  await page.getByRole('button', { name: 'Publish client plan' }).click();
  const nextLink = await page.getByLabel('Client link').inputValue();
  expect(nextLink).not.toEqual(firstLink);
  await view.reload();
  await expect(view.getByRole('alert')).toContainText('This plan was replaced');
  await expect(
    view.getByRole('strong').filter({ hasText: '$40,000' }),
  ).toHaveCount(0);
  await view.goto(nextLink);
  await expect(view.getByText('Version 2', { exact: false })).toBeVisible();
  await expect(view.getByText('$105,000', { exact: true })).toBeVisible();
  await expect(view.getByText('$75,000', { exact: true })).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Revoke active link' }).click();
  await expect(page.getByRole('status')).toContainText('Client link revoked');
  await view.reload();
  await expect(view.getByRole('alert')).toContainText(
    'This plan is unavailable',
  );
  await client.close();
});

test('deal access is scoped to the author and stale tabs cannot overwrite a draft', async ({
  playwright,
  baseURL,
}) => {
  const make = () =>
    playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { Origin: baseURL },
    });
  const [alex, jordan, anonymous] = await Promise.all([make(), make(), make()]);
  try {
    for (const [ctx, user] of [
      [alex, 'alex'],
      [jordan, 'jordan'],
    ]) {
      const login = await ctx.post('/api/deals/login', {
        data: { user, password: 'Fake-playwright-' + user + '-password' },
      });
      expect(login.status()).toBe(200);
    }
    const draft = {
      kind: 'buyer',
      title: 'Private browser API test',
      funds: 800_000,
      reserve: 100_000,
      cashToClose: 200_000,
      purchaseClose: '2027-02-01',
    };
    const created = await alex.post('/api/deals', { data: draft });
    expect(created.status()).toBe(201);
    const saved = await created.json();
    const target = '/api/deals/' + saved.id;
    expect((await anonymous.get(target)).status()).toBe(401);
    expect((await jordan.get(target)).status()).toBe(404);
    expect(
      (
        await jordan.post(target + '/publish', { data: { version: 1 } })
      ).status(),
    ).toBe(404);
    expect(
      (await jordan.put(target, { data: { draft, version: 1 } })).status(),
    ).toBe(404);
    expect(
      (await alex.put(target, { data: { draft, version: 1 } })).status(),
    ).toBe(200);
    expect(
      (await alex.put(target, { data: { draft, version: 1 } })).status(),
    ).toBe(409);
    expect(
      (
        await alex.post(target + '/publish', {
          data: { version: 1, acknowledged: true },
        })
      ).status(),
    ).toBe(409);
    expect(
      (
        await alex.post(target + '/publish', {
          data: { version: 2, acknowledged: true },
        })
      ).status(),
    ).toBe(201);
    expect(
      (
        await alex.post(target + '/publish', {
          data: { version: 2, acknowledged: true },
        })
      ).status(),
    ).toBe(409);
    expect((await alex.post('/api/deals/logout')).status()).toBe(200);
    expect((await alex.get(target)).status()).toBe(401);
  } finally {
    await Promise.all([alex.dispose(), jordan.dispose(), anonymous.dispose()]);
  }
});

async function startDraft(page, nickname, kind) {
  await signIn(page);
  await page.getByRole('button', { name: 'New deal', exact: true }).click();
  await page.getByLabel('Private deal nickname').fill(nickname);
  await page.getByLabel('Deal type').selectOption(kind);
}
async function fillFields(page, inputs) {
  for (const [label, value] of Object.entries(inputs))
    await page.getByLabel(label, { exact: true }).fill(value);
}
async function saveDraft(page) {
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Draft saved');
}
async function shareLink(page, button = 'Publish client plan') {
  await page.getByLabel('Share these financial estimates').check();
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect(page.getByRole('status')).toContainText(
    button.startsWith('Replace')
      ? 'Replacement link created'
      : 'Client version published',
  );
  return page.getByLabel('Client link').inputValue();
}

test('buyer-only plan omits sale details and reopens the saved draft after reload', async ({
  page,
  browser,
}) => {
  await startDraft(page, 'Buyer rehearsal', 'buyer');
  await expect(page.getByText('Sale inputs', { exact: true })).toHaveCount(0);
  await fillFields(page, {
    'Cash currently available': '82500.25',
    'Target cash reserve': '20000',
    'Purchase cash to close': '65000',
    'Purchase closing date': '2027-02-13',
  });
  await saveDraft(page);
  await page.reload();
  await page.getByRole('button', { name: /Buyer rehearsal/ }).click();
  await expect(page.getByLabel('Cash currently available')).toHaveValue(
    '82500.25',
  );
  const link = await shareLink(page);
  const client = await browser.newContext();
  try {
    const view = await client.newPage();
    await view.goto(link);
    await expect(
      view.getByRole('heading', { name: 'Buying only' }),
    ).toBeVisible();
    await expect(view.getByText('$17,500.25', { exact: true })).toBeVisible();
    await expect(view.getByText('$2,499.75', { exact: true })).toBeVisible();
    await expect(
      view.getByText('Estimated seller proceeds', { exact: true }),
    ).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test('seller-only plan works on a narrow broker viewport and shows a negative net', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await startDraft(page, 'Seller rehearsal', 'seller');
  await expect(page.getByText('Purchase inputs', { exact: true })).toHaveCount(
    0,
  );
  await fillFields(page, {
    'Sale price': '300000',
    'Loan payoff': '295000',
    'Selling costs': '8500',
    'Seller concessions': '1000',
  });
  await saveDraft(page);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  const link = await shareLink(page);
  const client = await browser.newContext({
    viewport: { width: 360, height: 800 },
  });
  try {
    const view = await client.newPage();
    await view.goto(link);
    await expect(
      view.getByRole('heading', { name: 'Selling only' }),
    ).toBeVisible();
    await expect(view.getByText('-$4,500', { exact: true })).toBeVisible();
    await expect(
      view.getByText('Cash already available', { exact: true }),
    ).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test('same-day proceeds do not fund a purchase until the agent confirms ordering', async ({
  page,
}) => {
  await startDraft(page, 'Same-day rehearsal', 'linked');
  await fillFields(page, {
    'Sale price': '400000',
    'Loan payoff': '280000',
    'Sale closing date': '2027-05-05',
    'Sale funds availability date': '2027-05-05',
    'Purchase closing date': '2027-05-05',
    'Cash currently available': '50000',
    'Purchase cash to close': '100000',
  });
  await page.getByLabel('I confirmed the sale amount').check();
  await page.getByLabel('Who confirmed?').fill('Synthetic closing coordinator');
  await expect(
    page.getByText('Both dates are the same.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByText('Cash-to-close shortfall')).toBeVisible();
  await page.getByLabel('I verified that funds will be available').check();
  await expect(page.getByText('Cash remaining after closing')).toBeVisible();
  await expect(
    page.getByRole('strong').filter({ hasText: '$70,000' }),
  ).toBeVisible();
  await saveDraft(page);
  await page.getByLabel('Purchase closing date').fill('2027-05-04');
  await expect(
    page.getByLabel('I confirmed the sale amount'),
  ).not.toBeChecked();
  await expect(
    page.getByLabel('I verified that funds will be available'),
  ).toHaveCount(0);
  await expect(page.getByText('Cash-to-close shortfall')).toBeVisible();
});

test('missing closing inputs fail publishing without making a client link', async ({
  page,
}) => {
  await startDraft(page, 'Incomplete rehearsal', 'buyer');
  await saveDraft(page);
  await expect(
    page.getByRole('button', { name: 'Publish client plan' }),
  ).toBeDisabled();
  await page.getByLabel('Share these financial estimates').check();
  await page.getByRole('button', { name: 'Publish client plan' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Enter a purchase closing date and cash to close',
  );
  await expect(page.getByLabel('Client link')).toHaveCount(0);
  await expect(page.getByText('Version 1', { exact: false })).toHaveCount(0);
});

test('a lost publish response can be recovered without editing the plan or leaving two valid links', async ({
  page,
  browser,
  baseURL,
}) => {
  await startDraft(page, 'Lost response rehearsal', 'buyer');
  await fillFields(page, {
    'Purchase cash to close': '60000',
    'Purchase closing date': '2027-02-11',
  });
  await saveDraft(page);
  let oldToken;
  await page.route(
    '**/api/deals/*/publish',
    async (route) => {
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      oldToken = (await committed.json()).token;
      await route.abort();
    },
    { times: 1 },
  );
  await page.getByLabel('Share these financial estimates').check();
  await page.getByRole('button', { name: 'Publish client plan' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Client link')).toHaveCount(0);
  await page.getByRole('button', { name: /Lost response rehearsal/ }).click();
  await expect(
    page.getByRole('button', { name: 'Replace client link' }),
  ).toBeVisible();
  const link = await shareLink(page, 'Replace client link');
  const client = await browser.newContext();
  try {
    const view = await client.newPage();
    await view.goto(baseURL + '/#/deal-plan/' + oldToken);
    await expect(view.getByRole('alert')).toContainText('unavailable');
    await view.goto(link);
    await expect(view.getByText('Version 1', { exact: false })).toBeVisible();
    await expect(view.getByText('Version 2', { exact: false })).toHaveCount(0);
    await expect(
      view.getByText('$60,000', { exact: true }).first(),
    ).toBeVisible();
  } finally {
    await client.close();
  }
});

test('a stale broker tab cannot silently overwrite a newer saved draft', async ({
  page,
  context,
}) => {
  await startDraft(page, 'Concurrent rehearsal', 'buyer');
  await saveDraft(page);
  const second = await context.newPage();
  await second.goto('/#/broker');
  await second.getByRole('button', { name: /Concurrent rehearsal/ }).click();
  await expect(second.getByLabel('Private deal nickname')).toHaveValue(
    'Concurrent rehearsal',
  );
  await page.getByLabel('Private deal nickname').fill('Saved from first tab');
  await saveDraft(page);
  await second.getByLabel('Private deal nickname').fill('Unsaved second tab');
  await second.getByRole('button', { name: 'Save draft' }).click();
  await expect(second.getByRole('alert')).toContainText(
    'draft changed in another tab',
  );
  await expect(second.getByLabel('Private deal nickname')).toHaveValue(
    'Unsaved second tab',
  );
  await page.reload();
  await expect(
    page.getByRole('button', { name: /Saved from first tab/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Unsaved second tab/ }),
  ).toHaveCount(0);
});
