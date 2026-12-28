import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import { LANGUAGES } from '@/lib/i18n';
import { DOC_CLASSES, loadPrivacyDoc, privacyDoc } from '@/lib/inAppDocs';

// The privacy statement for someone who has not opened a data store yet. A
// visitor must be able to read what the site does with their data before they
// hand any over, so the first screen links here and /privacy opens it directly.
//
// It is shown from the lock screen, which renders before the app knows the
// user's language. The frame is therefore English, like that screen, and the
// statement itself starts in the browser's language when there is a
// translation for it.
function browserLanguage() {
  const code = (typeof navigator !== 'undefined' ? navigator.language || '' : '').slice(0, 2).toLowerCase();
  return LANGUAGES.some((l) => l.code === code) ? code : 'en';
}

export default function PrivacyDialog({ open, onOpenChange }) {
  const [language, setLanguage] = useState(browserLanguage);
  const [text, setText] = useState(privacyDoc);

  useEffect(() => {
    let stale = false;
    loadPrivacyDoc(language).then((loaded) => { if (!stale) setText(loaded); });
    return () => { stale = true; };
  }, [language]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Privacy</DialogTitle>
          <DialogDescription>What this site does with data, and what it never receives.</DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Language
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-md border border-input bg-transparent px-2 py-1 text-xs text-foreground"
          >
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </label>
        <div className={DOC_CLASSES} lang={language}>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
        </div>
      </DialogContent>
    </Dialog>
  );
}
