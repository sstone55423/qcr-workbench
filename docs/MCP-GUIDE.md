# Using AI assistant tools (MCP)

QCR Workbench publishes its FAIR risk math as tools an AI assistant can call over
the **Model Context Protocol (MCP)**. Because the assistant *calls the tools*
instead of estimating, every figure it reports is produced by the same audited
math this app uses — it cannot invent an ALE. There are two ways to connect.

## 1 · Remote MCP server (e.g. Claude)

Add this URL as an MCP connector in your assistant:

```
https://qcr-workbench-v2.sstone55423.workers.dev/mcp
```

It's a public, read-only calculation service — no sign-in required. Because it
is open to everyone, it limits how much one request can ask for: simulations
run up to 50,000 iterations here (the app itself goes to 1,000,000). In Claude,
open **Settings → Connectors → Add custom connector**, paste the URL, and enable
the tools. (If the pretty domain has been cut over, `https://qcr-workbench.org/mcp`
works too.)

## 2 · WebMCP (in-browser agent)

If your browser supports WebMCP (Microsoft Edge 147+, or Chrome with the origin
trial), the same tools are also registered *inside this page*, so a browser agent
can run them locally — **nothing leaves your browser**. To turn it on, open the
browser console on this site and run:

```js
localStorage.setItem('qcr.webmcp', '1');
```

then reload. A browser agent then also gets two tools that operate the app: list
the open project's scenarios, and jump to a workbench step.

## The tools

| Tool | What it does |
|---|---|
| `compute_ale` | Deterministic annualized loss expectancy |
| `simulate_scenario` | Monte Carlo loss distribution (mean, P90/P95/P99) |
| `evaluate_treatment` | Cost-benefit of a control (net benefit, ROC) |
| `optimize_controls` | Best control mix under a budget |
| `sensitivity_analysis` | Which input drives the risk (tornado) |
| `calibrate_estimate` | Turn a 90% range — and your most likely value, if you have one — into a three-point estimate |
| `search_fair_kb` | Search the bundled knowledge base: compromise-type write-ups with incident references, the control catalog (framework citations, typical effectiveness ranges), and sample scenarios |
| `validate_model` | Check that a FAIR model is well-formed |

## A worked example

Paste this FAIR model to your assistant:

```json
{
  "threat_event_frequency":      { "minimum": 0.5,   "most_likely": 1,      "maximum": 3 },
  "vulnerability":               { "minimum": 0.1,   "most_likely": 0.3,    "maximum": 0.6 },
  "primary_loss":                { "minimum": 50000, "most_likely": 150000, "maximum": 600000 },
  "secondary_loss":              { "minimum": 10000, "most_likely": 40000,  "maximum": 200000 },
  "secondary_loss_probability":  { "minimum": 0.1,   "most_likely": 0.3,    "maximum": 0.5 }
}
```

Then ask:

> *"Use compute_ale on this FAIR model, then simulate it at 20,000 iterations with seed 42."*

You should get an **ALE of about $89,788** and a simulated mean of about
$87,000 — the same figure to within sampling error at 20,000 iterations. If the
assistant reproduces that exact ALE, it really called the tool rather than
guessing.

Chain the tools for a full assessment in one request:

> *"I face 1–3 ransomware events a year, 20–40% of them become losses, and the
> primary loss is \$1–4M. Calibrate those into a FAIR model, validate it, compute
> the ALE, and simulate it."*

## Three more examples, set around published figures

Each model below takes one or two published figures as an anchor and builds
ranges around them. The ranges are illustrations, not findings: a real
analysis uses your own organization's estimates. They are useful for checking
that an assistant is calling the tools, because each has one right answer.

Ask: *"Use compute_ale on this FAIR model."*

**1 · Ransomware at a hospital.** Anchors: IBM's Cost of a Data Breach Report
2024 put the average healthcare breach at \$9.77 million, used here as the
top of the primary loss. Sophos's State of Ransomware 2024 reported a median
ransom payment of \$2.0 million, used as the most likely secondary loss.

```json
{
  "threat_event_frequency":      { "minimum": 0.5,     "most_likely": 1,       "maximum": 3 },
  "vulnerability":               { "minimum": 0.15,    "most_likely": 0.35,    "maximum": 0.65 },
  "primary_loss":                { "minimum": 1000000, "most_likely": 3000000, "maximum": 9770000 },
  "secondary_loss":              { "minimum": 200000,  "most_likely": 2000000, "maximum": 4400000 },
  "secondary_loss_probability":  { "minimum": 0.2,     "most_likely": 0.4,     "maximum": 0.7 }
}
```

Expected: **ALE \$2,140,417** (0.46 loss events a year, \$4,670,000 per
event).

**2 · Card-data breach at a large retailer.** Anchors: Target's annual reports
on its 2013 breach of about 40 million payment cards. Net expense after
insurance stood at \$162 million two years on, used as the most likely
primary loss. Gross expense reached \$292 million (\$202 million net) by
fiscal 2016, used as the top.

```json
{
  "threat_event_frequency":      { "minimum": 0.05,     "most_likely": 0.2,       "maximum": 0.5 },
  "vulnerability":               { "minimum": 0.05,     "most_likely": 0.2,       "maximum": 0.5 },
  "primary_loss":                { "minimum": 15000000, "most_likely": 162000000, "maximum": 292000000 },
  "secondary_loss":              { "minimum": 5000000,  "most_likely": 60000000,  "maximum": 150000000 },
  "secondary_loss_probability":  { "minimum": 0.3,      "most_likely": 0.6,       "maximum": 0.9 }
}
```

Expected: **ALE \$10,057,500** (0.05 loss events a year, \$198,666,667 per
event). This is a rare, very large loss, so a simulated mean moves more from
one seed to the next than in the other examples. Agreement to within a few
percent at 20,000 iterations is normal here.

**3 · Business email compromise.** Anchor: the FBI's Internet Crime Report
2023 counted 21,489 complaints and about \$2.9 billion in losses, an average
near \$135,000, used as the most likely primary loss.

```json
{
  "threat_event_frequency":      { "minimum": 3,     "most_likely": 10,     "maximum": 40 },
  "vulnerability":               { "minimum": 0.005, "most_likely": 0.02,   "maximum": 0.08 },
  "primary_loss":                { "minimum": 10000, "most_likely": 135000, "maximum": 500000 },
  "secondary_loss":              { "minimum": 5000,  "most_likely": 30000,  "maximum": 200000 },
  "secondary_loss_probability":  { "minimum": 0.1,   "most_likely": 0.3,    "maximum": 0.6 }
}
```

Expected: **ALE \$73,098** (0.38 loss events a year, \$192,153 per event).

---

*This guide is in English, which is the authoritative version.*
