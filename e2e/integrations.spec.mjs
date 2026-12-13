import { test, expect } from '@playwright/test';

test('MLS prefill, all three CRM notes, and zipForm PDF with mocked providers', async ({
  page,
  request,
}) => {
  await page.goto('/#/broker/reports');
  await page
    .getByLabel('Broker password')
    .fill('Example-browser-test-only-key');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Brokerage', { exact: true }).fill('Example Realty');
  await page.getByLabel('Agent name').fill('Example Agent');
  await page.getByLabel('MLS listing ID').fill('AJ-321');
  await page.getByRole('button', { name: 'Find listing' }).click();
  await expect(
    page.getByText(/Verify before using: 12 Example Lane/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Use listing' }).click();
  const a = page.getByRole('group', { name: 'Scenario A' });
  const b = page.getByRole('group', { name: 'Scenario B' });
  await expect(a.getByLabel('Purchase price ($)', { exact: true })).toHaveValue(
    '725000',
  );
  await expect(a.getByLabel('HOA / month ($)', { exact: true })).toHaveValue(
    '300',
  );
  await a.getByLabel('Loan interest rate (%)', { exact: true }).fill('6');
  await b.getByLabel('Purchase price ($)', { exact: true }).fill('700000');
  await b.getByLabel('Loan interest rate (%)', { exact: true }).fill('6');
  await page.getByRole('button', { name: 'Create client link' }).click();
  await expect(
    page.getByText('Client report created.', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Listing source: synthetic Bridge MLS fixture.', {
      exact: true,
    }),
  ).toBeVisible();
  const noSession = await request.post('/api/integrations/mls/lookup', {
    data: { listingId: 'AJ-321' },
    headers: { origin: 'http://127.0.0.1:4173' },
  });
  expect(noSession.status()).toBe(401);

  for (const [provider, field, id, name] of [
    ['follow-up-boss', 'Follow Up Boss', '42', 'Follow Up Contact'],
    ['boldtrail', 'BoldTrail', '789', 'BoldTrail Contact'],
    ['lofty', 'Lofty', '9223372036854775807', 'Lofty Contact'],
  ]) {
    await page
      .getByRole('combobox', { name: 'CRM', exact: true })
      .selectOption(provider);
    await page
      .getByRole('combobox', { name: 'Active report', exact: true })
      .selectOption({ index: 1 });
    await page.getByLabel(field + ' contact ID', { exact: true }).fill(id);
    await page.getByRole('button', { name: 'Verify contact' }).click();
    const posted = page.waitForRequest(
      (req) =>
        req.url().endsWith('/' + provider + '/notes') &&
        req.method() === 'POST',
    );
    await page.getByRole('button', { name: 'Add note for ' + name }).click();
    const attempted = await posted;
    const data = attempted.postDataJSON();
    await expect(
      page.getByText('Note added in ' + field + '.', { exact: true }),
    ).toBeVisible();
    const duplicate = await page.request.post(
      '/api/integrations/' + provider + '/notes',
      { data, headers: { origin: 'http://127.0.0.1:4173' } },
    );
    expect(duplicate.status()).toBe(400);
  }
  const id = 'e1d3307e-0db3-4e7a-b274-c1b26de30614';
  await page
    .getByRole('combobox', { name: 'Report to file', exact: true })
    .selectOption({ index: 1 });
  await page.getByLabel('zipForm transaction ID', { exact: true }).fill(id);
  await page.getByRole('button', { name: 'Verify transaction' }).click();
  await expect(
    page.getByText('Example transaction', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Upload saved PDF' }).click();
  await expect(
    page.getByText('PDF filed in zipForm Plus.', { exact: true }),
  ).toBeVisible();
});
