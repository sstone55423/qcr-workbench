-- Daily count of requests passed to the free AI (/api/ai): one row per UTC day.
--
-- This is the hard ceiling on what the keyless AI provider can cost. The
-- Worker adds 1 before each model call and refuses once the day's allowance
-- (AI_DAILY_LIMIT in wrangler.jsonc) is used up — see worker/ai.js.
--
-- It holds a date and a number. No prompts, no answers, no addresses: nothing
-- about who asked or what they asked.

CREATE TABLE IF NOT EXISTS ai_usage (
  day       TEXT PRIMARY KEY,               -- UTC date, YYYY-MM-DD
  requests  INTEGER NOT NULL DEFAULT 0
);
