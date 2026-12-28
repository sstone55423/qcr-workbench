# Record of processing activities

The operator's record under GDPR Article 30(1) for the hosted site
qcr-workbench.org. It is kept here so that it changes in the same commit as the
code it describes. The public statement for visitors is
[`DATA-PRIVACY.md`](../../DATA-PRIVACY.md); this is the working paper behind
it.

Last reviewed: 2026-12-27. Review it whenever a change touches where data goes,
and at least once a year.

## Who is responsible

| | |
|---|---|
| Controller | Scott Thomas Stone, United States |
| Contact | support@qcr-workbench.org |
| Representative in the EU or UK (Article 27) | None appointed. See "Open decisions". |
| Data protection officer | None. Not required: no public authority, no large-scale monitoring, no large-scale sensitive data. |

## What is processed

The app's risk data is not in this table. It is encrypted in the user's own
browser and never reaches the site.

| Activity | Whose data | What data | Why | Who receives it | Kept for |
|---|---|---|---|---|---|
| Serving the app | Visitors | Network address, browser type, the request itself | Deliver the app | Cloudflare (processor) | Not kept by the operator. The per-request log is off. |
| Burst limiting on `/mcp` | Callers of that endpoint | Network address, or the /64 network of an IPv6 address | Keep the service available | Cloudflare (processor) | About a minute, as a counter. Not stored. |
| Calculation tools (`/mcp`) | Whoever runs the AI assistant that calls them | The numbers and search text the assistant sends | Compute and answer | None beyond the host | Not kept. Not logged. |
| Support email | People who write in | Name, email address, the message | Answer them | The mailbox provider | Until the matter is closed, then deleted at the next yearly review |
| Network-error reports | Visitors whose browser cannot reach the site | Page address, kind of failure; Cloudflare derives network and rough location from the address | Cloudflare's own network monitoring | Cloudflare | Cloudflare's decision. See "Open decisions". |

Legal basis for every row: legitimate interests, Article 6(1)(f): providing a
service the person asked for and keeping it available.

## What keeps personal data out

- The app never sends a scenario's risk owner to any AI provider.
- No AI prompt passes through the site. The free hosted AI that relayed
  prompts was removed in app version 1.5 (2026-12-28).
- No cookies, no analytics, no third-party scripts, no accounts.

## Processors and transfers

| Processor | Role | Terms | Transfer safeguard |
|---|---|---|---|
| Cloudflare, Inc. (United States) | Hosting, the Worker | Data Processing Addendum, incorporated by the Self-Serve Subscription Agreement. Version 6.4, effective 2026-04-03, was current at the last review. | EU–US Data Privacy Framework, with standard contractual clauses as the fallback |

The operator is also in the United States.

## Security measures

TLS with HSTS. A strict Content-Security-Policy. Nothing a user enters is
stored on the server. Request size, batch size, simulation size and burst
limits on the public endpoint, each pinned by a test. The per-request log is
off. Details are in [`SECURITY.md`](../../SECURITY.md).

## Impact assessment screening

A data protection impact assessment (Article 35) is not required. The
processing is small in scale, involves no special categories by design, does no
monitoring or profiling and makes no automated decisions. Re-screen if accounts,
payments, analytics or server-side storage are ever added.

## Open decisions

1. **Representative in the EU and UK.** Article 27 requires one for an operator
   outside the EU that offers a service to people in it, unless the processing
   is occasional, low-risk and involves no large-scale sensitive data. The
   processing here is low-risk, but an always-on site is hard to call
   occasional. Decide with a lawyer whether to appoint a representative or to
   rely on the exemption, and record the reasoning here.
2. **Network Error Logging.** It is a Cloudflare zone default. Switching it off
   in the Cloudflare dashboard removes the last row of the table above. Then
   remove its paragraph from `DATA-PRIVACY.md` (seven languages) and its bullet
   from `SECURITY.md`.
3. **Who the controller is once the software is sold.** If a business sells
   subscriptions, that business becomes responsible for customer data, and
   this record, the public statement and the processor list all change.
