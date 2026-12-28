# AI Governance

QCR Workbench can optionally use AI models. Under the framing of the NIST AI
RMF, ISO/IEC 42001, and the EU AI Act, this application is a **deployer** of
third-party general-purpose models, not a provider: it ships no model and
trains nothing, and the user chooses every model that is used. For most
providers the user also supplies the credentials. The one exception is the
hosted site's free option, where the site's operator makes a third-party model
available without a key (principle 5).

## Principles (enforced in code, not just policy)

1. **AI never does the math.** Every quantitative result — FAIR decomposition,
   expected loss, Monte Carlo statistics, treatment economics — is computed
   deterministically in `src/lib/qcr/`. AI prompts *embed* the already-computed
   figures (`src/lib/qcr/aiFeatures.js`) and instruct the model not to invent
   or recompute numbers. An AI outage changes nothing about the analysis.
2. **Human in the loop for anything entering the model.** AI-suggested scoping
   assumptions are staged in the UI and enter the scenario only when the user
   accepts each one individually. The AI narrative is a labeled draft attached
   to the report; it never modifies estimates, results, or scenario scoping.
3. **Transparency and provenance** (EU AI Act Art. 50 pattern). Every AI output
   is rendered with an explicit AI-disclosure banner; the provider, model, and
   timestamp are stamped on the stored narrative, shown in the UI, written to
   the audit log, and included in the downloaded report's disclosure block.
4. **Staleness detection.** The narrative stores a hash of the inputs it was
   drafted from; if the model or assumptions change afterward, the UI flags the
   narrative as stale until it is redrafted (and FAIR-estimate edits clear it
   outright).
5. **Privacy by architecture.** With the user's own key, AI calls go directly
   from the browser to the user's chosen provider — no proxy, no middleman, no
   logging layer. Fully local options (WebLLM over WebGPU, Chrome built-in AI,
   local Ollama) are first-class and keep all content on-device. One opt-in
   exception exists on the hosted site: the free, keyless Cloudflare Workers AI
   option sends the prompt through the site's own server to Cloudflare. That
   server keeps no copy of the prompt or the answer and logs neither. The app
   asks the user to confirm this before the option's first use, and the site's
   operator can switch the option off for visitors in Europe. No prompt, to any
   provider, carries the risk owner's name. See `DATA-PRIVACY.md`.
6. **No silent rerouting.** A provider the user picks is used or the call
   fails; the app never falls through to another one, so a prompt cannot go
   somewhere the user did not choose. On "Auto" the app uses the first provider
   the user has set up, and it never chooses the free Cloudflare option.
7. **Auditability.** Each AI generation writes an `AuditEvent` (category `ai`)
   naming the provider, so a reviewer can reconstruct what was AI-assisted.

## What AI is used for

| Feature | Input sent | Output handling |
|---|---|---|
| Executive narrative draft | Scenario scoping text + computed figures | Stored with provenance + inputs hash; rendered with disclosure; appended to report export under an explicit disclosure heading |
| Assumption suggestions | Scenario scoping text + existing assumptions + retrieved similar sample scenarios (bundled reference content) | Staged; each suggestion requires explicit user acceptance |
| Treatment suggestions | Scenario scoping text + computed baseline figures + existing treatment names + retrieved control-catalog entries (bundled reference content) | Staged; accepting a suggestion opens it pre-filled in the treatment form for the analyst to review, adjust, and explicitly save (audit-logged); treatment economics are always recomputed deterministically from what is saved |
| Connection test (Settings) | A fixed test sentence; no scenario content | Shows whether the provider answered; nothing is saved |

Suggestion prompts are grounded by retrieval over reference content **bundled
with the app** (sample scenarios and a curated control catalog with typical
effectiveness ranges — planning heuristics, not measurements). Retrieval is
deterministic lexical matching in the browser: no external knowledge service is
called, nothing extra leaves the device, and retrieved text reaches the model
only inside the same user-initiated prompt. Grounding does not change the
rules above — drafted numbers remain drafts until a human reviews and saves
them.

## What AI is **not** used for

- Estimating or modifying the five FAIR factors
- Any calculation, simulation, or comparison
- Anything automatic or scheduled — every AI call is a user click

## AI assistants that use the Workbench (MCP)

The Workbench also offers its calculations as tools that an outside AI
assistant can call: a remote MCP server on the hosted site, and experimental
in-browser WebMCP tools. This is principle 1 seen from the other side. The
assistant supplies the inputs and receives figures computed by the same
deterministic functions the app uses, so it never has to estimate a number
itself.

- The remote tools are pure calculations. They cannot read or change anything
  the user has stored.
- The in-browser tools can also list the open project's scenarios and move
  between steps. They cannot change an estimate or save anything.
- Neither is used unless the user connects an assistant or switches the
  in-browser tools on.

## Residual risks the user accepts

- **Model error**: narratives can mischaracterize the computed results; the
  disclosure banner says so, and the numbers in the report tables remain
  authoritative. The same goes for what a connected assistant says about the
  figures the tools return.
- **Provider exposure**: using a cloud provider sends scenario text to that
  provider under the user's own agreement with them. The free Cloudflare option
  has no such agreement: the text passes through the hosted site's server to
  Cloudflare under the site operator's account. Regulated, confidential or
  personal content should use the on-device options.
- **Shared free service**: the free option has a daily allowance shared by
  every visitor and can be busy or used up. No part of the analysis depends on
  it.
