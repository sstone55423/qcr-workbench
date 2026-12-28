// The two documents the app shows to its users — the privacy statement and the
// AI governance notes — and how to load one in a given language.
//
// They are imported as raw markdown so the app always renders the same source
// the repo ships. Translations live in docs/i18n/ as separate lazy chunks
// (each notes that the English original is authoritative); English is the
// fallback for a language that has none, and for a chunk that fails to load.
import privacyDoc from '../../DATA-PRIVACY.md?raw';
import governanceDoc from '../../AI-GOVERNANCE.md?raw';

const privacyTranslations = import.meta.glob('../../docs/i18n/DATA-PRIVACY.*.md', { query: '?raw', import: 'default' });
const governanceTranslations = import.meta.glob('../../docs/i18n/AI-GOVERNANCE.*.md', { query: '?raw', import: 'default' });

async function load(loaders, language, fallback) {
  const loader = loaders[Object.keys(loaders).find((k) => k.endsWith(`.${language}.md`)) || ''];
  if (!loader) return fallback;
  try {
    return await loader();
  } catch {
    return fallback; // chunk fetch failed (e.g. offline before first use)
  }
}

export { privacyDoc, governanceDoc };
export const loadPrivacyDoc = (language) => load(privacyTranslations, language, privacyDoc);
export const loadGovernanceDoc = (language) => load(governanceTranslations, language, governanceDoc);

// How a rendered document is laid out. Tailwind's `prose` classes come from the
// typography plugin, which this project does not have, so the rules are
// explicit, as on the Report page.
export const DOC_CLASSES = [
  'help-doc max-w-none text-sm',
  '[&_h1]:text-xl [&_h1]:font-heading [&_h1]:font-bold [&_h1]:mb-3',
  '[&_h2]:text-base [&_h2]:font-heading [&_h2]:font-semibold [&_h2]:mt-6 [&_h2]:mb-2',
  '[&_h3]:text-sm [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5',
  '[&_p]:leading-relaxed [&_p]:my-2 [&_p]:break-words',
  '[&_ul]:my-2 [&_ul]:pl-5 [&_ul]:list-disc [&_ol]:my-2 [&_ol]:pl-5 [&_ol]:list-decimal',
  '[&_li]:my-1 [&_li]:leading-relaxed [&_li]:break-words',
  '[&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground',
  '[&_table]:w-full [&_table]:text-xs [&_table]:my-3',
  '[&_th]:text-left [&_th]:align-bottom [&_th]:border-b [&_th]:border-border [&_th]:px-2 [&_th]:py-1.5',
  '[&_td]:align-top [&_td]:border-b [&_td]:border-border/50 [&_td]:px-2 [&_td]:py-1.5 [&_td]:break-words',
  '[&_code]:text-xs [&_code]:bg-muted [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5',
  '[&_pre]:my-3 [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-xs [&_pre]:whitespace-pre-wrap',
  '[&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_a]:text-primary [&_a]:underline',
].join(' ');
