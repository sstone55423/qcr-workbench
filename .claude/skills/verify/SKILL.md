---
name: verify
description: Build, launch, and drive QCR Workbench end-to-end (vault → samples → 7-step workflow) to verify changes at the browser surface.
---

# Verifying QCR Workbench

## Launch

```bash
npm run dev          # Vite; picks 5173 or next free port — read the port from output
```

Gates (CI territory, not verification): `npm test`, `npm run typecheck`,
`npm run lint`, `npm run build` (check dist/index.html for the injected CSP meta).

## Committed smoke suite

`npm run test:e2e` runs the committed Playwright specs in `e2e/` (config:
`playwright.config.js`, dedicated port 5289 so it never reuses a sibling dev
server). `smoke.spec.js` drives the whole vault→samples→workbench flow and pins
the ransomware ALE; `a11y.spec.js` gates axe-core serious/critical violations on
the lock screen and home. Run these first — they cover most of the recipe below.

## Drive ad-hoc (Playwright, chromium)

For exploratory driving beyond the committed suite, the same Playwright dep is
now in the repo (`npx playwright install chromium` if the browser is missing).

Critical gotchas:
- **A full page reload re-locks the vault** (encryption key is a module-level
  variable). Never `page.goto()` between steps — navigate by clicking the
  stepper links (`getByRole('link', { name: 'FAIR model' })` etc.) and sidebar.
- First-run flow: store picker → "Create a new data store" → inputs are
  [name, passphrase, confirm, hint] → "Create store" button. Passphrase min 8
  chars. After lock, click the store button (use `.first()` — the name can
  match twice) before the password input exists.
- A "Get started" welcome dialog appears once per browser profile — dismiss it.

## Reference numbers (ransomware sample, must hold)

- Deterministic ALE **$611,274**; LEF 0.29; loss magnitude $2,083,889.
- Simulation (20,000 iterations, seed 42, model version 2): mean $607,907 —
  the ALE to within sampling error, and the two must agree; no-loss
  probability 75.2% (a little above exp(−LEF) = 74.6%, as it should be when
  the event rate is itself uncertain); median $0; 95th percentile $3,357,320.
- Treatment with cost 150k and reductions 15/35/20/10% (typed in; the form
  starts at zero): residual ALE
  $276,000, net benefit $185,275, ROC 124%.

## The Worker (`worker/`)

`npm test` covers the Worker's limits by calling its fetch handler directly
(`worker/__tests__/`). To drive it on the real runtime:

```bash
npx wrangler d1 migrations apply qcr-workbench-db --local   # once, and after a new migration
npm run cf:dev                                              # build + wrangler dev on :8787
```

- D1 and the rate limits are simulated locally, but **the AI binding is the
  real one**: every `/api/ai` call that reaches the model spends the account's
  Workers AI allowance. Refused requests cost nothing.
- `/api/ai` answers only same-origin browser requests. From curl, add
  `-H 'sec-fetch-site: same-origin' -H 'content-type: application/json'`.
- Worth probing: `/api/projects` → 404; a bare POST to `/api/ai` → 403; a
  24,001-character prompt → 413; the 21st `/api/ai` request in a minute → 429;
  `simulate_scenario` with 50,001 iterations → a tool error; the app's own
  Settings → "Test AI Connection" with the Cloudflare provider selected and
  its confirmation ticked → works.
- The Europe switch: `npx wrangler dev --var AI_EUROPE:off`. A caller outside
  Europe (this machine, normally) still gets through; the refusal for a
  European caller is covered by `worker/__tests__/`, since the country comes
  from Cloudflare and cannot be set from here.
- The daily count: `npx wrangler d1 execute qcr-workbench-db --local --command "SELECT * FROM ai_usage"`.

## Flows worth driving

1. Vault create → project → "Load sample scenarios" opens the industry-example
   gallery → pick a card (e.g. Stella Polaris) → 5 scenario cards with ALE badges.
   (Home's empty state also has a one-click "Start with an industry example" that
   creates a project and opens the gallery.)
2. Walk the 7 steps via stepper; run simulation; add treatment; download the
   report (`page.waitForEvent('download')`) and grep it for the ALE table.
3. Invalidation probe: edit an estimate on Assumptions → Apply → Simulation
   page must show the empty-state guidance again.
   Out-of-date probe (`e2e/outdated-simulation.spec.js`): restore
   `e2e/fixtures/legacy-simulation-backup.json` in Settings — a simulation
   saved by model version 1. Its figures must not appear on the Simulation
   step or in the report until the simulation is re-run.
   Interval entry (`e2e/interval-entry.spec.js`): on Assumptions, "Enter as a
   90% confidence interval" for Primary Loss with 40000 / 350000 fills
   0 / 131304 / 535018 and says the most likely value was placed off-centre;
   adding a most likely value of 100000 fills 15537 / 100000 / 592026 with no
   note; 195000 fills 0 / 195000 / 453300 and reports the range it really has.
4. Lock → wrong passphrase rejected → correct passphrase → data persisted.
5. Language cycle button (sidebar) → nav shows "Escenarios" (es), then
   "Szenarien"/"Projekte" (de).
6. Privacy before any store (`e2e/privacy.spec.js`): the first screen's
   "Privacy" link opens the statement, its Language box switches it, and
   `/privacy` opens it directly. Inside the app both documents are under Help,
   in the active language: nine sections in the privacy statement, seven
   numbered principles in the governance notes, and no web links in either.
7. The free AI's confirmation: Settings → Active Provider → "Cloudflare Workers
   AI (free)" shows a tick box; "Test AI Connection" stays disabled until it is
   ticked. Nothing may be sent to `/api/ai` before that.

Watch `page.on('pageerror')` / console errors — the app should produce none.
