import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, afterEach } from 'vitest';
import worker from '../index.js';
import { clientKey, readJson } from '../http.js';
import { MAX_BATCH, MAX_BODY_BYTES as MCP_MAX_BODY_BYTES } from '../mcp.js';
import { toolByName, REMOTE_MAX_ITERATIONS } from '@/lib/mcp/tools';
import { ORIGIN, makeEnv, makeLimiter, call, rpc } from './helpers.js';

// The Worker is public and has no login. These tests pin the limits that make
// that safe: each one fails if its guard is removed.

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// A request body delivered in pieces with no declared length, as a streaming
// client sends it. delivered() reports how many bytes the reader has taken.
function inPieces(text, pieceBytes = 16_384) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (offset >= bytes.byteLength) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + pieceBytes));
      offset += pieceBytes;
    },
  });
  return { body, delivered: () => Math.min(offset, bytes.byteLength) };
}

const quiet = () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  return vi.spyOn(console, 'error').mockImplementation(() => {});
};

describe('routing', () => {
  it('redirects www to the apex, keeping path and query', async () => {
    const response = await worker.fetch(new Request('https://www.qcr-workbench.org/help?x=1'), makeEnv());
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('https://qcr-workbench.org/help?x=1');
  });

  it('answers OAuth discovery with a clean 404 so MCP clients connect directly', async () => {
    const response = await call(makeEnv(), '/.well-known/oauth-authorization-server');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'no_auth' });
  });

  it('hands every other path to the static assets', async () => {
    const env = makeEnv();
    const response = await call(env, '/projects/123');
    expect(await response.text()).toContain('spa');
    expect(env.ASSETS.fetch).toHaveBeenCalledTimes(1);
  });

  it('reports health without caching', async () => {
    const response = await call(makeEnv(), '/api/health');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ ok: true, service: 'qcr-workbench-v2' });
  });

  it('does not serve the parked projects API, and never touches the database for it', async () => {
    const env = makeEnv();
    const attempts = [
      ['/api/projects', { method: 'GET' }],
      ['/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"x"}' }],
      ['/api/projects/abc', { method: 'GET' }],
      ['/api/projects/abc', { method: 'DELETE' }],
    ];
    for (const [path, init] of attempts) {
      const response = await call(env, path, init);
      expect(response.status, `${init.method} ${path}`).toBe(404);
      expect(await response.json()).toEqual({ error: 'unknown endpoint' });
    }
    expect(env.DB.prepare).not.toHaveBeenCalled();
  });

  it('hides the detail of an unexpected failure from the caller and logs it', async () => {
    const logged = quiet();
    const env = makeEnv({ MCP_LIMITER: { limit: async () => { throw new Error('secret internal detail'); } } });
    const response = await rpc(env, { jsonrpc: '2.0', id: 1, method: 'ping' });
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: 'Internal error' });
    expect(text).not.toContain('secret');
    expect(logged.mock.calls[0][0]).toContain('secret internal detail');
  });
});

// Until app version 1.5 the Worker relayed prompts to a free hosted model.
// That put user text on this server, so the route was removed. These fail if
// it, or anything like it, comes back.
describe('no AI relay', () => {
  const prompt = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ prompt: 'Summarise this scenario.' }),
  };

  it('answers /api/ai with 404 and passes the prompt to no model and no database', async () => {
    const env = makeEnv({ AI: { run: vi.fn(async () => ({ response: 'OK' })) } });
    const response = await call(env, '/api/ai', prompt);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'unknown endpoint' });
    expect(env.AI.run).not.toHaveBeenCalled();
    expect(env.DB.prepare).not.toHaveBeenCalled();
  });

  it('has no AI binding, AI setting or AI rate limit in its configuration', () => {
    const config = readFileSync('wrangler.jsonc', 'utf8');
    expect(config).not.toMatch(/"ai"\s*:/);
    expect(config).not.toMatch(/AI_DAILY_LIMIT|AI_EUROPE|AI_LIMITER/);
  });

  it('routes exactly two endpoints of its own: /api/health and /mcp', async () => {
    const source = readFileSync('worker/index.js', 'utf8');
    const routed = [...source.matchAll(/url\.pathname (?:===|!==) '([^']+)'/g)].map((m) => m[1]);
    expect([...new Set(routed)].sort()).toEqual(['/api/health', '/mcp']);
  });
});

describe('/mcp', () => {
  const fair = {
    threat_event_frequency: { minimum: 0.5, most_likely: 1, maximum: 3 },
    vulnerability: { minimum: 0.1, most_likely: 0.3, maximum: 0.6 },
    primary_loss: { minimum: 50000, most_likely: 150000, maximum: 600000 },
    secondary_loss: { minimum: 10000, most_likely: 40000, maximum: 200000 },
    secondary_loss_probability: { minimum: 0.1, most_likely: 0.3, maximum: 0.5 },
  };
  const simulate = (id, args = {}) => ({
    jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'simulate_scenario', arguments: { fair, ...args } },
  });
  const toolText = (message) => message.result.content[0].text;

  it('lists the tools to any origin', async () => {
    const response = await rpc(makeEnv(), { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    const { result } = await response.json();
    expect(result.tools.map((t) => t.name)).toContain('simulate_scenario');
  });

  it('returns the same figures as the shared tool', async () => {
    const response = await rpc(makeEnv(), simulate(7, { iterations: 2000, seed: 42 }));
    const message = await response.json();
    expect(message.id).toBe(7);
    expect(message.result.isError).toBeUndefined();
    expect(JSON.parse(toolText(message)))
      .toEqual(toolByName('simulate_scenario').run({ fair, iterations: 2000, seed: 42 }));
  });

  it('runs a simulation at the hosted cap and refuses one above it', async () => {
    const env = makeEnv();
    const atCap = await (await rpc(env, simulate(1, { iterations: REMOTE_MAX_ITERATIONS }))).json();
    expect(atCap.result.isError).toBeUndefined();
    expect(JSON.parse(toolText(atCap)).iterations).toBe(REMOTE_MAX_ITERATIONS);

    const over = await (await rpc(env, simulate(2, { iterations: REMOTE_MAX_ITERATIONS + 1 }))).json();
    expect(over.result.isError).toBe(true);
    expect(toolText(over)).toBe('iterations must be a whole number from 100 to 50,000');
  });

  it('applies the cap to all the simulations in one request together', async () => {
    const response = await rpc(makeEnv(), [
      simulate('a', { iterations: 20000 }),
      simulate('b', { iterations: 20000 }),
      simulate('c', { iterations: 20000 }), // would take the request to 60,000
      { jsonrpc: '2.0', id: 'd', method: 'ping' },
    ]);
    const [a, b, c, d] = await response.json();
    expect(a.result.isError).toBeUndefined();
    expect(b.result.isError).toBeUndefined();
    expect(c.result.isError).toBe(true);
    expect(toolText(c)).toContain('at most 50,000 years in total');
    expect(d).toEqual({ jsonrpc: '2.0', id: 'd', result: {} }); // the rest of the batch still answers
  });

  it('gives each request a fresh allowance', async () => {
    const env = makeEnv();
    for (const id of [1, 2]) {
      const message = await (await rpc(env, simulate(id, { iterations: REMOTE_MAX_ITERATIONS }))).json();
      expect(message.result.isError).toBeUndefined();
    }
  });

  it('refuses a batch that is empty or too long', async () => {
    const ping = (id) => ({ jsonrpc: '2.0', id, method: 'ping' });
    const full = await rpc(makeEnv(), Array.from({ length: MAX_BATCH }, (_, i) => ping(i)));
    expect(full.status).toBe(200);
    expect(await full.json()).toHaveLength(MAX_BATCH);

    for (const batch of [[], Array.from({ length: MAX_BATCH + 1 }, (_, i) => ping(i))]) {
      const response = await rpc(makeEnv(), batch);
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe(-32600);
    }
  });

  it('refuses an oversized body', async () => {
    const response = await rpc(makeEnv(), JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(MCP_MAX_BODY_BYTES) } }));
    expect(response.status).toBe(413);
    expect((await response.json()).error.message).toContain('64 KB');
  });

  it('reports a body that is not JSON as a parse error', async () => {
    const response = await rpc(makeEnv(), '{"jsonrpc": ');
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe(-32700);
  });

  it('refuses an address that is over its burst limit', async () => {
    const env = makeEnv({ MCP_LIMITER: makeLimiter(1) });
    expect((await rpc(env, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(200);
    const second = await rpc(env, simulate(2));
    expect(second.status).toBe(429);
    expect(second.headers.get('retry-after')).toBe('60');
    expect((await second.json()).error.message).toContain('Too many requests');
    expect((await rpc(env, { jsonrpc: '2.0', id: 3, method: 'ping' }, { 'cf-connecting-ip': '198.51.100.10' })).status).toBe(200);
  });

  it('answers a preflight without counting it, and offers POST only', async () => {
    const env = makeEnv();
    const preflight = await call(env, '/mcp', { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(env.MCP_LIMITER.limit).not.toHaveBeenCalled();
    expect((await call(env, '/mcp')).status).toBe(405);
  });

  it('acknowledges a notification with no body', async () => {
    const response = await rpc(makeEnv(), { jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(response.status).toBe(202);
    expect(await response.text()).toBe('');
  });
});

describe('clientKey', () => {
  const key = (ip) => clientKey(new Request(ORIGIN, { headers: ip === undefined ? {} : { 'cf-connecting-ip': ip } }));

  it('keeps an IPv4 address whole', () => {
    expect(key('203.0.113.7')).toBe('203.0.113.7');
    expect(key('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('reduces an IPv6 address to its /64 network, however it is written', () => {
    const network = '2001:db8:1:2::/64';
    expect(key('2001:db8:1:2::1')).toBe(network);
    expect(key('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(network);
    expect(key('2001:0DB8:0001:0002:0000:0000:0000:0001')).toBe(network);
    expect(key('2001:db8:1:3::1')).not.toBe(network);
    expect(key('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(key('::1')).toBe('0:0:0:0::/64');
  });

  it('puts callers with no address in one shared bucket', () => {
    expect(key(undefined)).toBe('unknown');
    expect(key('  ')).toBe('unknown');
  });
});

describe('readJson', () => {
  const post = (body, headers = {}) => new Request(ORIGIN, { method: 'POST', headers, body });

  it('reads an oversized upload to its end but keeps nothing past the cap', async () => {
    const decode = vi.spyOn(TextDecoder.prototype, 'decode');
    const pieces = inPieces('x'.repeat(50_000), 300);
    const request = new Request(ORIGIN, { method: 'POST', body: pieces.body, duplex: 'half' });
    expect(await readJson(request, 1000)).toEqual({ error: 'too_large' });
    // Read to the end: see the note on readJson about answering mid-upload.
    expect(pieces.delivered()).toBe(50_000);
    // ...but only the pieces that fitted under the cap were ever turned into text.
    const kept = decode.mock.calls.reduce((sum, [piece]) => sum + (piece?.byteLength || 0), 0);
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThanOrEqual(1000);
  });

  it('puts a body back together when it arrives in pieces that split a character', async () => {
    const value = { text: 'é€😀'.repeat(500) };
    const request = new Request(ORIGIN, { method: 'POST', body: inPieces(JSON.stringify(value), 7).body, duplex: 'half' });
    expect(await readJson(request, 100_000)).toEqual({ value });
  });

  it('parses a body within the cap', async () => {
    expect(await readJson(post('{"a":"é"}'), 100)).toEqual({ value: { a: 'é' } });
  });

  it('counts bytes, not characters', async () => {
    expect(await readJson(post(JSON.stringify('€'.repeat(10))), 31)).toEqual({ error: 'too_large' }); // 32 bytes
    expect(await readJson(post(JSON.stringify('€'.repeat(10))), 32)).toEqual({ value: '€'.repeat(10) });
  });

  it('reports a missing or malformed body as invalid', async () => {
    expect(await readJson(new Request(ORIGIN, { method: 'POST' }), 100)).toEqual({ error: 'invalid' });
    expect(await readJson(post('not json'), 100)).toEqual({ error: 'invalid' });
  });
});
