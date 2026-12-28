# QCR Workbench — contributor notes

Local-first React SPA for FAIR-based quantitative cyber risk analysis. The app
has no backend for user data, no telemetry and no env vars: everything a user
enters stays in their browser. The hosted build is served by a small Cloudflare
Worker (`worker/`) that adds three public endpoints — see the Worker rule
below. v0 (Streamlit prototype) lives at git tag `v0`.

## Commands

```bash
npm run dev / build / preview
npm test           # vitest — math, store, backup, i18n parity
npm run typecheck  # tsc over JS (checkJs); __tests__ excluded
npm run lint
npm run cf:dev     # build + run the Worker locally (AI calls there are REAL)
npm run cf:deploy  # build + deploy the Worker — production, ask first
```

## Architecture in one breath

`src/lib/localdb/` is a passphrase-encrypted IndexedDB document store
(entities: Project, Scenario, Treatment, AuditEvent). `src/lib/qcr/` holds all
domain math as pure functions. Pages (`src/pages/`) stay thin; feature
components live in `src/components/<feature>/`; vendored shadcn primitives in
`src/components/ui/` (don't restyle them). Provider order in `App.jsx` is
load-bearing: Theme → Vault (the gate) → I18n → Project.

## Rules that are easy to break

- **Every user-facing string goes through `t()`** and must exist in all 7
  dictionaries (`src/lib/i18n/*.js`) — the parity test enforces identical key
  sets and `{var}` placeholders.
- **Scenario writes go through `src/lib/qcr/scenarioStore.js`**, never
  `db.entities.Scenario` directly from a page: FAIR-estimate edits must clear
  `simulation` and `ai_narrative` in the same atomic update.
- **Never persist the raw simulation loss array** — only summary + histogram
  bins + exceedance points. The array is recomputable (seeded RNG).
- **Treatment results are never stored** — recomputed from the current FAIR
  model at render.
- **Never prefill an assumption.** New treatments start at zero, and the report
  prints every input, the run settings, the treatment's percentages and a sample
  label, so nothing in a result is invisible to its reader.
- **The simulation model is versioned** (`SIMULATION_MODEL_VERSION` in
  `src/lib/qcr/simulation.js`). Version 2 (decided 2026-12-27) replaced the v0
  port: it samples a true modified PERT (Beta shape from the most likely
  value) and draws a separate loss for every event. The simulated mean must
  agree with the deterministic ALE — `simulationAgreement.test.js` enforces
  it for every bundled sample. Any change that alters the numbers a given
  (fair, iterations, seed) produces needs a version bump, which marks every
  saved simulation out of date, plus re-pinned reference numbers (below, the
  verify skill, `e2e/smoke.spec.js`, `simulationAgreement.test.js`).
- **Read a saved simulation only through `currentSimulation(scenario)`**, never
  `scenario.simulation` directly: a result saved by another model version
  must not be shown, reported, snapshotted or quoted by the AI narrative.
- **AI never computes numbers** — prompts embed computed figures; anything
  AI-written enters the model only via explicit user acceptance, with
  provenance + audit log. See `AI-GOVERNANCE.md`.
- **The Worker is public and has no login** (`worker/`: `/api/ai`, `/mcp`).
  Every limit in it is load-bearing and pinned by `worker/__tests__/`: body
  size, prompt and answer caps, per-address burst limits, the simulated-years
  cap per request, the daily AI allowance counted in D1 (`AI_DAILY_LIMIT`
  in `wrangler.jsonc`), and the switch that turns the free AI off for callers
  in Europe (`AI_EUROPE`). Never log a prompt, an answer or a caller's address.
  `worker/projects.js` is parked — do not route it until requests are
  authenticated. A new migration goes out before the Worker that needs it
  (`npm run d1:apply:remote`, then `npm run cf:deploy`). See `SECURITY.md`.
- **The free AI asks for JSON in the prompt; `parseResult` (`src/lib/ai.js`)
  parses it.** Workers AI's JSON mode was measured and rejected — it returned
  the suggestion lists empty. The note at the top of `worker/ai.js` has the
  figures; re-measure before changing the approach.
- **Interval entry reports the range it achieved** (`calibrateEstimate` in
  `src/lib/qcr/calibration.js`, shared by the Assumptions panel and the
  `calibrate_estimate` MCP tool). The `range` it returns is measured from the
  final three points — never hand back the requested range unmeasured, and
  never cut a negative minimum off at zero without re-fitting. That was the
  behaviour before app version 1.2, and it put a lopsided loss range's
  expected loss about a third too high.
- **The two in-app documents are promises, and each has six translations.**
  `DATA-PRIVACY.md` and `AI-GOVERNANCE.md` render under Help; their translations
  are in `docs/i18n/`. A change to where data goes — a new AI provider, a new
  endpoint, a new thing in localStorage, a logging setting — changes
  `DATA-PRIVACY.md` in the same commit, and every English edit reaches all six
  translations. `docsI18n.test.js` compares each translation's sections, table
  rows, list items, code terms and numbers with the English, and checks the
  key-derivation counts, the provider names and the logging setting against
  the code. The Help strings `help.s3`, `help.s4`, `help.s7`,
  `aip.cloudflareNote` and `welcome.free` repeat the same claims in brief.
  Keep web addresses in these documents as plain text: a clicked link would
  leave the app and lock the vault.
- **The privacy statement is public, and prompts stay impersonal.**
  `DATA-PRIVACY.md` must be readable before any data is entered: the lock
  screen links to it and `/privacy` opens it (`e2e/privacy.spec.js`). No AI
  prompt carries `scenario.owner`, which is usually a person's name. The free
  Cloudflare option sends nothing until the user has confirmed the notice
  beside the setting (`cloudflare_ack_at`, checked in `hasCredentials`).
- **No secrets outside the vault**: API keys live only in the encrypted
  `AppSettings` record. localStorage holds only non-secrets (theme, store
  registry, auto-lock minutes).
- A full page reload re-locks the vault (module-level key) — that's by design;
  e2e tests must navigate client-side.

## Verification

Playwright e2e recipe: create store/vault → new project → "Load sample
scenarios" → walk the 7 steps via the stepper links (not page.goto — reload
locks the vault). Reference numbers for the `ransomware` sample: deterministic
ALE **$611,274**; simulated mean (20k iters, seed 42) **$607,907**, which is
the ALE to within sampling error — if the two ever sit more than a couple of
percent apart, the sampler is wrong; a $150,000 treatment with 15/35/20/10%
reductions (typed in; the form starts at zero) → residual $276,000,
net benefit $185,275, ROC 124%.
