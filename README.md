# Mortgage Calculator & Broker Workspace

A self-hosted React + TypeScript mortgage calculator and broker reporting pilot. Firebase and Google login are not required or bundled.

- **Mortgage tools:** amortization, extra payments, refinance break-even, local saved scenarios, and CSV/PDF exports.
- **Broker workspace:** compare two homes or financing scenarios, compare two seller offers and estimated net proceeds, and model the next purchase using sale proceeds.
- **Client reports:** a branded mobile page and matching downloadable PDF, no client account required. Reports are snapshots with an opaque, revocable link. Ordinary reports last 30 days; licensed MLS snapshots default to 24 hours. Publishing does not send the link to anyone.

## Run locally

Requires Node.js 24+. The broker backend uses built-in SQLite.

```sh
npm ci
npm run build
cp .env.example .env
# Set BROKER_PASSWORD to a unique random value (e.g. openssl rand -hex 24).
npm start
```

Open http://localhost:3000/#/broker. The calculator is at the home page. `npm run dev` runs only the frontend; use the production build and server above to exercise broker reports.

## Self-host behind HTTPS

Run on a dedicated domain or subdomain at the origin root. Set `BROKER_PUBLIC_ORIGIN` to the exact HTTPS origin and turn off `BROKER_ALLOW_HTTP`. Keep `BROKER_PASSWORD` server-side. If running Node on the host, leave it bound to localhost behind your reverse proxy. For Docker:

```sh
docker build -t broker-calculator .
docker volume create broker-calculator-data
# The file supplies BROKER_PASSWORD and the HTTPS BROKER_PUBLIC_ORIGIN.
docker run --name broker-calculator --env-file /secure/path/broker.env \
  -p 127.0.0.1:3000:3000 -v broker-calculator-data:/app/data broker-calculator
```

Proxy HTTPS to port 3000. Use one app instance with a persistent SQLite volume for the pilot; back it up using SQLite's backup facilities and secure backup access. Do not log full `/api/reports/*` URLs at the proxy, as they include a bearer token. Do not upload the environment file or database. The editor uses a shared secret per deployment; this is **one brokerage per instance**, not a multi-tenant authentication system. Rotate the secret if team access changes; existing editor sessions will stop working, but report links remain valid unless revoked. Clients can forward a report link. Do not include client names, identifiers, or sensitive notes in report labels or terms.

## Changes from the previous app

Legacy saved scenarios on the same browser and origin remain local. This does not migrate remote-only Firebase records. Export or load any remote-only scenarios using the previous installation before its retirement. Old static GitHub Pages cannot run the report API; this branch provides CI, not a production deployment.

## Integration scope

Optional server-side connectors support a licensed Bridge MLS lookup, report notes in Follow Up Boss, BoldTrail and Lofty, and direct PDF filing through the licensed zipForm Partner API. No vendor accounts are connected by default. See [broker integrations](arch-docs/BROKER_INTEGRATIONS.md) for setup and live verification gates.

```sh
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

## Broker deal workspace

See [the deal workspace guide](arch-docs/DEAL_WORKSPACE.md) for named-account setup, the draft-to-client workflow, and release limitations.
