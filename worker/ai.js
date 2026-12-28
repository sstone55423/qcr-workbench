// POST /api/ai — the free, keyless AI provider ("Cloudflare Workers AI" in
// Settings). A browser cannot call the AI binding itself, so the app posts one
// prompt here — { prompt } — and gets the model's text back as { text }.
// Governance is unchanged: the prompt already embeds the computed figures; the
// model only writes prose around them.
//
// Structured answers are asked for in the prompt and parsed by the app
// (parseResult in src/lib/ai.js), not with Workers AI's JSON mode. Measured
// against this model on 2026-12-27: JSON mode returned the suggestion lists
// EMPTY unless their schema set minItems, and narratives took about twice as
// long; plain text gave complete answers whose one defect — raw line breaks
// inside strings, in some narratives — the app's parser repairs.
//
// Anyone can call a public URL, and every call spends this account's Workers
// AI allowance, so the route is bounded four ways:
//
//   1. It answers only this site's own pages (isSameOrigin). That stops other
//      websites borrowing it; it does not stop a script, hence the rest.
//   2. The request, the prompt and the answer each have a size cap, which
//      together cap what one call can cost.
//   3. Each caller address gets a burst limit (AI_LIMITER in wrangler.jsonc).
//   4. The whole service has a daily allowance, counted in D1. This is the
//      hard ceiling on spend; the other three only make it harder to reach.
//
// Prompts and answers are never logged or stored. The daily count is a date
// and a number (migrations/0002_ai_usage.sql).
//
// One more switch is about privacy law, not cost: AI_EUROPE (wrangler.jsonc).
// Set to "off", the route refuses callers whose apparent country is in the
// European Economic Area, the United Kingdom or Switzerland, for an operator
// who would rather not handle prompts from there at all. Every other AI
// provider still works for those callers, because none of them comes here.

import { fail, json, readJson, isJsonRequest, isSameOrigin, withinRateLimit } from './http.js';

const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

// The app's largest prompt for a bundled sample is about 8,000 characters (a
// treatment suggestion with six catalog entries); this leaves room for
// scenarios with much longer descriptions and assumption lists. With the
// answer cap it stays inside the model's 24,000-token context even for scripts
// that use about two characters a token. worker/__tests__ checks every
// bundled sample's requests against these caps.
export const MAX_PROMPT_CHARS = 24_000;
// Safety net for the raw request: a prompt at the cap in a three-byte script,
// plus JSON quoting.
export const MAX_BODY_BYTES = 100_000;
// Without this the model stops at its own default of 256 tokens, which cuts
// the app's JSON answers off part-way: measured answers ran to roughly 325–565
// tokens for an English narrative and 370–460 for a suggestion list, and other
// languages run longer.
export const MAX_OUTPUT_TOKENS = 2_048;
// Requests passed to the model per UTC day, across all visitors, when
// AI_DAILY_LIMIT is not set in wrangler.jsonc.
export const DEFAULT_DAILY_LIMIT = 300;

// The 27 EU member states, the rest of the EEA (Iceland, Liechtenstein,
// Norway), the United Kingdom and Switzerland, plus the parts of EU states
// that have a country code of their own (Åland and the French overseas
// departments). Cloudflare reports the caller's country as request.cf.country
// and flags EU members with request.cf.isEUCountry; both are checked, so a
// state joining the EU is covered before this list is updated.
const EUROPE = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE',
  'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO', 'GB', 'CH',
  'AX', 'GF', 'GP', 'MQ', 'RE', 'YT', 'MF',
]);

// A caller whose country is unknown is let through: the switch narrows where
// the service is offered, it is not an access control.
export function inEurope(request) {
  const cf = request.cf || {};
  return cf.isEUCountry === '1' || EUROPE.has(String(cf.country || '').toUpperCase());
}

const europeIsOff = (env) => String(env.AI_EUROPE ?? 'on').trim().toLowerCase() === 'off';

// English fallbacks. The app shows its own translation of each `code`.
const REFUSALS = {
  origin: [403, 'This AI service only answers the QCR Workbench app itself.'],
  content_type: [415, 'Send the request as application/json.'],
  region: [451, 'The free AI is not offered where you are. Choose another AI provider in Settings.'],
  off: [503, 'The free AI is switched off. Choose another AI provider in Settings.'],
  busy: [429, 'The free AI is busy. Wait a minute and try again.'],
  too_long: [413, 'This request is too long for the free AI. Shorten the scenario description or assumptions, or choose another AI provider in Settings.'],
  prompt_required: [400, 'A prompt is required.'],
  daily_limit: [429, 'The free AI has reached its limit for today. It starts again at midnight UTC. You can also choose another AI provider in Settings.'],
  unavailable: [503, 'The free AI is not available right now. Try again later, or choose another AI provider in Settings.'],
};

// Refusals are logged by reason only — never the prompt, never the caller.
function refuse(code, headers) {
  const [status, message] = REFUSALS[code];
  console.warn(JSON.stringify({ message: 'ai_refused', reason: code }));
  return fail(status, message, { code, headers });
}

function dailyLimit(env) {
  const configured = Number.parseInt(env.AI_DAILY_LIMIT ?? '', 10);
  return Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_DAILY_LIMIT;
}

// Adds one to today's count and reports whether that was allowed. The update
// only happens while the count is below the limit, and RETURNING yields a row
// only when a row was written — so "no row" means the day is used up. One
// statement, so concurrent requests cannot both take the last place.
const TAKE_DAILY_PLACE = `
  INSERT INTO ai_usage (day, requests) VALUES (?1, 1)
  ON CONFLICT(day) DO UPDATE SET requests = requests + 1 WHERE requests < ?2
  RETURNING requests`;

async function takeDailyPlace(db, limit) {
  const day = new Date().toISOString().slice(0, 10); // UTC, like the Workers AI allowance
  const row = await db.prepare(TAKE_DAILY_PLACE).bind(day, limit).first();
  return row !== null;
}

export async function handleAi(request, env, url) {
  if (request.method !== 'POST') return fail(405, 'method not allowed', { headers: { allow: 'POST' } });
  if (!isSameOrigin(request, url)) return refuse('origin');
  if (!isJsonRequest(request)) return refuse('content_type');

  const limit = dailyLimit(env);
  if (limit === 0) return refuse('off');
  // Before the body is read: a prompt from a place the service is not offered
  // in should not be taken in at all.
  if (europeIsOff(env) && inEurope(request)) return refuse('region');
  if (!(await withinRateLimit(env.AI_LIMITER, request))) return refuse('busy', { 'retry-after': '60' });

  const body = await readJson(request, MAX_BODY_BYTES);
  if (body.error === 'too_large') return refuse('too_long');
  const prompt = body.value?.prompt;
  if (typeof prompt !== 'string' || !prompt.trim()) return refuse('prompt_required');
  if (prompt.length > MAX_PROMPT_CHARS) return refuse('too_long');

  // Last, so a request refused above never uses up one of the day's places.
  // If the count cannot be kept, the route stays shut: an optional feature
  // being down is better than an uncounted one.
  let allowed;
  try {
    allowed = await takeDailyPlace(env.DB, limit);
  } catch (err) {
    console.error(JSON.stringify({ message: 'ai_usage_count_failed', error: String(err?.message || err) }));
    return refuse('unavailable');
  }
  if (!allowed) return refuse('daily_limit');

  let out;
  try {
    out = await env.AI.run(MODEL, {
      messages: [{ role: 'user', content: prompt }],
      max_tokens: MAX_OUTPUT_TOKENS,
    });
  } catch (err) {
    const detail = String(err?.message || err);
    console.error(JSON.stringify({ message: 'ai_run_failed', error: detail }));
    // Workers AI's own account-level refusals, said the same way as ours.
    if (/daily free allocation/i.test(detail)) return refuse('daily_limit');
    if (/capacity temporarily exceeded/i.test(detail)) return refuse('busy', { 'retry-after': '60' });
    return refuse('unavailable');
  }
  // When the model's text happens to be valid JSON, the binding hands back the
  // parsed value instead of the text. The app is promised text either way.
  const answer = out?.response;
  return json({ text: answer == null ? '' : typeof answer === 'string' ? answer : JSON.stringify(answer) });
}
