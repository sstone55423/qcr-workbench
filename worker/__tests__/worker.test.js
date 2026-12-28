import { describe, it, expect, vi, afterEach } from 'vitest';
import worker from '../index.js';
import { clientKey, readJson } from '../http.js';
import { MAX_PROMPT_CHARS, MAX_BODY_BYTES, MAX_OUTPUT_TOKENS, DEFAULT_DAILY_LIMIT } from '../ai.js';
import { MAX_BATCH, MAX_BODY_BYTES as MCP_MAX_BODY_BYTES } from '../mcp.js';
import { toolByName, REMOTE_MAX_ITERATIONS } from '@/lib/mcp/tools';
import { ORIGIN, makeEnv, makeLimiter, call, fromApp, ask, askFrom, rpc } from './helpers.js';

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

describe('/api/ai', () => {
  it('passes the prompt to the model with an answer cap and returns its text', async () => {
    const env = makeEnv();
    const response = await ask(env, 'Summarise this.');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: 'OK' });
    expect(env.AI.run).toHaveBeenCalledTimes(1);
    const [model, input] = env.AI.run.mock.calls[0];
    expect(model).toBe('@cf/meta/llama-3.3-70b-instruct-fp8-fast');
    expect(input).toEqual({
      messages: [{ role: 'user', content: 'Summarise this.' }],
      max_tokens: MAX_OUTPUT_TOKENS,
    });
  });

  it.each([
    ['a parsed object, which the binding returns when the model\'s text is valid JSON', { suggestions: [{ text: 'a' }] }, '{"suggestions":[{"text":"a"}]}'],
    ['a parsed list', ['a', 'b'], '["a","b"]'],
    ['nothing', undefined, ''],
    ['null', null, ''],
  ])('always answers with text, even when the model\'s answer arrives as %s', async (_label, answer, text) => {
    const env = makeEnv({ AI: { run: vi.fn(async () => ({ response: answer })) } });
    const response = await ask(env);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text });
  });

  it('accepts POST only', async () => {
    const env = makeEnv();
    const response = await call(env, '/api/ai');
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  describe('answers only the app itself', () => {
    const refused = async (headers) => {
      quiet();
      const env = makeEnv();
      const response = await call(env, '/api/ai', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ prompt: 'hi' }),
      });
      expect(env.AI.run).not.toHaveBeenCalled();
      expect(env.DB.prepare).not.toHaveBeenCalled();
      return response;
    };

    it('refuses a request another website makes through a visitor\'s browser', async () => {
      const response = await refused({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' });
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe('origin');
    });

    it('trusts the browser\'s own verdict over a copied Origin header', async () => {
      const response = await refused({ 'sec-fetch-site': 'cross-site', origin: ORIGIN });
      expect(response.status).toBe(403);
    });

    it('refuses a sibling site as well', async () => {
      expect((await refused({ 'sec-fetch-site': 'same-site', origin: 'https://local.qcr-workbench.org' })).status).toBe(403);
    });

    it('refuses a bare request with neither header', async () => {
      expect((await refused({})).status).toBe(403);
    });

    it('falls back to Origin for a browser that sends no Sec-Fetch-Site', async () => {
      const env = makeEnv();
      const init = (origin) => ({
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ prompt: 'hi' }),
      });
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect((await call(env, '/api/ai', init(ORIGIN))).status).toBe(200);
      expect((await call(env, '/api/ai', init('https://evil.example'))).status).toBe(403);
    });
  });

  it('wants JSON', async () => {
    quiet();
    const env = makeEnv();
    const response = await call(env, '/api/ai', {
      ...fromApp({ prompt: 'hi' }, { 'content-type': 'text/plain' }),
    });
    expect(response.status).toBe(415);
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing prompt', {}],
    ['an empty prompt', { prompt: '   ' }],
    ['a prompt that is not text', { prompt: { text: 'hi' } }],
    ['a body that is not JSON', '{"prompt": '],
  ])('refuses %s', async (_label, body) => {
    quiet();
    const env = makeEnv();
    const response = await call(env, '/api/ai', fromApp(body));
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('prompt_required');
    expect(env.AI.run).not.toHaveBeenCalled();
    expect(env.DB.prepare).not.toHaveBeenCalled();
  });

  describe('size caps', () => {
    it('accepts a prompt at the cap and refuses one character more', async () => {
      quiet();
      const env = makeEnv();
      expect((await ask(env, 'a'.repeat(MAX_PROMPT_CHARS))).status).toBe(200);
      const over = await ask(env, 'a'.repeat(MAX_PROMPT_CHARS + 1));
      expect(over.status).toBe(413);
      expect((await over.json()).code).toBe('too_long');
      expect(env.AI.run).toHaveBeenCalledTimes(1);
    });

    it('refuses an oversized body from its declared length, without reading it', async () => {
      quiet();
      const env = makeEnv();
      const response = await call(env, '/api/ai', fromApp({ prompt: 'hi' }, { 'content-length': String(MAX_BODY_BYTES + 1) }));
      expect(response.status).toBe(413);
      expect(env.AI.run).not.toHaveBeenCalled();
    });

    it('refuses a body with no declared length once it has grown past the cap', async () => {
      quiet();
      const env = makeEnv();
      // Valid JSON, three times the cap, arriving in pieces with no Content-Length.
      const text = JSON.stringify({ prompt: 'hi', padding: 'x'.repeat(3 * MAX_BODY_BYTES) });
      const request = new Request(`${ORIGIN}/api/ai`, { ...fromApp(''), body: inPieces(text).body, duplex: 'half' });
      const response = await worker.fetch(request, env);
      expect(response.status).toBe(413);
      expect((await response.json()).code).toBe('too_long');
      expect(env.AI.run).not.toHaveBeenCalled();
    });
  });

  describe('burst limit per address', () => {
    it('refuses once an address is over its limit, without calling the model', async () => {
      quiet();
      const env = makeEnv({ AI_LIMITER: makeLimiter(2) });
      expect((await ask(env)).status).toBe(200);
      expect((await ask(env)).status).toBe(200);
      const third = await ask(env);
      expect(third.status).toBe(429);
      expect(third.headers.get('retry-after')).toBe('60');
      expect((await third.json()).code).toBe('busy');
      expect(env.AI.run).toHaveBeenCalledTimes(2);
      // Another address has its own count.
      expect((await ask(env, 'hi', { 'cf-connecting-ip': '203.0.113.8' })).status).toBe(200);
    });

    it('counts one IPv6 /64 network as one caller', async () => {
      quiet();
      const env = makeEnv({ AI_LIMITER: makeLimiter(1) });
      expect((await ask(env, 'hi', { 'cf-connecting-ip': '2001:db8:1:2::1' })).status).toBe(200);
      expect((await ask(env, 'hi', { 'cf-connecting-ip': '2001:db8:1:2:aaaa:bbbb:cccc:dddd' })).status).toBe(429);
      expect((await ask(env, 'hi', { 'cf-connecting-ip': '2001:db8:1:3::1' })).status).toBe(200);
    });
  });

  describe('the Europe switch', () => {
    const GERMANY = { country: 'DE', isEUCountry: '1' };

    it('offers the free AI everywhere unless it is switched off', async () => {
      for (const env of [makeEnv(), makeEnv({ AI_EUROPE: 'on' })]) {
        expect((await askFrom(env, GERMANY)).status).toBe(200);
      }
    });

    it.each([
      ['an EU member state', GERMANY],
      ['an EU state Cloudflare flags but this list does not know yet', { country: 'ZZ', isEUCountry: '1' }],
      ['the rest of the EEA', { country: 'NO' }],
      ['the United Kingdom', { country: 'GB' }],
      ['Switzerland', { country: 'CH' }],
      ['a French overseas department', { country: 'RE' }],
      ['a country code in lower case', { country: 'ie' }],
    ])('when off, refuses a caller in %s before reading the prompt or counting it', async (_label, cf) => {
      quiet();
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));
      const env = makeEnv({ AI_EUROPE: 'off' });
      const response = await askFrom(env, cf, 'A prompt that must not be taken in.');
      expect(response.status).toBe(451);
      expect(await response.json()).toMatchObject({ code: 'region' });
      expect(env.AI.run).not.toHaveBeenCalled();
      expect(env.AI_LIMITER.limit).not.toHaveBeenCalled();
      expect(env.DB.count('2026-12-27')).toBe(0);
    });

    it.each([
      ['the United States', { country: 'US' }],
      ['Canada', { country: 'CA', isEUCountry: false }],
      ['a caller whose country is unknown', {}],
    ])('when off, still answers %s', async (_label, cf) => {
      expect((await askFrom(makeEnv({ AI_EUROPE: 'off' }), cf)).status).toBe(200);
    });

    it('when off, still answers a request that carries no location at all', async () => {
      expect((await ask(makeEnv({ AI_EUROPE: 'off' }))).status).toBe(200);
    });

    it('logs the refusal by its reason only', async () => {
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await askFrom(makeEnv({ AI_EUROPE: 'off' }), GERMANY, 'secret scenario text');
      const logged = warned.mock.calls.map((args) => args.join(' ')).join('\n');
      expect(logged).toContain('"reason":"region"');
      expect(logged).not.toContain('secret scenario text');
      expect(logged).not.toContain('DE');
      expect(logged).not.toContain('203.0.113.7');
    });
  });

  describe('daily allowance', () => {
    it('stops at the configured number of requests and starts again the next UTC day', async () => {
      quiet();
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-27T23:50:00Z'));
      const env = makeEnv({ AI_DAILY_LIMIT: '3' });
      for (let i = 0; i < 3; i++) expect((await ask(env)).status).toBe(200);
      const fourth = await ask(env);
      expect(fourth.status).toBe(429);
      expect((await fourth.json()).code).toBe('daily_limit');
      expect(env.AI.run).toHaveBeenCalledTimes(3);
      expect(env.DB.count('2026-12-27')).toBe(3);

      vi.setSystemTime(new Date('2026-12-28T00:00:05Z'));
      expect((await ask(env)).status).toBe(200);
      expect(env.DB.count('2026-12-28')).toBe(1);
      expect(env.DB.count('2026-12-27')).toBe(3);
    });

    it('is not used up by requests that are refused for another reason', async () => {
      quiet();
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));
      const env = makeEnv({ AI_DAILY_LIMIT: '1', AI_LIMITER: makeLimiter(3) });
      await ask(env, 'a'.repeat(MAX_PROMPT_CHARS + 1));               // too long
      await call(env, '/api/ai', fromApp({}));                         // no prompt
      await ask(env, 'hi', { 'sec-fetch-site': 'cross-site' });        // not the app
      expect(env.DB.count('2026-12-27')).toBe(0);
      expect((await ask(env)).status).toBe(200);
      expect((await ask(env)).status).toBe(429);                       // over the burst limit
      expect(env.DB.count('2026-12-27')).toBe(1);
    });

    it('never lets simultaneous requests share the last place', async () => {
      quiet();
      const env = makeEnv({ AI_DAILY_LIMIT: '5' });
      const statuses = (await Promise.all(Array.from({ length: 12 }, () => ask(env)))).map((r) => r.status);
      expect(statuses.filter((s) => s === 200)).toHaveLength(5);
      expect(statuses.filter((s) => s === 429)).toHaveLength(7);
      expect(env.AI.run).toHaveBeenCalledTimes(5);
    });

    it('uses the built-in default when the setting is missing or not a number', async () => {
      quiet();
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));
      for (const setting of [undefined, '', 'plenty', '-5']) {
        const env = makeEnv({ AI_DAILY_LIMIT: setting });
        env.DB.sqlite.prepare('INSERT INTO ai_usage (day, requests) VALUES (?, ?)').run('2026-12-27', DEFAULT_DAILY_LIMIT - 1);
        expect((await ask(env)).status, `setting ${setting}`).toBe(200);
        expect((await ask(env)).status, `setting ${setting}`).toBe(429);
      }
    });

    it('switches the service off at zero, touching nothing', async () => {
      quiet();
      const env = makeEnv({ AI_DAILY_LIMIT: '0' });
      const response = await ask(env);
      expect(response.status).toBe(503);
      expect((await response.json()).code).toBe('off');
      expect(env.AI.run).not.toHaveBeenCalled();
      expect(env.DB.prepare).not.toHaveBeenCalled();
      expect(env.AI_LIMITER.limit).not.toHaveBeenCalled();
    });

    it('stays shut when the count cannot be kept', async () => {
      const logged = quiet();
      const env = makeEnv();
      env.DB.sqlite.exec('DROP TABLE ai_usage'); // e.g. the migration was never applied
      const response = await ask(env);
      expect(response.status).toBe(503);
      expect((await response.json()).code).toBe('unavailable');
      expect(env.AI.run).not.toHaveBeenCalled();
      expect(logged.mock.calls[0][0]).toContain('ai_usage_count_failed');
    });
  });

  describe('when the model fails', () => {
    const failing = (message) => makeEnv({ AI: { run: vi.fn(async () => { throw new Error(message); }) } });

    it('gives a plain answer and keeps the internal message out of it', async () => {
      const logged = quiet();
      const response = await ask(failing('InferenceUpstreamError: backend node gpu-17 unreachable'));
      expect(response.status).toBe(503);
      const text = await response.text();
      expect(JSON.parse(text).code).toBe('unavailable');
      expect(text).not.toContain('gpu-17');
      expect(logged.mock.calls[0][0]).toContain('gpu-17');
    });

    it('reports the account\'s own daily allocation running out as the daily limit', async () => {
      quiet();
      const response = await ask(failing('3036: You have used up your daily free allocation of 10,000 neurons.'));
      expect(response.status).toBe(429);
      expect((await response.json()).code).toBe('daily_limit');
    });

    it('reports a capacity shortage as busy', async () => {
      quiet();
      const response = await ask(failing('3040: Capacity temporarily exceeded, please try again.'));
      expect(response.status).toBe(429);
      expect((await response.json()).code).toBe('busy');
    });
  });

  it('never logs the prompt', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const secret = 'CONFIDENTIAL-SCENARIO-TEXT';
    const env = makeEnv({ AI_DAILY_LIMIT: '1', AI: { run: vi.fn(async () => { throw new Error('boom'); }) } });
    await ask(env, secret);                                   // model failure
    await ask(env, secret);                                   // daily limit
    await ask(env, secret + 'a'.repeat(MAX_PROMPT_CHARS));    // too long
    const everything = [...warn.mock.calls, ...error.mock.calls, ...log.mock.calls].flat().join('\n');
    expect(everything).not.toContain(secret);
    expect(everything).not.toContain('203.0.113.7'); // nor the caller's address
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
