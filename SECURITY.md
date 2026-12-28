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
  IV per encryption, key derived via PBKDF2-SHA-256 with 600,000 iterations
  (`CURRENT_ITERATIONS`) and a random 16-byte salt. Vaults and backups created
  by earlier versions used 250,000 iterations (`LEGACY_ITERATIONS`); each stores
  its own count, so they still open. Do not remove the legacy constant — it is
  the migration path, not dead code. Keys are never persisted in plaintext and
  exist in memory only while the vault is unlocked.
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
`src/lib/ai.js` calls OpenAI/Gemini/DashScope/Cerebras/Ollama directly from the
browser. This is a deliberate consequence of the local-first, bring-your-own-key
design: no backend ever holds a user's key. The user's own key is sent to the
user's own chosen provider over TLS. A backend proxy for these providers would
defeat the local-first model and move key custody to a server the user does not
control.

No provider goes through this app's own server. Until version 1.5 the hosted
site relayed a free, keyless model (`/api/ai` → Cloudflare Workers AI). A relay
puts user text on the server, which the Zero-Custody pattern this app
implements forbids (`docs/whitepaper-zero-custody.md`, property 5), so the
route, its binding and its settings were removed. `aiProvider.test.js` fails if
any source file posts to the site's own address, and `worker/__tests__/` fails
if the route or an AI binding returns. No prompt, to any provider, carries the
scenario's risk owner, which is usually a person's name.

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
a Cloudflare Worker and adds two endpoints. Both are public: there is no
login because there are no accounts. Each endpoint therefore bounds its own
work instead of trusting its caller. `worker/__tests__/` pins every limit
below, and each test fails if its guard is removed.

| Endpoint | What it does | Limits |
|---|---|---|
| `/api/health` | Liveness check | none needed |
| `/mcp` | The public calculation tools: pure functions over the bundled math, no data | 64 KB request; 10 calls per batch; 50,000 simulated years per request; 120 requests a minute per address |

What the limits do, and what they do not:

- **The per-address limit is approximate.** Cloudflare counts it separately
  in each of its locations, so it slows one source down rather than caps it.
  It is roomy on purpose: many users of one AI assistant can share a connector
  address. An IPv6 address is counted by its /64 network.
- **Neither endpoint receives anything from the app.** `/api/health` takes no
  input. `/mcp` computes on the numbers an outside AI assistant sends it; the
  app's own pages never call it.
- **A simulation is real CPU work.** Measured locally, the heaviest request
  `/mcp` accepts took about a second of CPU, and an ordinary one a few
  hundredths. The Workers Free plan allows 10 ms of CPU a request with some
  slack: ordinary simulations up to the cap run (checked on the live site),
  and a request far over is cut off by Cloudflare itself.
- **The Worker's code stores and logs nothing about a request's content or
  caller.** It writes to no database: D1 is bound but dormant. It logs a
  refusal by its reason only. Unexpected errors return a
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
- **Cloudflare's Network Error Logging is a zone setting, not part of this
  repo.** While it is on (Cloudflare's default), the site's responses carry
  `NEL` and `Report-To` headers that ask supporting browsers to report
  connection failures to Cloudflare: the page address and the kind of failure.
  Cloudflare states that it does not store the client address or share the
  reports. `DATA-PRIVACY.md` discloses it. It can be switched off in the zone's
  settings in the Cloudflare dashboard, after which that disclosure should be
  removed.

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
app** — no accounts and no vendor custody of user data. The hosted build does
run a server (the Worker above). It stores nothing a user enters, and the app
sends it nothing a user enters. For AI-specific frameworks (EU AI Act, NIST AI RMF,
ISO/IEC 42001), see `AI-GOVERNANCE.md`.

- **SOC 2 — not applicable by architecture, and no attestation is claimed.**
  SOC 2 attests that a *service organization* safeguards customer data it
  holds. QCR Workbench holds nothing: all data stays in the user's
  browser, encrypted under a key only the user has. There is no organization
  to audit. The static-file host serving the build (Cloudflare) maintains its
  own SOC 2 attestations for its infrastructure, available from Cloudflare's
  compliance documentation.

- **HIPAA — the app is not designed for PHI; no BAA exists with the app
  itself.** No vendor stores user data, so there is no stored-data "business
  associate" relationship to gloss over. One real caveat: the **optional cloud
  AI features transmit scenario details (names, descriptions, computed
  figures) to an AI provider**. With a bring-your-own-key provider, a user
  analyzing PHI-adjacent material is responsible for that provider
  relationship (including any BAA with the AI vendor). The on-device AI
  options (WebLLM / Chrome built-in) avoid the question entirely by keeping all
  text on the machine.

- **FERPA — same shape as HIPAA.** The app never transmits or stores education
  records off-device on its own; the only egress paths are the user-initiated
  AI calls described above. Institutional users handling student data should
  apply their institution's rules to their choice of AI provider.

- **GDPR — everything the app stores stays with the user.** It collects no
  telemetry, sets no cookies or tracking identifiers, and keeps personal data
  only on the user's device under the user's control. Users sending data to a
  cloud AI provider with their own key are choosing their own processor. The
  hosted site handles one thing in passing: a caller's network address, to
  deliver the app and for a short-lived rate-limit count on `/mcp`. This app
  stores and logs none of it. No user content reaches the site from the app.
  `DATA-PRIVACY.md` is the public privacy statement: it is linked from the first screen, readable at `/privacy` before
  any data is entered, and names who is responsible, the legal basis and
  visitors' rights. The operator's own working papers are in `docs/privacy/`.

- **California — the CCPA does not apply, and CalOPPA's requirements are met
  anyway.** The CCPA covers for-profit businesses above thresholds this project
  is nowhere near, and the site neither sells nor shares personal information.
  CalOPPA asks a commercial site that collects personally identifiable
  information to post a conspicuous privacy policy with specific contents. The
  site collects none, but the statement meets the list regardless: a link with
  the word "Privacy" on the first screen, what is collected and who receives
  it, an effective date, how changes are announced, and how "Do Not Track"
  signals are treated. Adding advertising, analytics or accounts would change
  both answers.

None of the above are compliance *certifications* — they are architectural
statements about where data can and cannot go, verifiable from the source.
