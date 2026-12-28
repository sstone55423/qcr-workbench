# Data Privacy

Effective date: 2026-12-27.

QCR Workbench is designed so that **your risk data cannot leave your device
without an action you take**. This document is the site's privacy statement:
the complete inventory of where data lives and every path it can travel.

It describes the app as hosted at qcr-workbench.org. A copy hosted somewhere
else works the same way in your browser, but what its host records is up to
that host.

## Who is responsible

QCR Workbench and the site qcr-workbench.org are operated by Scott Thomas
Stone, in the United States. For any privacy question or request, write to
support@qcr-workbench.org.

## Where data lives

| Data | Location | Protection |
|---|---|---|
| Projects, scenarios, estimates, treatments, snapshots, audit trail | Browser IndexedDB | AES-GCM-256, key derived from your passphrase (PBKDF2-SHA-256, 600,000 iterations, random salt). Stores created by earlier versions use 250,000 iterations and still open. |
| App settings, including AI API keys and your language | Same encrypted store (`AppSettings` record) | Same encryption; never in localStorage or plaintext |
| Store registry (workspace names, optional passphrase hints, which store was open last) | localStorage | Not encrypted. Contains **no** passphrases and **no** risk data. Anyone who can use this browser profile can read a hint, so never put the passphrase itself in one. |
| Theme, auto-lock minutes, tutorial progress, "welcome shown" flag, time of the last backup, the switch for in-browser assistant tools | localStorage | Not secret |
| Optional lock-screen email | localStorage | Written **only** if you enable "show on lock screen"; cleared when disabled |
| Backup folder choice | A separate small IndexedDB database | Not encrypted. A reference to the folder you picked, so the next backup goes to the same place. |
| The app's own files, and on-device AI model files | Browser cache | Not secret. No risk data. They let the app work offline. |

The derived encryption key exists only in memory while the vault is unlocked.
Locking the vault (manually or via auto-lock) discards it. **A forgotten
passphrase is unrecoverable** — there is no reset, no recovery email, no vendor
who can help. Export backups.

## Every network path, exhaustively

Two kinds of request happen without a click, and neither carries anything about
your work: fetching the app's own files, and (in some browsers) a network-error
report. Everything else below happens only when you start it.

### Opening the app

- **The app's files.** Your browser downloads the app from the site, keeps a
  copy so it works offline, and checks the site for a newer version when you
  open it. As with any website, the host sees your network address and browser
  type while it answers.
- **What the hosted site records.** qcr-workbench.org runs on Cloudflare. The
  site sets no cookies, loads no analytics and no third-party scripts, and has
  its per-request log switched off, so it keeps no record of your visit.
  Cloudflare's network still handles every request, as any host must.
- **Network-error reports.** If your browser cannot reach the site, it may send
  Cloudflare an automatic report: the page address and the kind of failure.
  This is a Cloudflare feature (Network Error Logging), not something the app
  does. Cloudflare states that it does not store your address and does not
  share the reports.

### AI calls (optional)

AI is off until you set it up. When you click an AI action, the app sends one
prompt to the one provider you chose. It never switches to another provider on
its own.

The prompt holds scenario text and already-computed figures: the scenario's
name, description, asset, threat and effect; its assumptions; the computed
results (expected loss, simulation statistics, treatment economics); and the
names of its treatments. It never holds the risk owner's name, your passphrase,
your API keys, your audit trail or anything from other scenarios.

| Provider you chose | Where the prompt goes |
|---|---|
| On-device: the built-in WebLLM model, or Chrome built-in AI | Nowhere. The model runs in your browser. |
| Local Ollama | To the address you entered, normally your own computer |
| Your own key: Anthropic, OpenAI, Google Gemini, Alibaba Qwen, Cerebras | **Directly from your browser to that provider**, authenticated with your key. This site's server is not involved. |
| Cloudflare Workers AI (free, no key; hosted site only) | To this site's server, which passes it to Cloudflare's AI service and hands back the answer |

**The free Cloudflare option is the only AI path that goes through this site's
server.** It is used only when you select it as the active provider, never
automatically, and the app asks you to confirm what follows before its first
use. For each request the server:

- passes the prompt to the model (Meta's Llama 3.3 70B, run by Cloudflare) and
  returns the answer;
- keeps no copy of the prompt or the answer and writes neither to a log;
- adds one to a daily count of requests, which is a date and a number and
  nothing about who asked or what was asked;
- uses your network address for a count that lasts about a minute, to limit
  bursts. The address is not stored.

Cloudflare states that it does not use this content to train AI models and does
not keep prompts or answers once a request has been served (see its Workers AI
privacy page, developers.cloudflare.com/workers-ai/platform/privacy). You have
no agreement of your own with Cloudflare for this option, so **do not use it
for confidential, regulated or personal information**. Use an on-device option
or your own provider for that.

The site's operator can switch this option off for visitors in the European
Economic Area, the United Kingdom and Switzerland. Where it is off, the app
says so, and every other option still works.

### On-device model downloads (optional)

- **Built-in WebLLM model**: its files download once from Hugging Face and
  GitHub, and the browser caches them.
- **Chrome built-in AI**: Chrome downloads its own model from Google.

These are downloads to your device. Nothing about your scenarios is sent.

### AI assistants you connect (optional)

Neither is used unless you set it up; the MCP guide under Help explains how.

- **Remote tools** (`/mcp`, hosted site only): an assistant you connect sends
  the numbers you give it to this site's server, which calculates and answers.
  The server cannot read your vault, stores nothing and logs none of it. It
  applies the same short-lived burst limit to the caller's address. What the
  assistant keeps is up to the assistant.
- **In-browser tools** (WebMCP, experimental): your browser's own AI agent can
  run the same calculations on the page, list the scenarios in the open project
  (name, owner and expected loss) and move between steps. The app sends this
  nowhere, but the agent may pass what it reads to its own AI service.

### Links you click

Help and the lock screen have ordinary links: the FAIR Institute, GitHub,
Ko-fi, ORCID and a support email address. "Report an issue" opens a draft in
your own email program holding your description, the app version, your language
and your browser type. You send it yourself.

### Nothing else

The app has no telemetry, no analytics, no advertising and no error reporting
of its own. The UI fonts (Inter, Source Serif 4) are **self-hosted** in the
bundle, so the page makes no request to Google Fonts or any other third party.

## The personal data this site handles

Your risk data is not on this list, because the site never receives it. The
site handles only this:

- **Your network address and browser type**, to deliver the app. The site
  keeps neither.
- **Your network address, when you use the free AI or the remote tools**, to
  limit bursts. It is counted for about a minute and then dropped.
- **The text of a prompt sent through the free Cloudflare option**, to return
  an answer. It is not kept.
- **An email you choose to send to the support address**, to answer you. It is
  kept only as long as the exchange needs.

Under the EU and UK General Data Protection Regulation (GDPR), the legal basis
for all of this is the operator's legitimate interest in providing a service
you asked for and keeping it available (Article 6(1)(f)).

Cloudflare, Inc. hosts the site and runs the free AI model, as a processor
under its data processing addendum. No one else receives this data. None of it
is sold, shared for advertising or used to profile you, and no decision about
you is made by automated means.

The operator and Cloudflare are in the United States. Cloudflare relies on the
EU–US Data Privacy Framework, with standard contractual clauses as the
fallback.

## Your rights

Under the GDPR you can ask for a copy of your personal data, ask for it to be
corrected or deleted, ask for its use to be restricted, or object to its use.
You can also complain to the data protection authority where you live. Because
the site keeps nothing that identifies you, there is normally nothing to hand
over, correct or delete, but every request sent to the address above gets an
answer within one month.

The app is not meant for children under 16 and asks for no one's age.

## California

The site does not sell personal information and does not share it for
advertising. Through the app it collects no personally identifiable
information: no names, no email addresses, no accounts. It does not track you
over time or across other sites, so a "Do Not Track" or Global Privacy Control
signal changes nothing: there is nothing to switch off. No other party collects
information about your activity through this site.

## Backups and exports

Backups and exports are files written where you choose on your own device. The
app uploads them nowhere.

- **Encrypted backup** (recommended): a JSON file encrypted under a passphrase
  you choose (same PBKDF2 + AES-GCM scheme). It holds everything, saved API
  keys included. Safe to store anywhere.
- **Unencrypted backup** (opt-in, warned): plaintext JSON of everything,
  including saved API keys. Offered only as a last-resort safeguard against a
  forgotten passphrase. Treat it like a password file.
- **Report (.md), audit log (.txt/.doc), scenario CSV**: plaintext by nature —
  they are the point of the export. Share deliberately.

## Your responsibilities

- Choose a strong passphrase; it is the entire security boundary.
- If your scenarios contain regulated, confidential or personal information,
  use on-device AI or no AI, and handle exports accordingly. Do not send such
  content through the free Cloudflare option.
- On shared machines, use the auto-lock (Settings → Security) and lock the
  vault when stepping away.

## Changes to this statement

The current statement is always the one shown here and at
qcr-workbench.org/privacy. When it changes in a way that matters, the effective
date at the top changes, and the change is recorded in the project's public
history on GitHub.

For the security engineering details (CSP, crypto parameters, regulatory
framing), see `SECURITY.md`.
