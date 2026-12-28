import { describe, it, expect } from 'vitest';
import { resolveProvider, hasCredentials, invokeAI } from '@/lib/ai';

// Provider resolution decides where a prompt (which embeds scenario text) is
// sent, so these rules are privacy-relevant: nothing may reach the app's own
// server unless the user explicitly chose the Cloudflare provider, and an
// explicit choice must never silently fall through to a different provider.
describe('AI provider resolution', () => {
  it('auto resolves to nothing for a keyless user — never to Cloudflare', () => {
    expect(resolveProvider({})).toBeNull();
    expect(resolveProvider({ ai_provider: 'auto' })).toBeNull();
    expect(hasCredentials('cloudflare', { ai_provider: 'auto' })).toBe(false);
  });

  it('uses Cloudflare only when it is explicitly selected and its notice is confirmed', () => {
    const confirmed = { cloudflare_ack_at: '2026-12-27T00:00:00.000Z' };
    expect(resolveProvider({ ai_provider: 'cloudflare', ...confirmed })).toBe('cloudflare');
    // Selected but not confirmed: nothing may be sent yet.
    expect(resolveProvider({ ai_provider: 'cloudflare' })).toBeNull();
    expect(resolveProvider({ ai_provider: 'cloudflare', cloudflare_ack_at: '' })).toBeNull();
    // Confirmed but not selected: the confirmation alone never opts anyone in.
    expect(resolveProvider({ ai_provider: 'auto', ...confirmed })).toBeNull();
    expect(resolveProvider({ ...confirmed })).toBeNull();
  });

  it('an unconfirmed Cloudflare choice does not fall through to a provider that has a key', async () => {
    const settings = { ai_provider: 'cloudflare', openai_key: 'k', language: 'en' };
    expect(resolveProvider(settings)).toBeNull();
    await expect(invokeAI({ prompt: 'hi', settings })).rejects.toThrow(/confirm the notice/);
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
