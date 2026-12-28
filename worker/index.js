// QCR Workbench v2 Worker.
//
// Serves the built React SPA through the Static Assets binding, plus two
// small public endpoints. run_worker_first (wrangler.jsonc) sends every
// request here; anything that is not one of the endpoints goes straight to
// the assets, with SPA fallback to index.html.
//
//   /api/health  liveness check
//   /mcp         the public calculation tools (MCP)  → worker/mcp.js
//
// There is no login and no server-side user data: projects stay in the
// browser's encrypted vault. Because the endpoints are open to anyone, each
// one bounds its own work — see worker/http.js and the file above. The
// D1-backed /api/projects API is switched off (worker/projects.js says why).
//
// There is deliberately no AI route. Until app version 1.5 the Worker relayed
// prompts to a free hosted model at /api/ai; that put user text on this server,
// which the app's design forbids, so it was removed. Do not add a route that
// receives what a user types.

import { handleMcp } from './mcp.js';
import { fail, json } from './http.js';

// /mcp is a public, no-auth MCP server. MCP connectors (Claude Desktop /
// claude.ai) probe these OAuth-discovery paths first; without this, the SPA
// fallback answers them with HTML 200, which the connector mistakes for an auth
// server and then fails Dynamic Client Registration. A clean 404 tells the
// client "no OAuth here — connect directly."
const isOAuthDiscovery = (pathname) =>
  pathname.startsWith('/.well-known/oauth-authorization-server') ||
  pathname.startsWith('/.well-known/oauth-protected-resource') ||
  pathname === '/.well-known/openid-configuration';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Canonical host: redirect www → apex so there is ONE origin (and one PWA
    // cache). Without this, www is a separate app origin that can drift from the
    // apex. Preserves path + query.
    if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.toString(), 301);
    }
    if (isOAuthDiscovery(url.pathname)) return fail(404, 'no_auth');
    const isApi = url.pathname.startsWith('/api/');
    if (url.pathname !== '/mcp' && !isApi) return env.ASSETS.fetch(request);
    try {
      // Remote MCP endpoint (stateless JSON-RPC over HTTP).
      if (!isApi) return await handleMcp(request, env);
      return await handleApi(url);
    } catch (err) {
      // The detail goes to the Worker's logs; the caller gets no internals.
      console.error(JSON.stringify({
        message: 'unhandled_error', path: url.pathname, error: String(err?.message || err),
      }));
      return fail(500, 'Internal error');
    }
  },
};

async function handleApi(url) {
  if (url.pathname === '/api/health') {
    return json({ ok: true, service: 'qcr-workbench-v2', time: new Date().toISOString() });
  }
  // Includes /api/projects (parked, not routed) and /api/ai (removed in 1.5).
  return fail(404, 'unknown endpoint');
}
