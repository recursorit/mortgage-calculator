# Deal workspace: implementation and release boundaries

**Outcome:** At a consultation, an agent can revise the plan when a purchase or
sale date or amount changes. A client opens the exact revision the agent chose
to publish, not the current draft. No client account is needed.

## Run locally

Use Node 24 and install dependencies with `npm ci`. Copy `.env.example` to
`.env`. Generate one credential per person. In Bash:

```sh
read -rs -p 'New broker password (16+ chars): ' DEAL_PASSWORD; printf '\n'
printf '%s' "$DEAL_PASSWORD" | node server/hash-deal-password.mjs
unset DEAL_PASSWORD
```

Set `DEAL_ACCOUNTS_JSON='{"agent.username":"<salt>:<hash>"}'` in `.env`. Use a
new credential for each person and never commit the env file. Start using
`npm run build && npm start`, then go to `http://localhost:3000/#/broker`.
For HTTPS, use a dedicated HTTPS origin in front of Node, set
`BROKER_ALLOW_HTTP=false`, persist the data directory, and keep TLS termination
and the database under the operator’s control. The Docker image and Node app
do not use Firebase.

Legacy reports and the five existing integration adapters are separate. To
operate them, also set `BROKER_PASSWORD` and the applicable approved integration
settings. Do not provision a shared legacy password on a deal-only deployment.
Removing that configuration also disables previous legacy links. Named broker
credentials cannot use legacy APIs; a legacy session has no rights to deal data.

## Rules deliberately enforced

- A projected sale is not cash. Positive sale proceeds count at purchase
  funding only if confirmed and available on time. Same-day requires explicitly
  verifying that proceeds clear before funds are needed; changes to amounts or
  dates reset that verification in the UI. A negative-net sale that could close
  before purchase instead debits liquidity.
- Purchase estimates distinguish the funding shortfall from the amount needed
  to close while preserving the client's reserve. The purchase cash-to-close
  estimate is entered from the existing calculator or lender figures, not
  silently calculated with default lender fees or inferred from sale price.
- Only the owning named account can access a draft or publish. A stale save
  fails rather than overwriting newer edits. SQL transactions enforce a single
  active publication; edits do not affect it until another version is
  published. An old link never redirects to the new one. The newest link can
  be revoked and expires after 30 days. Links are displayed once, with only a
  hash at rest. Replace a lost link without editing the plan; replacement invalidates the old address and does not change the snapshot.
- The client snapshot intentionally excludes the private nickname and
  confirmation name. It includes planning figures, dates and reserve amounts
  with explicit sharing acknowledgment. Anyone holding the link can view it
  before expiry or revocation. Publication does not send messages or prove
  which client saw it. Clients can already have copied amounts that were shown.
- Keep revisions and draft data within the operator's SQLite backup boundary.
  Use SQLite's online backup interface (or stop the process before making an
  offline copy), protect backups and secrets separately, and restore them to a
  separate test instance before any production pilot. With the service offline,
  clear `deal_sessions` and mark every active row in `deal_revisions` revoked
  (increment `link_generation`) on the restored copy before it accepts traffic.
  This prevents backup restoration from reactivating revoked links. Legacy
  `sessions` and `reports` have a separate lifecycle; keep the legacy service
  disabled on the restored copy until those records have also been reconciled.

## Before piloting with financial data

- This is per-installation, owner-scoped, manually provisioned. It is not
  brokerage multi-tenancy or delegated team access. Decide who operates the
  service; define roles/ownership transfer, MFA or self-hosted identity
  integration, credential recovery and per-user abuse controls. No user or
  client should reuse a production password during testing.
- Decide how brokers compare competing offers and alternate purchases inside
  one deal (currently one saved working draft, plus published versions). Check
  against real working practices using synthetic or de-identified deals. Design
  private confirmation history, retention/deletion, review and backup controls
  before onboarding real data.
- Map integration actions to the brokerage's actual workflow. Legacy Bridge MLS,
  Follow Up Boss, BoldTrail, Lofty and zipForm connectors are not available from
  the new deal screen. Vendor permissions, approved MLS sharing, and live
  read/write verification are still required. Running the app self-hosted does
  not make external vendor processing self-hosted.
- No Firebase-only data has been migrated. Do not retire the old account store
  before planning a migration or intentional archival if it contains data
  users need.

## Verification and release gates

| Failure to prevent                                                     | Evidence                                                                                                                  |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| A late or unverified same-day sale gets counted as purchase cash       | Funding calculation tests and real Chromium deal flows                                                                    |
| A buyer or seller sees irrelevant or private fields                    | Signed-out client flows; allowlisted public payload assertion                                                             |
| Two tabs silently overwrite a draft or double-publish                  | Two-tab browser flow and parallel HTTP submissions                                                                        |
| A broker loses the link when the publish response drops                | Chromium simulates a committed request with a lost response; replacement preserves the snapshot and disables the old link |
| An old link isn't safe to revoke                                       | HTTP checks for expiry, replacement, stale actions, and revoked links                                                     |
| Startup migration or backup loses plan data, or restores revoked links | Subprocess tests using SQLite migration, restart, expiry, a live backup and an isolated restore                           |
| Credentials from a previous configuration still grant access           | Credential-rotation test; HTTPS cookie configuration test                                                                 |

Not verified: deployed TLS and reverse proxy, Safari/Firefox or assistive technology,
production load, multi-brokerage permissions, and live vendor access.

Verification: `npm run typecheck`, `npm test`, `npm run build`,
`npx playwright install chromium` (one-time), `npm run test:browser`.
