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
- Default treatment (cost 150k; reductions 15/35/20/10%): residual ALE
  $276,000, net benefit $185,275, ROC 124%.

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
4. Lock → wrong passphrase rejected → correct passphrase → data persisted.
5. Language cycle button (sidebar) → nav shows "Escenarios" (es), then
   "Szenarien"/"Projekte" (de).

Watch `page.on('pageerror')` / console errors — the app should produce none.
