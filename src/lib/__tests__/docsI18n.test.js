import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { AI_PROVIDERS } from '@/lib/ai';
import { CURRENT_ITERATIONS, LEGACY_ITERATIONS } from '@/lib/localdb/crypto';

// The Help dialogs lazy-load translated copies of the two in-app documents
// from docs/i18n/ (English at the repo root stays authoritative). This guards
// against a language being added to the app without its documents.
const LANGS = ['es', 'de', 'fr', 'pt', 'tr', 'ru'];
const DOCS = ['DATA-PRIVACY', 'AI-GOVERNANCE'];
const PAIRS = DOCS.flatMap((doc) => LANGS.map((lang) => [doc, lang]));

const read = (...parts) => fs.readFileSync(path.join(process.cwd(), ...parts), 'utf-8');

describe('translated in-app documents', () => {
  it.each(PAIRS)(
    '%s.%s.md exists and is a substantive markdown document',
    (doc, lang) => {
      const file = path.join(process.cwd(), 'docs', 'i18n', `${doc}.${lang}.md`);
      expect(fs.existsSync(file), `${file} missing`).toBe(true);
      const text = fs.readFileSync(file, 'utf-8');
      expect(text.startsWith('# ')).toBe(true);
      expect(text.length).toBeGreaterThan(500);
      // Each translation must carry the authoritative-English note (a blockquote
      // naming the original file near the top).
      expect(text.slice(0, 500)).toContain(`${doc}.md`);
    },
  );

  // What a translation must share with the English original whatever the
  // language: its sections, table rows and list items, the code terms it
  // quotes, and every number. An English edit that never reaches a
  // translation changes at least one of these. That went unnoticed before this
  // test: the translations kept describing Google-hosted fonts and an old
  // key-derivation count after the English had moved on.
  function shape(text, doc) {
    const lines = text.split(/\r?\n/);
    const count = (pattern) => lines.filter((line) => pattern.test(line)).length;
    return {
      sections: count(/^## /),
      subsections: count(/^### /),
      tableRows: count(/^\|/),
      bullets: count(/^- /),
      numberedItems: count(/^\d+\. /),
      // The translator's note names the original file, which the original
      // itself has no reason to.
      codeTerms: [...new Set([...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]))]
        .filter((term) => term !== `${doc}.md`).sort(),
      // Digits only, so 600,000 / 600.000 / 600 000 all compare equal.
      numbers: [...text.matchAll(/\d[\d.,\u00a0 ]*\d|\d/g)].map((m) => m[0].replace(/\D/g, '')).sort(),
    };
  }

  it.each(PAIRS)(
    '%s.%s.md keeps the sections, code terms and numbers of the English original',
    (doc, lang) => {
      expect(shape(read('docs', 'i18n', `${doc}.${lang}.md`), doc)).toEqual(shape(read(`${doc}.md`), doc));
    },
  );
});

// Facts in the privacy document that come straight from code or configuration.
// Two of them have gone stale before. Changing any of them must change the
// document too.
describe('the privacy document states what the code does', () => {
  const privacy = read('DATA-PRIVACY.md');

  it('is right that the hosted site keeps no per-request log', () => {
    // The promise is only true while Cloudflare's invocation log is off.
    const config = read('wrangler.jsonc').split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('//')).join('\n');
    expect(privacy).toContain('per-request log switched off');
    expect(config).toMatch(/"invocation_logs"\s*:\s*false/);
  });

  it('gives the key-derivation counts the code uses', () => {
    expect(privacy).toContain(`${CURRENT_ITERATIONS.toLocaleString('en-US')} iterations`);
    expect(privacy).toContain(`${LEGACY_ITERATIONS.toLocaleString('en-US')} iterations`);
  });

  it('names every AI provider a prompt can be sent to', () => {
    const NAMED_AS = {
      anthropic: 'Anthropic',
      openai: 'OpenAI',
      gemini: 'Google Gemini',
      ollama: 'Ollama',
      qwen: 'Qwen',
      cerebras: 'Cerebras',
      nano: 'Chrome built-in AI',
      webllm: 'WebLLM',
    };
    for (const { id } of AI_PROVIDERS) {
      expect(NAMED_AS[id], `"${id}" is a new provider: say in DATA-PRIVACY.md where its prompts go, then add it here`).toBeTruthy();
      expect(privacy).toContain(NAMED_AS[id]);
    }
  });

  it('is right that no AI prompt goes through this site\'s server', () => {
    // True only while the Worker has no AI route and no AI binding. A hosted
    // model would need both, and would put user text on the server.
    expect(privacy).toContain("No AI prompt goes through this site's server.");
    expect(fs.existsSync(path.join(process.cwd(), 'worker', 'ai.js'))).toBe(false);
    expect(read('worker/index.js')).not.toMatch(/env\.AI\b|\/api\/ai'\)/);
    expect(read('wrangler.jsonc')).not.toMatch(/"ai"\s*:/);
    expect(AI_PROVIDERS.map((p) => p.id)).not.toContain('cloudflare');
  });
});
