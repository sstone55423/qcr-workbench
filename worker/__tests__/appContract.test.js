// The app and the Worker's /api/ai route, wired together: the app's real
// prompt builders and AI client on one side, the Worker's real handler on the
// other, with only the model itself stood in for. This is what catches the two
// halves drifting apart — a prompt that outgrows the Worker's cap, a changed
// request shape, or a refusal the app no longer explains.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The free option selected, and its notice confirmed: without the second the
// app never sends anything here (src/lib/ai.js, hasCredentials).
const settings = { ai_provider: 'cloudflare', cloudflare_ack_at: '2026-12-27T00:00:00.000Z', language: 'en' };
vi.mock('@/lib/localdb/store', () => ({ appSettings: { get: async () => settings } }));

import worker from '../index.js';
import { MAX_PROMPT_CHARS } from '../ai.js';
import { ORIGIN, makeEnv, withCf } from './helpers.js';
import { invokeAI } from '@/lib/ai';
import { loadLanguage, translate } from '@/lib/i18n';
import { draftExecutiveNarrative, suggestScenarioAssumptions, suggestScenarioTreatments } from '@/lib/qcr/aiFeatures';
import { SAMPLE_LIBRARIES } from '@/data/sampleLibraries';
import { expectedLoss } from '@/lib/qcr/fair';

// The model, stood in for the way the real one was seen to behave (Llama 3.3
// on Workers AI, 2026-12-27):
//   - a narrative comes back as text with RAW line breaks between the
//     paragraphs inside the JSON string — not valid JSON as it stands;
//   - a suggestion list comes back valid, and the binding then hands over the
//     parsed object rather than the text.
const NARRATIVE_TEXT = '{"narrative":"First paragraph.\n\nSecond paragraph.","key_risks":["Risk"],"recommended_actions":["Act"]}';
const TREATMENT = {
  name: 'Immutable backups', rationale: 'Bounds the restore.', annual_cost: 50000,
  frequency_reduction: 0, vulnerability_reduction: 0, primary_loss_reduction: 0.6, secondary_loss_reduction: 0,
};
const likeTheRealModel = async (_model, input) => {
  const prompt = input.messages[0].content;
  if (prompt.includes('narrative section')) return { response: NARRATIVE_TEXT };
  if (prompt.includes('shortlist risk treatments')) return { response: { suggestions: [TREATMENT] } };
  return { response: { suggestions: [{ text: 'An assumption.', rationale: 'Why.' }] } };
};

let env;
let callerLocation; // what Cloudflare would report about where the caller is
beforeEach(() => {
  settings.language = 'en';
  callerLocation = {};
  env = makeEnv({ AI: { run: vi.fn(likeTheRealModel) } });
  // The browser's fetch, pointed at the Worker. A browser adds Sec-Fetch-Site
  // itself; everything else is exactly what the app sent.
  vi.stubGlobal('fetch', (path, init) => worker.fetch(
    withCf(new Request(ORIGIN + path, { ...init, headers: { ...init.headers, 'sec-fetch-site': 'same-origin' } }), callerLocation),
    env,
  ));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const samples = SAMPLE_LIBRARIES.flatMap((library) => library.scenarios);
const simulation = { mean: 1e6, median: 0, percentile_95: 3e6, percentile_99: 5e6, probability_of_zero_loss: 0.75 };
const comparison = { riskReduction: 3e5, annualCost: 1.5e5, netBenefit: 1.5e5 };

describe('the app\'s AI requests and the Worker\'s limits', () => {
  it('every bundled sample\'s narrative, assumption and treatment requests are accepted, with room to spare', async () => {
    settings.language = 'ru'; // the longest language directive
    env.AI_DAILY_LIMIT = String(samples.length * 3); // this test alone is a few hundred requests
    for (const sample of samples) {
      const scenario = { ...sample, owner: 'Dana Okonkwo-Reyes' };
      const expected = expectedLoss(sample.fair);
      const narrative = await draftExecutiveNarrative({ scenario, expected, simulation, comparison });
      expect(narrative.text).toContain('First paragraph.\n\nSecond paragraph.');
      expect((await suggestScenarioAssumptions({ scenario })).suggestions).toEqual([{ text: 'An assumption.', rationale: 'Why.' }]);
      expect((await suggestScenarioTreatments({ scenario, expected, treatments: [{ name: 'EDR rollout' }] })).suggestions).toEqual([TREATMENT]);
    }
    expect(env.AI.run).toHaveBeenCalledTimes(samples.length * 3);
    const longest = Math.max(...env.AI.run.mock.calls.map(([, input]) => input.messages[0].content.length));
    // Bundled content must leave at least half the cap for a user's own, longer scenario text.
    expect(longest).toBeGreaterThan(1000);
    expect(longest).toBeLessThan(MAX_PROMPT_CHARS / 2);
    // The risk owner is a named person, and no request carries the name.
    const sent = env.AI.run.mock.calls.map(([, input]) => input.messages[0].content).join('\n');
    expect(sent).not.toContain('Okonkwo');
  });

  it('nothing is sent until the notice beside the setting is confirmed', async () => {
    const unconfirmed = { ...settings, cloudflare_ack_at: '' };
    await expect(invokeAI({ prompt: 'hi', settings: unconfirmed })).rejects.toThrow(translate('en', 'ai.cfAckNeeded'));
    expect(env.AI.run).not.toHaveBeenCalled();
    expect(env.AI_LIMITER.limit).not.toHaveBeenCalled();
  });

  it('the settings page\'s connection test gets through', async () => {
    env.AI.run.mockResolvedValue({ response: 'OK' });
    expect(await invokeAI({ prompt: 'Reply with the single word OK.', settings })).toBe('OK');
    // The request is the prompt and nothing else.
    expect(env.AI.run.mock.calls[0][1].messages).toEqual([{ role: 'user', content: 'Reply with the single word OK.' }]);
  });

  describe('refusals are explained in the user\'s language', () => {
    it.each([
      ['the daily allowance is used up', () => { env.AI_DAILY_LIMIT = '1'; return invokeAI({ prompt: 'first', settings }); }, 'ai.cfDailyLimit'],
      ['the address is over its burst limit', () => { env.AI_LIMITER.limit.mockResolvedValue({ success: false }); }, 'ai.cfBusy'],
      ['the free AI is switched off', () => { env.AI_DAILY_LIMIT = '0'; }, 'ai.cfUnavailable'],
      ['the free AI is switched off where the caller is', () => { env.AI_EUROPE = 'off'; callerLocation = { country: 'ES', isEUCountry: '1' }; }, 'ai.cfRegion'],
      ['the model does not answer', () => { vi.spyOn(console, 'error').mockImplementation(() => {}); env.AI.run.mockRejectedValue(new Error('down')); }, 'ai.cfUnavailable'],
    ])('when %s', async (_label, arrange, key) => {
      await loadLanguage('es');
      settings.language = 'es';
      await arrange();
      const message = translate('es', key);
      expect(message).not.toBe(translate('en', key)); // really the Spanish text
      await expect(invokeAI({ prompt: 'hola', settings })).rejects.toThrow(message);
    });

    it('when the request is too long', async () => {
      await expect(invokeAI({ prompt: 'a'.repeat(MAX_PROMPT_CHARS + 1), settings }))
        .rejects.toThrow(translate('en', 'ai.cfTooLong'));
    });
  });
});
