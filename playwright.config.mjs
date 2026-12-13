import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { scryptSync } from 'node:crypto';

const credential = (text, byte) => {
  const salt = Buffer.alloc(16, byte);
  return (
    salt.toString('hex') + ':' + scryptSync(text, salt, 64).toString('hex')
  );
};
const origin = 'http://127.0.0.1:4173';
const db = join(
  mkdtempSync(join(tmpdir(), 'broker-browser-')),
  'broker.sqlite',
);
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  use: {
    baseURL: origin,
    browserName: 'chromium',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    },
  },
  webServer: {
    command: 'node --import ./tests/fixtures/vendors.mjs server/index.mjs',
    url: origin,
    env: {
      DEAL_ACCOUNTS_JSON: JSON.stringify({
        alex: credential('Fake-playwright-alex-password', 1),
        jordan: credential('Fake-playwright-jordan-password', 2),
      }),
      BROKER_PASSWORD: 'Example-browser-test-only-key',
      BROKER_ALLOW_HTTP: 'true',
      BROKER_PUBLIC_ORIGIN: origin,
      BROKER_DB_PATH: db,
      PORT: '4173',
      HOST: '127.0.0.1',
      FOLLOW_UP_BOSS_API_KEY: 'fixture-fub',
      BOLDTRAIL_API_TOKEN: 'fixture-bold',
      LOFTY_API_KEY: 'fixture-lofty',
      MLS_REPORT_USE_APPROVED: 'true',
      MLS_BRIDGE_DATASET: 'fixture_dataset',
      MLS_BRIDGE_ACCESS_TOKEN: 'fixture-bridge',
      MLS_REPORT_ATTRIBUTION: 'Listing source: synthetic Bridge MLS fixture.',
      ZIPFORM_SHARED_KEY: 'fixture-zip',
      ZIPFORM_CONTEXT_ID: 'fixture-context',
      ZIPFORM_EXTERNAL_ID: '',
      ZIPFORM_ENVIRONMENT: 'staging',
    },
    reuseExistingServer: false,
  },
});
