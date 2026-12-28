# Privacy requests and incidents

What the operator of qcr-workbench.org does when someone asks about their data,
and when something goes wrong. Short on purpose: the site keeps almost nothing,
so most answers are short too.

## A request from an individual

Requests arrive at support@qcr-workbench.org. The public statement promises an
answer within one month.

1. **Log it** the day it arrives: date, what was asked, and the date an answer
   is due. Keep this log outside the repository.
2. **Work out what is held.** For this site the honest answer is nearly always
   the same:
   - The site holds nothing that identifies a visitor. There are no accounts,
     no cookies and no per-request log.
   - The one place personal data sits is the support mailbox, if the person has
     written before.
3. **Answer in plain words.**
   - Access: say what is held (earlier emails, if any) and send copies.
   - Deletion: delete the earlier emails and say so.
   - Correction, restriction or objection: there is normally nothing to act on;
     say why.
   - Risk data: explain that it is encrypted on their own device and the
     operator cannot read, send or delete it. They can delete it themselves by
     removing the data store on the first screen.
4. **Tell them they may complain** to the data protection authority where they
   live.
5. **Do not ask for identity documents.** Replying to the address the request
   came from is enough for what is held here.

## An incident

Something counts as an incident if personal data may have been exposed, lost or
changed. The realistic cases:

| What happened | What could be exposed |
|---|---|
| The support mailbox is compromised | Names, email addresses and messages of people who wrote in |
| The Cloudflare account, or the deploy path, is compromised and a changed build is served | Whatever visitors type after that point, passphrases included. Nothing from before it. |
| A change accidentally logs prompts or addresses | Prompt text or network addresses in Cloudflare's logs |

What to do, in order:

1. **Contain.**
   - Changed build: roll the Worker back to the last good version, then change
     the Cloudflare credentials.
   - Free AI suspected: set `AI_DAILY_LIMIT` to `"0"` and deploy. That switches
     the route off.
   - Mailbox: change its password and end other sessions.
2. **Write down** what happened, when it was noticed, what data and roughly how
   many people. Start this record immediately; it is required whatever comes
   next.
3. **Decide whether to notify.** Under the GDPR, a breach that is likely to put
   people at risk goes to a data protection authority within 72 hours of being
   noticed. With no office in the EU there is no single authority to tell, so
   get a lawyer's advice the same day.
4. **Tell the people affected** if the risk to them is high. The site has no
   accounts, so it cannot write to its users. Use a notice on the first screen
   and in the repository, and write directly to anyone in the support mailbox.
5. **Fix the cause**, and add a test that would have caught it.

## Changing the privacy statement

`DATA-PRIVACY.md` is a public promise.

- Change it in the same commit as the code that changes where data goes.
- Update the effective date at the top.
- Carry the change into all six translations in `docs/i18n/`. The tests in
  `src/lib/__tests__/docsI18n.test.js` fail until the sections, lists, code
  terms and numbers match.
- Update [`RECORD-OF-PROCESSING.md`](RECORD-OF-PROCESSING.md) to match.
