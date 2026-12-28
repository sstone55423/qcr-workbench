// Stand-in bindings for calling the Worker's fetch handler directly.
//
// The daily count runs against a real SQLite database (Node's built-in one —
// D1 is SQLite too) created from the real migration file, so the tests cover
// the SQL statement and the migration, not a hand-written imitation of them.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { vi } from 'vitest';
import worker from '../index.js';

export const ORIGIN = 'https://qcr-workbench.org';

// The part of the D1 API the Worker uses: prepare(sql).bind(...).first().
export function makeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('migrations/0002_ai_usage.sql', 'utf8'));
  return {
    sqlite,
    prepare: vi.fn((sql) => ({
      bind: (...args) => ({
        first: async () => sqlite.prepare(sql).get(...args) ?? null,
      }),
    })),
    count(day) {
      return sqlite.prepare('SELECT requests FROM ai_usage WHERE day = ?').get(day)?.requests ?? 0;
    },
  };
}

// A Rate Limiting binding with one fixed window: `limit` successes per key,
// and (like the real one) a refused call does not add to the count.
export function makeLimiter(limit = Infinity) {
  const counts = new Map();
  return {
    limit: vi.fn(async ({ key }) => {
      const used = counts.get(key) || 0;
      if (used >= limit) return { success: false };
      counts.set(key, used + 1);
      return { success: true };
    }),
    counts,
  };
}

export function makeEnv(overrides = {}) {
  return {
    ASSETS: { fetch: vi.fn(async () => new Response('<!doctype html><title>spa</title>', { headers: { 'content-type': 'text/html' } })) },
    AI: { run: vi.fn(async () => ({ response: 'OK' })) },
    DB: makeD1(),
    AI_LIMITER: makeLimiter(),
    MCP_LIMITER: makeLimiter(),
    AI_DAILY_LIMIT: '300',
    ...overrides,
  };
}

export const call = (env, path, init = {}) => worker.fetch(new Request(ORIGIN + path, init), env);

// What the app's own page sends: a same-origin JSON POST.
export const fromApp = (body, headers = {}) => ({
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'sec-fetch-site': 'same-origin',
    origin: ORIGIN,
    'cf-connecting-ip': '203.0.113.7',
    ...headers,
  },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

export const ask = (env, prompt = 'Reply with the single word OK.', headers) =>
  call(env, '/api/ai', fromApp({ prompt }, headers));

// A request as Cloudflare delivers it: with request.cf saying where the caller
// appears to be. `cf` is what Cloudflare sets, e.g. { country: 'DE', isEUCountry: '1' }.
export function withCf(request, cf) {
  Object.defineProperty(request, 'cf', { value: cf });
  return request;
}

export const askFrom = (env, cf, prompt = 'Reply with the single word OK.') =>
  worker.fetch(withCf(new Request(`${ORIGIN}/api/ai`, fromApp({ prompt })), cf), env);

export const rpc = (env, message, headers = {}) =>
  call(env, '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.9', ...headers },
    body: typeof message === 'string' ? message : JSON.stringify(message),
  });
