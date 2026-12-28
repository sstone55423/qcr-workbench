// Provider-agnostic AI invocation. Dispatches to the configured provider,
// defaulting to the first provider in order that has credentials.

import { appSettings } from '@/lib/localdb/store';
import { invokeClaude } from '@/lib/anthropic';
import { aiLanguageDirective, translate } from '@/lib/i18n';
import { nanoSupported, nanoUsable, primeNanoAvailability, invokeNano, invokeWebLLM } from '@/lib/localAI';

export const AI_PROVIDERS = [
  { id: 'anthropic', label: 'Claude (Anthropic)' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'gemini', label: 'Gemini (Google)' },
  { id: 'ollama', label: 'Local (Ollama)' },
  { id: 'qwen', label: 'Qwen (DashScope)' },
  { id: 'cerebras', label: 'Cerebras' },
  // On-device, no key. A configured cloud key still wins auto over these.
  { id: 'nano', label: 'Chrome Built-in (Gemini Nano)' },
  { id: 'webllm', label: 'Built-in AI (on-device)' },
  // Free, keyless, server-side (routes through this app's Worker → Workers AI).
  // OPT-IN ONLY: never chosen by auto, because it sends the prompt to this
  // app's own server — see hasCredentials.
  { id: 'cloudflare', label: 'Cloudflare Workers AI (free)' },
];

export function hasCredentials(providerId, s) {
  if (providerId === 'anthropic') return !!s.anthropic_key;
  if (providerId === 'openai') return !!s.openai_key;
  if (providerId === 'gemini') return !!s.gemini_key;
  if (providerId === 'ollama') return !!s.ollama_url;
  if (providerId === 'qwen') return !!s.qwen_key;
  if (providerId === 'cerebras') return !!s.cerebras_key;
  // 'nano' counts as "available" only when the browser reports it usable, so a
  // keyless user auto-defaults to it (and never to an unusable Nano).
  if (providerId === 'nano') return nanoUsable();
  if (providerId === 'webllm') return !!s.webllm_model;
  // Keyless, but it routes the prompt through this app's own server, so it is
  // available ONLY when the user has explicitly selected it AND confirmed the
  // notice beside the setting (cloudflare_ack_at records when) — it must never
  // be an automatic fallback. (In a plain Vite dev server there's no /api/ai.)
  if (providerId === 'cloudflare') return s.ai_provider === 'cloudflare' && !!s.cloudflare_ack_at;
  return false;
}

// True when the user picked a specific provider (anything but auto).
const explicitChoice = (s) => !!s.ai_provider && s.ai_provider !== 'auto';

// An explicit choice is honored or fails — it never falls through to another
// provider, so a prompt can't silently go somewhere the user didn't pick
// (e.g. on-device selected but not set up yet). Only 'auto' searches the list.
export function resolveProvider(s) {
  if (explicitChoice(s)) return hasCredentials(s.ai_provider, s) ? s.ai_provider : null;
  const found = AI_PROVIDERS.find(p => hasCredentials(p.id, s));
  return found ? found.id : null;
}

// Chrome's on-device AI reports availability asynchronously; when nothing has
// resolved yet and Nano could be the answer (auto, or Nano chosen), wait for
// the probe and resolve again so the first call doesn't lose the race.
async function resolveProviderAsync(s) {
  let provider = resolveProvider(s);
  if (!provider && nanoSupported() && (!explicitChoice(s) || s.ai_provider === 'nano')) {
    await primeNanoAvailability();
    provider = resolveProvider(s);
  }
  return provider;
}

// Best-effort model label per provider, for provenance/accountability records.
const PROVIDER_MODELS = {
  anthropic: () => 'Claude',
  openai: () => 'gpt-4o',
  gemini: () => 'gemini-2.5-flash',
  qwen: () => 'qwen-plus',
  cerebras: () => 'llama-3.3-70b',
  ollama: (s) => s.ollama_model || 'llama3.1',
  nano: () => 'Gemini Nano (on-device)',
  webllm: (s) => s.webllm_model || 'on-device model',
  cloudflare: () => 'Llama 3.3 70B (Cloudflare Workers AI)',
};

export function describeAI(providerId, s) {
  const label = AI_PROVIDERS.find(p => p.id === providerId)?.label || providerId || 'AI';
  const fn = PROVIDER_MODELS[providerId];
  return { provider: providerId, label, model: fn ? fn(s) : '' };
}

// Provenance of the most recent AI call (provider, model, timestamp) so callers
// can stamp outputs and audit entries for accountability (NIST AI RMF / ISO 42001).
let lastAIRun = null;
export function getLastAIRun() { return lastAIRun; }

// Resolves which AI would handle a call right now, for UI that tells the user
// before/while generating. Returns { provider, label, model } or null if none.
export async function resolveAIDescription(settings) {
  const s = settings || await appSettings.get();
  const provider = await resolveProviderAsync(s);
  return provider ? describeAI(provider, s) : null;
}

function withSchema(prompt, jsonSchema) {
  return jsonSchema
    ? `${prompt}\n\nRespond ONLY with valid JSON matching this schema (no prose, no code fences):\n${JSON.stringify(jsonSchema)}`
    : prompt;
}

// A model asked for JSON in plain text usually gets the structure right but
// can leave a raw line break or tab inside a string, which JSON forbids —
// Llama 3.3 on Workers AI did it in 2 of 7 multi-paragraph narratives when
// measured (2026-12-27). This escapes control characters that sit INSIDE
// string literals and touches nothing else, so a well-formed answer comes
// through unchanged.
export function escapeControlCharsInJsonStrings(json) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of json) {
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
    } else if (escaped) {
      escaped = false;
      out += ch;
    } else if (ch === '\\') {
      escaped = true;
      out += ch;
    } else if (ch === '"') {
      inString = false;
      out += ch;
    } else if (ch < ' ') {
      out += ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\t' ? '\\t'
        : `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
    } else {
      out += ch;
    }
  }
  return out;
}

// Pulls the JSON object out of a model's text answer. A well-formed answer is
// parsed as it stands; the repair above is tried only when that fails, and if
// the repair does not help, the original error is the one reported.
export function parseResult(text, jsonSchema) {
  if (!jsonSchema) return text;
  const match = text.match(/\{[\s\S]*\}/);
  const candidate = match ? match[0] : text;
  try {
    return JSON.parse(candidate);
  } catch (strictError) {
    try {
      return JSON.parse(escapeControlCharsInJsonStrings(candidate));
    } catch {
      throw strictError;
    }
  }
}

// OpenAI-compatible chat completions (used by OpenAI, Qwen, and Ollama).
async function chatCompletions({ baseUrl, apiKey, model, prompt }) {
  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error?.message || `AI API error (${resp.status})`);
  }
  const data = await resp.json();
  return data.choices?.[0]?.message?.content || '';
}

// The Worker's refusals (worker/ai.js) that a user can do something about,
// explained in their own language. Any other failure shows the Worker's text.
const CLOUDFLARE_REFUSALS = {
  busy: 'ai.cfBusy',
  daily_limit: 'ai.cfDailyLimit',
  too_long: 'ai.cfTooLong',
  region: 'ai.cfRegion',
  off: 'ai.cfUnavailable',
  unavailable: 'ai.cfUnavailable',
};

// Free, keyless Workers AI via this app's own Worker route (browsers can't call
// the AI binding directly). Only works when served by the Worker (prod/cf:dev).
// The route is shared by every visitor and has a daily allowance, so "busy" and
// "used up for today" are ordinary answers here, not faults.
async function invokeCloudflare(prompt, language) {
  const resp = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    if (Object.prototype.hasOwnProperty.call(CLOUDFLARE_REFUSALS, err.code)) {
      throw new Error(translate(language, CLOUDFLARE_REFUSALS[err.code]));
    }
    throw new Error(err.error || `Cloudflare AI error (${resp.status})`);
  }
  const data = await resp.json();
  return data.text || '';
}

async function invokeGemini({ apiKey, prompt }) {
  // SECURITY: key is in the query string because the Google Generative Language
  // API expects ?key=. Prefer the x-goog-api-key header if migrating. See SECURITY.md.
  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    }
  );
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error?.message || `Gemini API error (${resp.status})`);
  }
  const data = await resp.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

// skipLanguageDirective: set for calls whose output should match the corpus
// language rather than the UI language (e.g. keyword extraction).
export async function invokeAI({ prompt, jsonSchema = null, settings = null, skipLanguageDirective = false }) {
  const s = settings || await appSettings.get();
  const provider = await resolveProviderAsync(s);
  if (!provider) {
    // The free option is chosen but its notice has not been confirmed yet.
    if (s.ai_provider === 'cloudflare' && !s.cloudflare_ack_at) {
      throw new Error(translate(s.language || 'en', 'ai.cfAckNeeded'));
    }
    if (explicitChoice(s)) {
      const label = AI_PROVIDERS.find(p => p.id === s.ai_provider)?.label || s.ai_provider;
      throw new Error(`The selected AI provider (${label}) is not set up yet. Finish its setup in Settings, or choose a different provider.`);
    }
    throw new Error('No AI provider configured. Add an API key in Settings, or use the built-in on-device AI.');
  }
  lastAIRun = { ...describeAI(provider, s), at: new Date().toISOString() };

  // Steer generated prose into the user's chosen interface language.
  const directedPrompt = skipLanguageDirective ? prompt : prompt + aiLanguageDirective(s.language);

  if (provider === 'anthropic') {
    return invokeClaude({ apiKey: s.anthropic_key, prompt: directedPrompt, jsonSchema });
  }

  const fullPrompt = withSchema(directedPrompt, jsonSchema);
  let text;
  if (provider === 'nano') {
    text = await invokeNano(fullPrompt);
  } else if (provider === 'webllm') {
    text = await invokeWebLLM(fullPrompt, s.webllm_model);
  } else if (provider === 'cloudflare') {
    text = await invokeCloudflare(fullPrompt, s.language);
  } else if (provider === 'openai') {
    text = await chatCompletions({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: s.openai_key,
      model: 'gpt-4o',
      prompt: fullPrompt,
    });
  } else if (provider === 'gemini') {
    text = await invokeGemini({ apiKey: s.gemini_key, prompt: fullPrompt });
  } else if (provider === 'qwen') {
    text = await chatCompletions({
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: s.qwen_key,
      model: 'qwen-plus',
      prompt: fullPrompt,
    });
  } else if (provider === 'cerebras') {
    text = await chatCompletions({
      baseUrl: 'https://api.cerebras.ai/v1',
      apiKey: s.cerebras_key,
      model: 'llama-3.3-70b',
      prompt: fullPrompt,
    });
  } else if (provider === 'ollama') {
    text = await chatCompletions({
      baseUrl: s.ollama_url.replace(/\/$/, '') + '/v1',
      apiKey: null,
      model: s.ollama_model || 'llama3.1',
      prompt: fullPrompt,
    });
  }
  return parseResult(text, jsonSchema);
}