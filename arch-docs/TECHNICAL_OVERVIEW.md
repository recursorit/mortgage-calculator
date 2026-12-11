# Technical Overview (Maintainers)

## Stack

- React 18 + TypeScript
- Rsbuild (build/dev/preview)
- Tailwind CSS v4 via PostCSS (`src/App.css` imports Tailwind)
- Zustand (state) + `persist` middleware
- `@react-pdf/renderer` for real PDF generation

## UI theme tokens

- Styling is migrating toward a tokenized theme in `src/App.css` using `--mc-*` CSS variables.
  - `:root` defines the light theme tokens.
  - `.dark` overrides tokens for dark mode (toggled by the app via the persisted theme setting).
- A “paper + subtle grid” background is available via the `.mc-shell` class.
- Prefer components to use these tokens via Tailwind arbitrary values (e.g. `bg-[color:var(--mc-surface)]`, `border-[color:var(--mc-line)]`) to keep palette changes centralized.

## High-level flow

1. **User edits inputs** in the UI (raw strings in store).
2. `useMortgageInputs()` parses/clamps store strings into numeric `MortgageInputs`.
3. `AppRoot` uses `useDeferredValue(inputs)` to keep typing responsive.
4. `calculateMortgage()` computes:
   - amortization schedule (`AmortizationRow[]`)
   - summary metrics (`MortgageSummary`)
   - baseline/no-extra schedule to derive `interestSaved` and `monthsSaved`
5. `useLoanYearGroups()` buckets schedule rows into “loan years” with totals.
6. Schedule section provides exports:
   - **CSV** via `createScheduleCsv()` + `downloadTextFile()`
   - **PDF** via lazy `import('../lib/pdfReport')` → generate blob → download/print

## Key modules

- App entry
  - `src/index.tsx` – renders `AppRoot`.
  - `src/App.tsx` – thin re-export of `AppRoot` (legacy monolith removed).

- Composition
  - `src/AppRoot.tsx` – main layout and wiring.

- State
  - `src/store/mortgageStore.ts`
    - Persist key: `mortgageCalculator:store:v1`
    - Debounced localStorage writes (~250ms) to keep typing responsive.
    - Migrates legacy keys: `mortgageCalculator:form:v1` and `mortgageCalculator:theme:v1`.
    - Scenarios
      - Scenario names are treated as unique (case-insensitive).
      - `saveScenario(name)` upserts by name (updates existing or creates new).
      - Tracks `activeScenarioId` and `scenarioDraftName` for smoother UX.

- Parsing
  - `src/hooks/useMortgageInputs.ts` – converts raw strings → numbers (also clamps years/months).

- Calculations
  - `src/lib/mortgage.ts`
    - `calculateMortgage(inputs)` is the single source of truth.
    - Builds a baseline schedule (no extra payments) to compute savings.

- Schedule grouping
  - `src/hooks/useLoanYearGroups.ts` – groups amortization rows by `loanYear` (Year 1 = first 12 payments).

- Exports
  - CSV
    - `src/lib/scheduleCsv.ts` – CSV generation.
    - `src/lib/download.ts` – downloads (text + blob).
  - PDF
    - `src/pdf/MortgageReportPdf.tsx` – React-PDF document layout.
    - `src/lib/pdfReport.ts` – creates PDF blob + prints via hidden iframe.
    - `src/components/ScheduleSection.tsx` – UI buttons; lazy-loads PDF code on click.

## UX/Performance decisions

- Use `useDeferredValue` for calculations to prevent UI jank while typing.
- Use `content-visibility: auto` for large schedule sections to reduce render cost.
- Keep PDF library code out of the initial bundle via dynamic `import()`.

## Broker workspace and sharing

- The original mortgage calculator still persists its scenarios in browser storage.
- A Node HTTP server serves the app and a same-origin API. SQLite persists broker sessions and immutable report snapshots.
- The editor authenticates using a deployment secret; the browser holds an HTTP-only session cookie. A client opens a report by opaque token without an account.
- Buyer, seller and move-up calculations are pure functions. The browser download and optional zipForm upload use the same PDF document template.
- Optional vendor adapters run server-side and are disabled until configured. Verify the destination and explicitly confirm any third-party write. See [Broker integrations](BROKER_INTEGRATIONS.md).

## Printing policy

- Do **not** reintroduce HTML printing (`window.print()` on HTML report sections).
- Printing is supported via **Print PDF** only (prints the generated PDF blob).

## Testing / Quality

- Lint: `npm run lint`
- Format: `npm run format`
- Build: `npm run build`
