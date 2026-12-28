import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { AI_PROVIDERS, resolveProvider, hasCredentials, invokeAI } from '@/lib/ai';

// Provider resolution decides where a prompt (which embeds scenario text) is
// sent, so these rules are privacy-relevant: an explicit choice must never
// silently fall through to a different provider, and no provider may route a
// prompt through this app's own server.
describe('AI provider resolution', () => {
  it('auto resolves to nothing for a keyless user', () => {
    expect(resolveProvider({})).toBeNull();
    expect(resolveProvider({ ai_provider: 'auto' })).toBeNull();
  });

  // Until version 1.5 the hosted site relayed a free model ('cloudflare').
  // A store may still hold that choice, with or without its old confirmation.
  describe('the removed free option', () => {
    const saved = { ai_provider: 'cloudflare', cloudflare_ack_at: '2026-12-27T00:00:00.000Z', language: 'en' };

    it('is no longer a provider', () => {
      expect(AI_PROVIDERS.map((p) => p.id)).not.toContain('cloudflare');
      expect(hasCredentials('cloudflare', saved)).toBe(false);
      expect(resolveProvider(saved)).toBeNull();
    });

    it('a saved choice fails with its own message and does not fall through to a provider that has a key', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('nothing may be sent'); });
      try {
        await expect(invokeAI({ prompt: 'hi', settings: { ...saved, openai_key: 'k' } })).rejects.toThrow(/has been removed/);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  // The paper's fifth property, and DATA-PRIVACY.md: AI is on-device or goes
  // straight from the browser to the provider. Nothing in the app may post to
  // this site's own server.
  it('no source file sends a request to this site\'s own server', () => {
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '__tests__') continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.(js|jsx)$/.test(entry.name)) files.push(path);
      }
    };
    walk('src');
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.filter((path) => {
      const source = readFileSync(path, 'utf8');
      return /fetch\(\s*[`'"]\/(?!\/)/.test(source) || /sendBeacon|XMLHttpRequest|new WebSocket|new EventSource/.test(source);
    });
    expect(offenders).toEqual([]);
  });

  it('auto picks the first provider that has credentials', () => {
    expect(resolveProvider({ ai_provider: 'auto', openai_key: 'k', gemini_key: 'k' })).toBe('openai');
  });

  it('honors an explicit choice that is set up', () => {
    expect(resolveProvider({ ai_provider: 'gemini', openai_key: 'k', gemini_key: 'k' })).toBe('gemini');
  });

  it.each(['webllm', 'ollama', 'openai', 'nano'])(
    'an explicit %s that is not set up resolves to nothing, even with other keys present',
    (id) => {
      expect(resolveProvider({ ai_provider: id, anthropic_key: 'k' })).toBeNull();
    },
  );

  it('invokeAI refuses, naming the chosen provider, instead of rerouting', async () => {
    await expect(invokeAI({ prompt: 'hi', settings: { ai_provider: 'webllm', anthropic_key: 'k' } }))
      .rejects.toThrow(/Built-in AI \(on-device\).*not set up/);
  });

  it('invokeAI refuses for a keyless auto user', async () => {
    await expect(invokeAI({ prompt: 'hi', settings: { ai_provider: 'auto' } }))
      .rejects.toThrow(/No AI provider configured/);
  });
});
