// HTTP helpers and request guards shared by the Worker's endpoints.
//
// The Worker is public and has no login. Every endpoint that does real work is
// therefore bounded with the guards below: how much it will read, whose
// requests it will answer, and how often.

export const json = (data, init = {}) =>
  new Response(JSON.stringify(data), {
    ...init,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // API answers are per-request; nothing between here and the caller should keep one.
      'cache-control': 'no-store',
      ...(init.headers || {}),
    },
  });

// `code` is a stable machine-readable reason. The app translates the codes it
// knows (src/lib/ai.js); `error` is the English fallback for everything else.
export const fail = (status, message, { code, headers } = {}) =>
  json(code ? { error: message, code } : { error: message }, { status, headers });

// Reads a JSON request body without ever holding more than maxBytes of it.
// Content-Length gives a cheap early refusal, but it can be absent or wrong,
// so the bytes are counted as they arrive and nothing past the cap is kept.
// Returns { value } or { error: 'too_large' | 'invalid' }.
//
// Past the cap the rest of the upload is read and thrown away rather than cut
// off. Answering while the caller is still sending is legal HTTP, but
// `wrangler dev` (4.127) exits when a Worker does that to an upload with no
// declared length, and refusing a request is not worth a dead dev server.
// Memory is bounded either way, and the platform's own request-size limit
// bounds the read.
export async function readJson(request, maxBytes) {
  if (Number(request.headers.get('content-length')) > maxBytes) return { error: 'too_large' };
  if (!request.body) return { error: 'invalid' };
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) text = '';
    else text += decoder.decode(value, { stream: true });
  }
  if (size > maxBytes) return { error: 'too_large' };
  text += decoder.decode();
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { error: 'invalid' };
  }
}

export const isJsonRequest = (request) =>
  (request.headers.get('content-type') || '').toLowerCase().startsWith('application/json');

// True when the browser says the request came from this site's own pages.
// Browsers set Sec-Fetch-Site themselves and page script cannot change it;
// Origin is the fallback for the few that do not send it. This stops OTHER
// websites from spending this service through their visitors' browsers. It is
// not authentication: a script outside a browser can send any header it likes,
// which is why the rate limit and the daily allowance exist as well.
export function isSameOrigin(request, url) {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  return origin !== null && origin === url.origin;
}

// The caller's address as a rate-limit key. Cloudflare sets CF-Connecting-IP
// itself, so a client cannot forge it. An IPv6 address is reduced to its /64
// network: one subscriber is normally handed a whole /64 and could otherwise
// step through it to get a fresh allowance on every request.
export function clientKey(request) {
  const ip = (request.headers.get('cf-connecting-ip') || '').trim().toLowerCase();
  if (!ip) return 'unknown';
  // IPv4, including the IPv4-mapped IPv6 form (::ffff:192.0.2.1).
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1);
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined
    ? left
    : [...left, ...new Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

// Asks a Rate Limiting binding whether this caller may proceed. The binding is
// approximate and counts separately in each Cloudflare location (see
// wrangler.jsonc), so it smooths bursts from one address — it is not a hard cap.
export async function withinRateLimit(limiter, request) {
  const { success } = await limiter.limit({ key: clientKey(request) });
  return success;
}
