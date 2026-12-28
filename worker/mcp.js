// Remote MCP endpoint for QCR Workbench (bootcamp Project 5, applied).
//
// A stateless Streamable-HTTP MCP server: it speaks JSON-RPC 2.0 over POST /mcp
// and returns plain application/json (no session, no SSE) because every tool is
// a pure, deterministic function from src/lib/qcr — nothing to stream or
// remember. Exposing the trusted math as tools is the strong form of the
// AI-GOVERNANCE rule "AI never computes numbers": an MCP client gets real,
// audited figures by CALLING the math instead of guessing it.
//
// The endpoint is public and has no login, and a simulation is real CPU work,
// so one HTTP request is bounded: a body-size cap, a cap on the calls in a
// JSON-RPC batch, and a cap on the simulated years it may run in total. A
// burst limit per caller address (MCP_LIMITER in wrangler.jsonc) bounds how
// many such requests one source can send.

import { QCR_TOOLS, toolByName, REMOTE_MAX_ITERATIONS } from '@/lib/mcp/tools';
import { readJson, withinRateLimit } from './http.js';

const SERVER_INFO = { name: 'qcr-workbench', version: '2.2.0' };
const DEFAULT_PROTOCOL = '2025-06-18';

// The largest legitimate call (optimize_controls with 16 treatments) is a few KB.
export const MAX_BODY_BYTES = 64 * 1024;
// Current MCP clients send one message per request; batching was only ever
// optional, so a small allowance is enough.
export const MAX_BATCH = 10;

const toolDefs = () => QCR_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

// Limits handed to every tool call made on behalf of ONE HTTP request. The
// iteration cap is per request, not per call: without that, a batch of ten
// maximum-size simulations would be ten times the work the cap intends.
function requestLimits() {
  let left = REMOTE_MAX_ITERATIONS;
  return {
    maxIterations: REMOTE_MAX_ITERATIONS,
    spendIterations(n) {
      if (n > left) {
        throw new Error(
          `One request can simulate at most ${REMOTE_MAX_ITERATIONS.toLocaleString('en-US')} years in total; ` +
          'send further simulations as separate requests.',
        );
      }
      left -= n;
    },
  };
}

// ── JSON-RPC dispatch ────────────────────────────────────────────────────────
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function dispatch(msg, limits) {
  if (!msg || msg.jsonrpc !== '2.0') return rpcError(msg?.id ?? null, -32600, 'Invalid Request');
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize':
      return rpcResult(id, {
        protocolVersion: params?.protocolVersion || DEFAULT_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, { tools: toolDefs() });
    case 'tools/call': {
      const tool = toolByName(params?.name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${params?.name}`);
      try {
        const out = await tool.run(params.arguments || {}, limits);
        return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(out) }] });
      } catch (e) {
        // Tool-execution failures are reported as an errored tool result, not a
        // protocol error, so the model can see and react to the message.
        return rpcResult(id, { content: [{ type: 'text', text: e?.message || String(e) }], isError: true });
      }
    }
    default:
      // Notifications (e.g. notifications/initialized) carry no id — ack silently.
      if (id === undefined) return null;
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, mcp-session-id, mcp-protocol-version',
};

const send = (data, status = 200, headers = {}) =>
  new Response(data === null ? '' : JSON.stringify(data), {
    status: data === null ? 202 : status,
    headers: { 'content-type': 'application/json', ...CORS, ...headers },
  });

export async function handleMcp(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') {
    // This stateless server never initiates messages, so GET/SSE isn't offered.
    return new Response('Method Not Allowed', { status: 405, headers: { ...CORS, allow: 'POST, OPTIONS' } });
  }

  if (!(await withinRateLimit(env.MCP_LIMITER, request))) {
    return send(rpcError(null, -32000, 'Too many requests. Wait a minute and try again.'), 429, { 'retry-after': '60' });
  }

  const body = await readJson(request, MAX_BODY_BYTES);
  if (body.error === 'too_large') {
    return send(rpcError(null, -32600, `Request too large (limit ${MAX_BODY_BYTES / 1024} KB)`), 413);
  }
  if (body.error) return send(rpcError(null, -32700, 'Parse error'), 400);

  const limits = requestLimits();
  const message = body.value;
  if (!Array.isArray(message)) return send(await dispatch(message, limits));

  if (message.length === 0 || message.length > MAX_BATCH) {
    return send(rpcError(null, -32600, `A batch must hold between 1 and ${MAX_BATCH} messages`), 400);
  }
  // In order, one at a time: the tools are synchronous, and the shared
  // iteration allowance should go to the earlier calls first.
  const results = [];
  for (const item of message) {
    const result = await dispatch(item, limits);
    if (result) results.push(result);
  }
  return send(results.length ? results : null);
}
