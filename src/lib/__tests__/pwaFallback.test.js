import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

// The service worker's navigation fallback answers a page navigation with the
// app shell, which is what lets the SPA load with no network. It must not
// answer for the Worker's own paths, or a browser that opens /mcp is served
// index.html and renders the SPA's "Page Not Found" instead of the Worker's
// real reply. This reads the built config the way the docsI18n test reads the
// docs: the invariant lives in vite.config.js, not in runnable app code.
const source = readFileSync('vite.config.js', 'utf8');
const match = source.match(/navigateFallbackDenylist:\s*\[([\s\S]*?)\]/);
const denylist = match ? new Function(`return [${match[1]}];`)() : [];
const denied = (path) => denylist.some((re) => re.test(path));

describe('the service worker navigation fallback', () => {
  it('declares a denylist', () => {
    expect(match, 'navigateFallbackDenylist not found in vite.config.js').toBeTruthy();
    expect(denylist.length).toBeGreaterThan(0);
  });

  it.each(['/mcp', '/api/health', '/api/projects', '/.well-known/oauth-protected-resource'])(
    'sends %s to the network instead of the app shell',
    (path) => {
      expect(denied(path)).toBe(true);
    },
  );

  it.each(['/', '/privacy', '/projects/abc', '/scenarios'])(
    'still lets the app shell answer %s',
    (path) => {
      expect(denied(path)).toBe(false);
    },
  );
});
