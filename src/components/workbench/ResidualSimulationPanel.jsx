import React, { useState, useMemo } from 'react';
import { useI18n } from '@/lib/I18nContext';
import { simulateResidual, residualMeasures, residualAleCases } from '@/lib/qcr/residual';
import { ITERATION_CHOICES, DEFAULT_ITERATIONS, DEFAULT_SEED, currentSimulation } from '@/lib/qcr/simulation';
import { formatCurrency, formatPercent } from '@/lib/qcr/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { Play, Loader2, Activity } from 'lucide-react';

const CASE_LABELS = {
  low: 'residual.caseLow',
  most_likely: 'residual.caseMostLikely',
  high: 'residual.caseHigh',
};

// Residual Monte Carlo for ONE treatment. Baseline and residual run from the
// same seed, so the table reads the control's effect and not sampling noise.
// Nothing here is persisted — it is recomputed on demand from the current FAIR
// model, like every other treatment result (see CLAUDE.md).
export default function ResidualSimulationPanel({ scenario, treatment }) {
  const { t } = useI18n();
  const { toast } = useToast();
  const savedParams = currentSimulation(scenario)?.params || scenario.run_settings;
  const [iterations, setIterations] = useState(savedParams?.iterations || DEFAULT_ITERATIONS);
  const [seed, setSeed] = useState(savedParams?.seed ?? DEFAULT_SEED);
  const [threshold, setThreshold] = useState('');
  const [caseName, setCaseName] = useState('most_likely');
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);

  const type = treatment?.type || 'control';
  const isControl = type === 'control';
  const cases = useMemo(
    () => (isControl ? residualAleCases(scenario.fair, treatment) : null),
    [isControl, scenario.fair, treatment],
  );

  const handleRun = async () => {
    setRunning(true);
    // Yield a frame so the spinner paints before the synchronous simulation.
    await new Promise((resolve) => setTimeout(resolve, 30));
    try {
      setResult(simulateResidual(scenario.fair, treatment, iterations, seed, caseName));
    } catch (err) {
      toast({ title: t('residual.runFailed'), description: err.message, variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  const thresholdValue = Number(threshold);
  const hasThreshold = threshold !== '' && Number.isFinite(thresholdValue) && thresholdValue >= 0;
  const rows = result ? residualMeasures(result.baseline, result.residual, hasThreshold ? thresholdValue : null) : [];
  const resultCase = result?.caseName || caseName;

  return (
    <div className="border border-border rounded-xl p-5 space-y-4">
      <div>
        <h3 className="text-sm font-medium flex items-center gap-2 mb-1">
          <Activity className="w-4 h-4 text-primary" /> {t('residual.title')}
        </h3>
        <p className="text-xs text-muted-foreground">{t('residual.desc')}</p>
      </div>

      {cases && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-3">
            {cases.map((c) => (
              <button
                key={c.caseName}
                type="button"
                onClick={() => { setCaseName(c.caseName); setResult(null); }}
                className={`text-left border rounded-lg px-3 py-2 transition-all ${
                  caseName === c.caseName ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/30'
                }`}
              >
                <span className="block text-xs text-muted-foreground">
                  {t(CASE_LABELS[c.caseName])} · {formatPercent(c.effectiveness, 0)}
                </span>
                <span className="block text-sm font-medium tabular-nums">{formatCurrency(c.residualAle)}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t('residual.caseHelp')}</p>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs text-muted-foreground mb-1.5 block">{t('simulation.iterations')}</label>
          <Select value={String(iterations)} onValueChange={(v) => setIterations(Number(v))}>
            <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ITERATION_CHOICES.map((n) => (
                <SelectItem key={n} value={String(n)}>{n.toLocaleString()}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <label className="text-xs text-muted-foreground mb-1.5 block">{t('simulation.seed')}</label>
          <Input
            type="number" min="0" step="1" className="w-24 tabular-nums"
            value={seed}
            onChange={(e) => setSeed(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground mb-1.5 block">{t('residual.threshold')}</label>
          <Input
            type="number" min="0" step="100000" className="w-40 tabular-nums"
            placeholder={t('residual.thresholdPlaceholder')}
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
          />
        </div>
        <Button onClick={handleRun} disabled={running} className="gap-2">
          {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {running ? t('residual.running') : t('residual.run')}
        </Button>
      </div>

      {type === 'insurance' && (
        <p className="text-xs text-muted-foreground">{t('residual.insuranceNote')}</p>
      )}

      {result ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground border-b border-border">
                <th className="py-2 pr-3 font-medium text-left">{t('residual.measure')}</th>
                <th className="py-2 px-3 font-medium text-right">{t('residual.baseline')}</th>
                <th className="py-2 px-3 font-medium text-right">{t('residual.residual')}</th>
                <th className="py-2 pl-3 font-medium text-right">{t('residual.change')}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((row) => {
                const label = row.labelKey === 'residual.exceedanceRow'
                  ? t('residual.exceedanceRow', { threshold: formatCurrency(row.threshold) })
                  : t(row.labelKey);
                const fmt = (v) => (row.isProbability ? formatPercent(v) : formatCurrency(v));
                const delta = row.residual - row.baseline;
                const deltaText = Math.abs(delta) < 1e-9 ? '—' : (delta < 0 ? '−' : '+') + fmt(Math.abs(delta));
                const deltaClass = delta < -1e-9 ? 'text-emerald-600' : delta > 1e-9 ? 'text-destructive' : 'text-muted-foreground';
                return (
                  <tr key={row.labelKey + (row.threshold ?? '')} className="border-b border-border/50 last:border-0">
                    <td className="py-2 pr-3">{label}</td>
                    <td className="py-2 px-3 text-right">{fmt(row.baseline)}</td>
                    <td className="py-2 px-3 text-right">{fmt(row.residual)}</td>
                    <td className={`py-2 pl-3 text-right ${deltaClass}`}>{deltaText}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground mt-3">
            {t('residual.note', { iterations: iterations.toLocaleString(), seed })}
            {isControl && ` ${t('residual.caseNote', {
              effectiveness: formatPercent(result.effectiveness, 0),
              caseLabel: t(CASE_LABELS[resultCase]),
            })}`}
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t('residual.empty')}</p>
      )}
    </div>
  );
}
