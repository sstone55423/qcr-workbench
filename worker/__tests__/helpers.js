// Stand-in bindings for calling the Worker's fetch handler directly.
import { vi } from 'vitest';
import worker from '../index.js';

export const ORIGIN = 'https://qcr-workbench.org';

// The database binding is still configured but nothing may use it: the spy
// lets a test prove that.
export function makeD1() {
  return { prepare: vi.fn(() => { throw new Error('the Worker must not use the database'); }) };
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
    DB: makeD1(),
    MCP_LIMITER: makeLimiter(),
    ...overrides,
  };
}

export const call = (env, path, init = {}) => worker.fetch(new Request(ORIGIN + path, init), env);

export const rpc = (env, message, headers = {}) =>
  call(env, '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.9', ...headers },
    body: typeof message === 'string' ? message : JSON.stringify(message),
  });
