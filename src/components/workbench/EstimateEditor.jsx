import React, { useState } from 'react';
import { useI18n } from '@/lib/I18nContext';
import { calibrateEstimate, calibrationProblem } from '@/lib/qcr/calibration';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import InfoTip from '@/components/InfoTip';
import { Target } from 'lucide-react';

// Why an interval could not be used → the message that says so.
const PROBLEM_KEYS = {
  bounds: 'assumptions.ciError',
  upperBound: 'assumptions.probabilityError',
  mostLikely: 'assumptions.ciModeError',
};

// Three number inputs (min / most likely / max) for one FAIR factor —
// the React equivalent of v0's edit_estimate helper — plus a calibrated-
// estimator entry mode: a 90% range, optionally with the analyst's own most
// likely value, that fills the three points so the estimate's 5th–95th
// percentile range matches (see lib/qcr/calibration.js). When it cannot match,
// or when a most likely value had to be chosen for the analyst, a note under
// the fields says what was done; editing a field dismisses it.
// `probability` marks a factor bounded above by 1 (vulnerability, secondary-
// loss probability).
export default function EstimateEditor({ labelKey, helpKey, estimate, onChange, probability = false }) {
  const { t, language } = useI18n();
  const [ciOpen, setCiOpen] = useState(false);
  const [ciLower, setCiLower] = useState('');
  const [ciMost, setCiMost] = useState('');
  const [ciUpper, setCiUpper] = useState('');
  const [ciError, setCiError] = useState(null); // i18n key of the message, or null
  const [ciNote, setCiNote] = useState(null); // { key, vars, caution } after a fill, or null

  const set = (field) => (e) => {
    const value = e.target.value === '' ? '' : Number(e.target.value);
    setCiNote(null);
    onChange({ ...estimate, [field]: value });
  };

  const applyCi = () => {
    // An empty field is not zero — Number('') would silently read it as 0.
    const read = (text) => (text === '' ? NaN : Number(text));
    const input = {
      lower: read(ciLower),
      upper: read(ciUpper),
      mostLikely: ciMost === '' ? null : Number(ciMost),
      upperBound: probability ? 1 : Infinity,
    };
    const problem = calibrationProblem(input);
    if (problem) {
      setCiError(PROBLEM_KEYS[problem]);
      return;
    }
    const result = calibrateEstimate(input);
    setCiError(null);
    onChange({ ...estimate, ...result.estimate });
    const plain = new Intl.NumberFormat(language, { maximumSignificantDigits: 6 });
    if (!result.exact) {
      setCiNote({
        key: 'assumptions.ciNoteInexact',
        vars: { lower: plain.format(result.range.lower), upper: plain.format(result.range.upper) },
        caution: true,
      });
    } else if (result.shifted) {
      setCiNote({ key: 'assumptions.ciNoteShifted', vars: {}, caution: false });
    } else {
      setCiNote(null);
    }
    setCiOpen(false);
  };

  const ordered =
    typeof estimate.minimum === 'number' && typeof estimate.most_likely === 'number' &&
    typeof estimate.maximum === 'number' &&
    estimate.minimum >= 0 && estimate.minimum <= estimate.most_likely && estimate.most_likely <= estimate.maximum;
  const overOne = probability && typeof estimate.maximum === 'number' && estimate.maximum > 1;

  return (
    <div className="border border-border rounded-xl p-4">
      <div className="flex items-baseline justify-between mb-3">
        <h4 className="text-sm font-medium flex items-center gap-1.5">
          {t(labelKey)}
          {helpKey && <InfoTip text={t(helpKey)} className="self-center" />}
        </h4>
        {estimate.unit && <span className="text-xs text-muted-foreground">{estimate.unit}</span>}
      </div>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {[
          ['minimum', 'assumptions.minimum'],
          ['most_likely', 'assumptions.mostLikely'],
          ['maximum', 'assumptions.maximum'],
        ].map(([field, key]) => (
          <div key={field}>
            <label className="text-xs text-muted-foreground mb-1 block">{t(key)}</label>
            <Input
              type="number"
              min="0"
              max={probability ? '1' : undefined}
              step="any"
              value={estimate[field]}
              onChange={set(field)}
              className="tabular-nums"
            />
          </div>
        ))}
      </div>
      {!ordered && (
        <p className="text-xs text-destructive mt-2">{t('assumptions.orderError')}</p>
      )}
      {overOne && (
        <p className="text-xs text-destructive mt-2">{t('assumptions.probabilityError')}</p>
      )}
      {ciNote && (
        <p
          role="status"
          className={`text-xs mt-2 ${ciNote.caution ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}
        >
          {t(ciNote.key, ciNote.vars)}
        </p>
      )}
      <div className="mt-3">
        <label className="text-xs text-muted-foreground mb-1 block">{t('assumptions.rationaleLabel')}</label>
        <textarea
          rows={2}
          aria-label={t('assumptions.rationaleLabel')}
          className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [field-sizing:content]"
          value={estimate.rationale || ''}
          onChange={(e) => onChange({ ...estimate, rationale: e.target.value })}
          placeholder={t('assumptions.rationalePlaceholder')}
        />
      </div>
      {!ciOpen ? (
        <div className="mt-3 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCiOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
          >
            <Target className="w-3.5 h-3.5" /> {t('assumptions.ciToggle')}
          </button>
          <InfoTip text={t('assumptions.ciTooltip')} />
        </div>
      ) : (
        <div className="mt-3 border-t border-border pt-3 space-y-2">
          <p className="text-xs text-muted-foreground">{t('assumptions.ciHint')}</p>
          {/* Same three columns as the points above, which these fill. items-end
              keeps the inputs level when a translated label wraps. */}
          <div className="grid grid-cols-3 gap-2 sm:gap-3 items-end">
            {[
              { labelKey: 'assumptions.ciLower', value: ciLower, set: setCiLower },
              { labelKey: 'assumptions.ciMostLikely', value: ciMost, set: setCiMost },
              { labelKey: 'assumptions.ciUpper', value: ciUpper, set: setCiUpper },
            ].map((field) => (
              <div key={field.labelKey}>
                <label className="text-xs text-muted-foreground mb-1 block">{t(field.labelKey)}</label>
                <Input
                  type="number"
                  min="0"
                  max={probability ? '1' : undefined}
                  step="any"
                  className="tabular-nums"
                  value={field.value}
                  onChange={(e) => field.set(e.target.value)}
                />
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={applyCi} className="text-xs">
              {t('assumptions.ciApply')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => { setCiOpen(false); setCiError(null); }} className="text-xs">
              {t('common.cancel')}
            </Button>
          </div>
          {ciError && <p className="text-xs text-destructive">{t(ciError)}</p>}
        </div>
      )}
    </div>
  );
}
