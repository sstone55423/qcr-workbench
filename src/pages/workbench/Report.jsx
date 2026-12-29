import React, { useState, useMemo } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useI18n } from '@/lib/I18nContext';
import { useProject } from '@/lib/ProjectContext';
import useTreatments from '@/hooks/useTreatments';
import { expectedLoss } from '@/lib/qcr/fair';
import { compareTreatment } from '@/lib/qcr/treatments';
import { toleranceStatus } from '@/lib/qcr/tolerance';
import { executiveSummary } from '@/lib/qcr/reporting';
import { currentSimulation, hasOutdatedSimulation, agreementWithAle } from '@/lib/qcr/simulation';
import { simulateResidual } from '@/lib/qcr/residual';
import { fairNumbersEqual } from '@/lib/qcr/scenarioStore';
import { findSampleById } from '@/data/sampleLibraries';
import { narrativeIsStale } from '@/lib/qcr/aiFeatures';
import { downloadText } from '@/lib/download';
import { logAudit } from '@/lib/auditLog';
import ChartCard from '@/components/charts/ChartCard';
import LossMeasuresBar from '@/components/charts/LossMeasuresBar';
import AINarrativePanel from '@/components/workbench/AINarrativePanel';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Download, Printer, Info } from 'lucide-react';

// Step 7 — executive report (port of v0 page 07): the markdown report
// rendered alongside the annual-loss-measures chart, downloadable as .md.
export default function Report() {
  const { scenario, reload } = /** @type {{scenario: any, reload: () => void}} */ (useOutletContext());
  const { treatments } = useTreatments(scenario.id);
  const { currentProject } = useProject();
  const { t } = useI18n();
  const [treatmentId, setTreatmentId] = useState('best');

  const expected = expectedLoss(scenario.fair);
  // Only a simulation from the current model enters the report; one saved by
  // an earlier model is out of date and is left out (the notice below says so).
  const saved = currentSimulation(scenario);
  const simulation = saved?.summary || null;
  const outdated = hasOutdatedSimulation(scenario);

  const compared = treatments.map((x) => ({ treatment: x, comparison: compareTreatment(scenario.fair, x) }));
  const best = compared.length
    ? compared.reduce((a, b) => (b.comparison.netBenefit > a.comparison.netBenefit ? b : a))
    : null;
  const selected = treatmentId === 'none' ? null
    : treatmentId === 'best' ? best
    : compared.find((x) => x.treatment.id === treatmentId) || best;

  const appetite = currentProject?.tolerance || null;
  const status = toleranceStatus(saved?.exceedance, appetite);
  const tolerance = status ? { ...appetite, actual: status.probability, within: status.within } : null;

  // A stale AI narrative may quote figures the model no longer produces, so
  // it stays out of the exported report until it is redrafted (the panel
  // still shows it, flagged).
  const narrative = narrativeIsStale(scenario) ? null : scenario.ai_narrative;
  const sample = scenario.sample_id ? findSampleById(scenario.sample_id) : null;

  // Report residual tail: recomputed from the current model at the saved seed,
  // capped at 50,000 iterations so opening the report cannot freeze the page
  // after a million-year run. Both sides use the same capped run, so the
  // comparison is like-for-like; the saved baseline table above is unchanged.
  const REPORT_RESIDUAL_MAX = 50000;
  const residualIterations = saved ? Math.max(100, Math.min(saved.params.iterations, REPORT_RESIDUAL_MAX)) : 0;
  const residualRun = useMemo(() => {
    if (!saved || !selected?.treatment) return null;
    return simulateResidual(scenario.fair, selected.treatment, residualIterations, saved.params.seed, 'most_likely');
  }, [saved, selected?.treatment, scenario.fair, residualIterations]);

  const details = {
    sample: !scenario.sample_id ? null
      : sample && fairNumbersEqual(sample.fair, scenario.fair) ? 'untouched' : 'edited',
    project: currentProject?.name || null,
    run: saved ? { ...saved.params, date: new Date(saved.computed_at).toLocaleString() } : null,
    agreement: simulation ? agreementWithAle(simulation, expected.ale) : null,
    treatment: selected?.treatment || null,
    residual: residualRun ? {
      baseline: residualRun.baseline,
      residual: residualRun.residual,
      caseName: residualRun.caseName,
      iterations: residualIterations,
      seed: saved.params.seed,
    } : null,
  };
  const markdown = executiveSummary(scenario, expected, simulation, selected?.comparison || null, narrative, t, tolerance, details);

  const handleDownload = () => {
    downloadText(`${scenario.sample_id || scenario.id}-risk-report.md`, markdown, 'text/markdown');
    logAudit(currentProject?.id || scenario.project_id, 'report', 'auditMsg.reportDownloaded', { name: scenario.name });
  };

  // The print stylesheet (@media print in index.css) prints only the
  // .print-report element; the browser's dialog handles save-as-PDF.
  const handlePrint = () => {
    logAudit(currentProject?.id || scenario.project_id, 'report', 'auditMsg.reportPrinted', { name: scenario.name });
    window.print();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <p className="text-sm text-muted-foreground">{t('report.intro')}</p>
        <div className="flex gap-2 items-center">
          {treatments.length > 0 && (
            <Select value={treatmentId} onValueChange={setTreatmentId}>
              <SelectTrigger className="w-56 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="best">{t('report.treatmentBest')}</SelectItem>
                <SelectItem value="none">{t('report.treatmentNone')}</SelectItem>
                {treatments.map((x) => (
                  <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" onClick={handlePrint} className="gap-2">
            <Printer className="w-4 h-4" /> {t('report.printPdf')}
          </Button>
          <Button onClick={handleDownload} className="gap-2">
            <Download className="w-4 h-4" /> {t('report.download')}
          </Button>
        </div>
      </div>

      {!simulation && (
        <div className="border border-border bg-muted/40 rounded-xl p-4 flex gap-3 text-sm">
          <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <p className="text-muted-foreground">
            {t(outdated ? 'report.outdatedSimulation' : 'report.noSimulation')}{' '}
            <Link to={`/scenarios/${scenario.id}/simulation`} className="text-primary hover:underline">
              {t('report.goSimulate')}
            </Link>
          </p>
        </div>
      )}

      <div className={`grid gap-6 ${simulation ? 'lg:grid-cols-2' : ''}`}>
        <div className="print-report border border-border rounded-xl p-6 prose prose-sm dark:prose-invert max-w-none
          [&_h1]:text-xl [&_h1]:font-heading [&_h1]:font-bold [&_h1]:mb-3
          [&_h2]:text-base [&_h2]:font-heading [&_h2]:font-semibold [&_h2]:mt-5 [&_h2]:mb-2
          [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5
          [&_p]:text-sm [&_p]:leading-relaxed [&_p]:my-2
          [&_li]:text-sm [&_ul]:my-2 [&_ul]:pl-5 [&_ul]:list-disc
          [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground
          [&_table]:w-full [&_table]:text-xs [&_table]:my-3
          [&_th]:text-left [&_th]:border-b [&_th]:border-border [&_th]:px-2 [&_th]:py-1.5
          [&_td]:border-b [&_td]:border-border/50 [&_td]:px-2 [&_td]:py-1.5
          [&_em]:text-muted-foreground">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
        </div>
        {simulation && (
          <div className="space-y-4">
            <ChartCard title={t('report.chartTitle')} subtitle={t('report.chartSubtitle')}>
              <LossMeasuresBar expected={expected} simulation={simulation} />
            </ChartCard>
            <AINarrativePanel scenario={scenario} expected={expected} simulation={simulation} comparison={selected?.comparison || null} reload={reload} />
          </div>
        )}
      </div>
      {!simulation && (
        <AINarrativePanel scenario={scenario} expected={expected} simulation={null} comparison={selected?.comparison || null} reload={reload} />
      )}
    </div>
  );
}
