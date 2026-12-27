# Security Notes

This document records the security posture of QCR Workbench for reviewers and
automated scanners. It explains **why** several patterns that scanners commonly
flag are either safe as-is or are accepted, documented trade-offs. Please read
this before filing a finding — many "issues" here are intentional and reasoned.

## Threat model

QCR Workbench is a **local-first, single-user** risk-analysis tool. There is no
multi-tenant server holding user data: projects, risk scenarios, treatments, and API keys
live in the browser's IndexedDB, encrypted at rest inside a passphrase-derived
vault (see `src/lib/localdb/crypto.js`). The user brings their own AI-provider
API keys. The main assets to protect are (1) the vault contents — the risk
scenarios and estimates themselves are often confidential — and (2) those API
keys while the vault is unlocked.

## Data-layer cryptography (sound — do not "fix" downward)

- `src/lib/localdb/crypto.js`: AES-GCM-256 (authenticated) with a random 12-byte
  IV per encryption, key derived via PBKDF2-SHA-256 with 250,000 iterations and a
  random 16-byte salt. Keys are never persisted in plaintext and exist in memory
  only while the vault is unlocked.
- API keys are stored **encrypted in IndexedDB**, not in localStorage or plaintext.

## Content-Security-Policy

A CSP is injected as a `<meta http-equiv>` into the **production build only**, via
`cspMetaPlugin` in `vite.config.js`. It is deliberately NOT applied to
`npm run dev`, because Vite's HMR client requires inline scripts and `eval`.

Design decisions:

- **`script-src 'self' 'wasm-unsafe-eval'` + per-build sha256 hashes.** `'self'`
  + the hashes are the load-bearing control: they block execution of
  injected/inline scripts (the real XSS mitigation). Any inline first-party
  scripts that ship in the build are whitelisted by their computed sha256 hash,
  so we avoid `'unsafe-inline'`. The hashing is
  automatic — if a build's inline scripts change, the hash updates.
  `'wasm-unsafe-eval'` is required by the optional on-device AI (WebLLM,
  `src/lib/localAI.js`) to compile its WebAssembly runtime. It permits **WASM
  compilation only** — it does NOT re-enable JS `eval()` or inline scripts, so
  the anti-XSS guarantee against injected scripts is unchanged. `worker-src
  'self' blob:` allows WebLLM's blob web worker; model weights load over the
  already-broad `connect-src https:`.
- **`connect-src` is intentionally broad (`'self' https: http://localhost:*`).**
  It cannot be a tight allowlist: BYO-key AI providers and WebLLM model weights
  live on arbitrary hosts, and
  the Ollama provider runs on `localhost`. A strict list would break those
  features. Consequently connect-src is not an exfiltration barrier; the XSS
  defense rests on `script-src` instead.
- **`object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-src 'none'`.**
- `style-src 'unsafe-inline'` is required (React `style={}` attributes are used
  throughout, e.g. chart sizing and theme colors, and inline style attributes
  fall under style-src).

### Limitations that require real HTTP headers (not settable via meta)

Wherever you host the static build, also set these response headers, which a
`<meta>` CSP cannot express:

```
Content-Security-Policy: frame-ancestors 'none'   # clickjacking (or fold into the header CSP)
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
```

These are set for Cloudflare Pages via `public/_headers` (shipped in the build
since 2026-07-13); other hosts need their own equivalent configuration.

The app ships as a fully static bundle with no serve-time script injection, so
`script-src 'self'` plus the per-build hashes cover every script that actually
loads. If you later deploy behind a host that injects its own inline scripts,
deliver the CSP via that host's response headers rather than relaxing
`script-src`.

## Markdown rendering — NOT an XSS sink (common false positive)

`react-markdown` is used in `src/pages/workbench/Report.jsx`, `src/pages/Help.jsx`,
and the AI narrative panel to render generated content. **This is safe as configured:**
`react-markdown` does not render raw HTML unless the `rehype-raw` plugin is added,
and this project does **not** use `rehype-raw` anywhere. Any HTML (e.g. `<script>`)
in AI output is escaped and rendered as literal text, not executed.

> Do NOT add `rehype-raw` without also adding `rehype-sanitize`/DOMPurify. If you
> do, AI-derived content becomes an XSS sink.

## `dangerouslySetInnerHTML` — not used

There are no `dangerouslySetInnerHTML` usages in the codebase. Keep it that way.

## Direct browser-to-provider API calls (intentional)

`src/lib/anthropic.js` sets `anthropic-dangerous-direct-browser-access: true`, and
`src/lib/ai.js` calls OpenAI/Gemini/DashScope/Ollama directly from the browser.
This is a deliberate consequence of the local-first, bring-your-own-key design:
there is no backend to proxy through. The user's own key is sent to the user's own
chosen provider over TLS. A backend proxy would defeat the local-first model and
move key custody to a server the user does not control.

- Note: the Gemini path (`src/lib/ai.js`, `invokeGemini`) passes the key as a URL
  query parameter because the Google Generative Language API expects `?key=`.
  Prefer the `x-goog-api-key` header if/when migrating.

## No authentication / token layer (by design)

The app has no auth layer and reads no URL tokens. Access to a user's data is
gated entirely by the local passphrase-derived vault, and that data never
leaves the browser. The hosted build does run a small Worker with public
endpoints; none of them stores or reads user data. See the next section.

## The hosted Worker's public endpoints

The hosted deployment (`worker/`, `wrangler.jsonc`) serves the static app from
a Cloudflare Worker and adds three endpoints. All three are public: there is no
login because there are no accounts. Each endpoint therefore bounds its own
work instead of trusting its caller. `worker/__tests__/` pins every limit
below, and each test fails if its guard is removed.

| Endpoint | What it does | Limits |
|---|---|---|
| `/api/health` | Liveness check | none needed |
| `/api/ai` | The opt-in free AI provider: passes one prompt to Workers AI and returns the text | Same-origin browser requests only; JSON only; 100 KB request; 24,000-character prompt; 2,048-token answer; 20 requests a minute per address; 300 requests a day across all visitors |
| `/mcp` | The public calculation tools: pure functions over the bundled math, no data | 64 KB request; 10 calls per batch; 50,000 simulated years per request; 120 requests a minute per address |

What the limits do, and what they do not:

- **The same-origin check is not authentication.** It stops other websites
  from spending the AI service through their visitors' browsers, which browsers
  enforce. A script outside a browser can send any header it likes, which is
  why the other limits exist.
- **The per-address limits are approximate.** Cloudflare counts them separately
  in each of its locations, so they slow one source down rather than cap it.
  They are roomy on purpose: a whole class behind one campus address shares a
  count. An IPv6 address is counted by its /64 network.
- **The daily allowance is the hard ceiling on cost.** The size caps hold one
  AI request to roughly a cent, so on a paid Workers plan the worst possible
  day at 300 requests is about $3. On the Workers Free plan there is no bill at
  all: Cloudflare stops the model once the account's free daily allowance is
  used, which this app reaches after very roughly 70–100 requests, before the
  cap. The number is `AI_DAILY_LIMIT` in `wrangler.jsonc`; `0` switches the
  route off. If the count cannot be kept, the route refuses rather than run
  uncounted.
- **Someone determined can still use up the day's allowance,** which turns the
  free AI off for everyone until midnight UTC. Without accounts that can be
  bounded but not prevented. Every other AI provider is unaffected.
- **A simulation is real CPU work.** Measured locally, the heaviest request
  `/mcp` accepts took about a second of CPU, and an ordinary one a few
  hundredths. The Workers Free plan allows 10 ms of CPU a request with some
  slack: ordinary simulations up to the cap run (checked on the live site),
  and a request far over is cut off by Cloudflare itself.
- **The Worker's code stores and logs nothing about a request's content or
  caller.** The only thing it writes is the daily count: a date and a number,
  in D1. It logs a refusal by its reason only. Unexpected errors return a
  generic message; the detail goes to the Worker's logs.
- **Cloudflare's per-request log is switched off** (`invocation_logs: false`
  under `observability` in `wrangler.jsonc`). Left on, it keeps each request's
  path, status and request headers — the caller's IP address among them — for
  up to 7 days. That does not fit an app that promises no telemetry, so only
  the Worker's own lines above are kept. The cost is that an abuser cannot be
  traced to an address after the fact; turning the log on for a while is a
  one-line change and records from then on. Cloudflare's network still handles
  every request, addresses included, as any host does; the setting governs
  what is kept in this account.

`/api/projects`, a D1-backed API from an earlier experiment, is switched off.
The app never called it, it answered without a login, and anyone could write
to it. Its code is parked in `worker/projects.js`, which lists what must be
true before it is routed again.

## Dependency hygiene

- The dependency surface is deliberately small: React, Radix/shadcn primitives,
  Recharts, react-markdown, and the optional `@mlc-ai/web-llm` for on-device AI.
  There are no file-format parsers taking untrusted binary input.
- `npm audit` should be kept clean; review any new dependency against the
  no-backend, no-telemetry posture before adding it.

## Multi-tab / data-loss safety (not a classic vuln, but data integrity)

`createVault` (`src/lib/localdb/store.js`) refuses to overwrite an existing vault,
preventing a second tab from replacing the salt and orphaning all encrypted
records. Backups (`src/lib/backup.js`) are independently passphrase-encrypted.

## Regulatory applicability (SOC 2, HIPAA, FERPA, GDPR)

Institutional reviewers commonly ask about these frameworks. The honest answers
follow from the architecture: there is **no service organization behind this
app** — no server, no accounts, no vendor custody of user data. For AI-specific
frameworks (EU AI Act, NIST AI RMF, ISO/IEC 42001), see `AI-GOVERNANCE.md`.

- **SOC 2 — not applicable by architecture, and no attestation is claimed.**
  SOC 2 attests that a *service organization* safeguards customer data it
  holds. QCR Workbench holds nothing: all data stays in the user's
  browser, encrypted under a key only the user has. There is no organization
  to audit. The static-file host serving the build (Cloudflare) maintains its
  own SOC 2 attestations for its infrastructure, available from Cloudflare's
  compliance documentation.

- **HIPAA — the app is not designed for PHI; no BAA exists or is needed with
  the app itself.** Because no vendor ever receives or stores user data, there
  is no "business associate" relationship to gloss over. One real caveat: the
  **optional cloud AI features transmit scenario details (names, descriptions, computed figures) to the
  user's own chosen AI provider**. A user analyzing PHI-adjacent material is
  responsible for that provider relationship (including any BAA with the AI
  vendor) — or can avoid the question entirely by using the on-device AI
  options (WebLLM / Chrome built-in), which keep all text on the machine.

- **FERPA — same shape as HIPAA.** The app never transmits or stores education
  records off-device on its own; the only egress path is the user-initiated,
  user-configured AI call described above. Institutional users handling
  student data should apply their institution's rules to that choice of AI
  provider.

- **GDPR — the app has no controller/processor role over user content.** It
  collects no telemetry, sets no tracking identifiers, and processes personal
  data only on the user's device under the user's control. Users exporting
  data to a cloud AI provider are choosing their own processor. See
  `DATA-PRIVACY.md` for the full data-flow inventory.

None of the above are compliance *certifications* — they are architectural
statements about where data can and cannot go, verifiable from the source.
