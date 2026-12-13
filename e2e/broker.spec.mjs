import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

test('desktop agent shares a buyer and seller report; mobile client can read PDFs and links can be revoked', async ({
  page,
  browser,
}, testInfo) => {
  const exceptions = [];
  page.on('pageerror', (error) => exceptions.push(error.message));
  await page.goto('/');
  await expect(
    page.getByText('Mortgage Calculator', { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Broker workspace' }).click();
  // The old report flow is now separate from named-account deal data.
  await page.goto('/#/broker/reports');
  await page
    .getByLabel('Broker password')
    .fill('Example-browser-test-only-key');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Brokerage', { exact: true }).fill('Example Realty');
  await page.getByLabel('Agent name').fill('Example Agent');
  await page.getByLabel('Agent email').fill('agent@example.test');

  const buyerFields = {
    'Purchase price ($)': '500000',
    'Loan interest rate (%)': '6',
    'Property tax / year ($)': '6000',
    'Home insurance / year ($)': '1200',
    'Mortgage insurance / month ($)': '0',
    'HOA / month ($)': '100',
    'Closing fees ($)': '7000',
    'Prepaids and initial escrow ($)': '3000',
    'Total applicable credits ($)': '2000',
    'Deposit already paid ($)': '10000',
  };
  const enter = async (letter, fields) => {
    const group = page.getByRole('group', { name: 'Scenario ' + letter });
    for (const [label, value] of Object.entries(fields))
      await group.getByLabel(label, { exact: true }).fill(value);
  };
  await enter('A', { ...buyerFields, 'Scenario name': 'Maple Street' });
  await enter('B', {
    ...buyerFields,
    'Scenario name': 'Cedar Street',
    'Purchase price ($)': '550000',
    'Property tax / year ($)': '',
  });
  await page.getByRole('button', { name: 'Create client link' }).click();
  const buyerLink = await page
    .getByRole('textbox', { name: 'Client link' })
    .inputValue();
  expect(buyerLink).toMatch(/#\/report\/[\w-]{43}$/);
  expect(buyerLink).not.toContain('Maple');
  await enter('A', { 'Purchase price ($)': '525000' });

  const clientContext = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    acceptDownloads: true,
  });
  expect(await clientContext.cookies()).toHaveLength(0);
  const client = await clientContext.newPage();
  client.on('pageerror', (error) => exceptions.push(error.message));
  await client.goto(buyerLink);
  await expect(
    client.getByRole('heading', { name: 'Buyer comparison' }),
  ).toBeVisible();
  await expect(
    client.getByText('Example Realty', { exact: true }),
  ).toBeVisible();
  const maple = client
    .getByRole('article')
    .filter({ has: client.getByRole('heading', { name: 'Maple Street' }) });
  await expect(maple.getByText('$3,098.20', { exact: true })).toBeVisible();
  await expect(maple.getByText('$98,000', { exact: true })).toBeVisible();
  await expect(
    client.getByText('Incomplete: Property tax', { exact: true }),
  ).toBeVisible();
  await expect(client.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  expect(
    await client.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await client.getByLabel('What-if down payment (%)').fill('25');
  await expect(
    client.getByText(/Estimated cash to close: \$123,000/),
  ).toBeVisible();
  await expect(maple.getByText('$98,000', { exact: true })).toBeVisible();
  await client.screenshot({
    path: testInfo.outputPath('buyer-mobile.png'),
    fullPage: true,
  });

  const downloadBuyer = client.waitForEvent('download');
  await client.getByRole('button', { name: 'Download PDF' }).click();
  const buyerPdf = await downloadBuyer;
  expect(buyerPdf.suggestedFilename()).toBe('buyer-comparison.pdf');
  await buyerPdf.saveAs(testInfo.outputPath('buyer-comparison.pdf'));
  expect(
    (await readFile(testInfo.outputPath('buyer-comparison.pdf')))
      .subarray(0, 4)
      .toString(),
  ).toBe('%PDF');

  await page
    .getByRole('button', { name: 'Seller net sheet', exact: true })
    .click();
  const sale = {
    'Offer price ($)': '750000',
    'Loan / lien payoff ($)': '350000',
    'Agent fees ($)': '30000',
    'Transfer fees ($)': '2500',
    'Other closing costs ($)': '2500',
    'Seller concessions ($)': '15000',
    'Closing date': '2027-02-15',
    'Contingencies or terms': 'Inspection',
  };
  await enter('A', sale);
  await enter('B', {
    ...sale,
    'Offer price ($)': '740000',
    'Seller concessions ($)': '0',
    'Contingencies or terms': 'No financing contingency',
  });
  const move = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Sell and buy', exact: true }),
  });
  await expect(move).toBeVisible();
  await move.getByLabel('Cash to keep in reserve ($)').fill('25000');
  await expect(
    move.getByText(/Available after reserve: \$325,000/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create client link' }).click();
  await expect(
    page.getByRole('region', { name: 'Published links' }).getByText(/Offer A/),
  ).toBeVisible();
  const sellerLink = await page
    .getByRole('textbox', { name: 'Client link' })
    .inputValue();
  await client.goto(sellerLink);
  await expect(
    client.getByRole('heading', { name: 'Seller net sheet' }),
  ).toBeVisible();
  await expect(
    client.locator('strong').filter({ hasText: /^\$350,000$/ }),
  ).toBeVisible();
  await expect(
    client.locator('strong').filter({ hasText: /^\$355,000$/ }),
  ).toBeVisible();
  await expect(
    client.getByText('No financing contingency', { exact: true }),
  ).toBeVisible();
  const downloadSeller = client.waitForEvent('download');
  await client.getByRole('button', { name: 'Download PDF' }).click();
  await (
    await downloadSeller
  ).saveAs(testInfo.outputPath('seller-net-sheet.pdf'));

  const buyerRow = page
    .getByRole('listitem')
    .filter({ hasText: 'Maple Street' });
  await buyerRow.getByRole('button', { name: 'Revoke link' }).click();
  await buyerRow.getByRole('button', { name: 'Confirm revoke' }).click();
  await expect(buyerRow).toHaveCount(0);
  await client.goto(buyerLink);
  await expect(client.getByRole('alert')).toHaveText(
    'This report is unavailable, expired, or was revoked.',
  );
  await clientContext.close();
  expect(exceptions).toEqual([]);
});
