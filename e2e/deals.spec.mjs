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
      (await alex.post(target + '/publish', { data: { version: 1 } })).status(),
    ).toBe(409);
    expect(
      (await alex.post(target + '/publish', { data: { version: 2 } })).status(),
    ).toBe(201);
    expect(
      (await alex.post(target + '/publish', { data: { version: 2 } })).status(),
    ).toBe(409);
    expect((await alex.post('/api/deals/logout')).status()).toBe(200);
    expect((await alex.get(target)).status()).toBe(401);
  } finally {
    await Promise.all([alex.dispose(), jordan.dispose(), anonymous.dispose()]);
  }
});
