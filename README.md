# Mortgage Calculator & Broker Workspace

A self-hosted React + TypeScript mortgage calculator and broker deal-planning pilot. Firebase and Google login are not required or bundled.

- **Mortgage tools:** amortization, extra payments, refinance break-even, local saved scenarios, and CSV/PDF exports.
- **Broker deal workspace:** plan buyer-only, seller-only, or linked sell-to-buy deals; distinguish confirmed funds from estimated sale proceeds; publish a client version separately from private drafts.
- **Optional legacy reports:** a branded mobile page and matching downloadable PDF, no client account required. Reports are snapshots with an opaque, revocable link. Ordinary reports last 30 days; licensed MLS snapshots default to 24 hours. Publishing does not send the link to anyone.

## Quick start: named broker account

Requires Node.js 24 and Bash. From a fresh checkout, create a local-only config with one named account, `broker`. Choose a unique password of at least 16 characters. The config stores its salted hash, not the password.

```bash
(
  set -e
  set -o pipefail
  umask 077
  set -o noclobber
  read -r -s -p 'New broker password (16+ characters): ' password
  printf '\n'
  hash=$(printf '%s' "$password" | node server/hash-deal-password.mjs)
  unset password
  printf 'DEAL_ACCOUNTS_JSON={"broker":"%s"}\nBROKER_PUBLIC_ORIGIN=http://localhost:3000\nBROKER_ALLOW_HTTP=true\n' "$hash" > .env
)
```

The command won't overwrite an existing `.env`. For an existing installation, see the [deal workspace guide](arch-docs/DEAL_WORKSPACE.md) before changing account settings.

```bash
npm ci
npm run build
npm start
```

Open <http://localhost:3000/#/broker> and sign in as `broker` with the password you chose. The app creates its SQLite database in `./data`. This setup needs neither Firebase nor a shared reports password. `npm run dev` starts the frontend only.

## Run with Docker

Use the named-account `.env` from the quick start. Docker's `--env-file` expects the JSON value without outer shell quotes, as generated above.

```bash
docker build -t broker-calculator .
docker volume create broker-calculator-data
docker run --name broker-calculator --env-file .env \
  --env HOST=0.0.0.0 --env BROKER_DB_PATH=/app/data/broker.sqlite \
  -p 127.0.0.1:3000:3000 -v broker-calculator-data:/app/data broker-calculator
```

Use the same URL and account. Run either the host server or the container on port 3000, not both.

## Self-host behind HTTPS

Use a dedicated domain or subdomain at the origin root. Set `BROKER_PUBLIC_ORIGIN` to the exact HTTPS origin and `BROKER_ALLOW_HTTP=false`, then proxy HTTPS to the loopback app port. Keep the env file and SQLite volume private. Run one instance per brokerage for the pilot; named accounts do not make this a multi-tenant service. Back up SQLite and rehearse a restore before using real data. Keep bearer-token paths (`/api/deal-plans/*` and `/api/reports/*`) out of access logs. Anyone holding a client link can open it while active.

## Optional legacy reports

Set a separate, unique `BROKER_PASSWORD` only if you need the shared-password reports and their connectors. Open `/#/broker/reports` for those reports. The password does not grant access to `/#/broker`, and the legacy APIs are disabled if it is unset.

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
