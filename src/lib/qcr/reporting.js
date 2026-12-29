// Executive-facing report. It stands alone: a reader who never opens the app can
// see whether it is a sample, every input, the run settings and what the
// treatment assumes. AI narrative is a disclosed, provenance-stamped appendix. All prose
// lives in the xr.* dictionary keys; markdown structure (headings, table pipes,
// blockquote, emphasis) stays here so translators only ever see text.
import { translate } from '@/lib/i18n';
import { APP_VERSION } from '@/lib/citation';
import { FAIR_FACTORS, PROBABILITY_FACTORS } from '@/lib/qcr/models';
import { FACTOR_LABEL_KEYS } from '@/lib/qcr/sensitivity';
import { residualMeasures } from '@/lib/qcr/residual';

export function formatCurrency(value) {
  return '$' + Math.round(value).toLocaleString('en-US');
}

// Rates to four significant figures, so rare events don't display as 0.00 and
// the printed calculation trace multiplies out.
export function formatRate(value) {
  if (value >= 1000) return Math.round(value).toLocaleString('en-US');
  return String(Number(value.toPrecision(4)));
}

const tidyPct = (value) => `${Number((value * 100).toPrecision(4))}%`;

const REDUCTION_LABELS = [
  ['frequency_reduction', 'treatments.frequencyReduction'],
  ['vulnerability_reduction', 'treatments.vulnerabilityReduction'],
  ['primary_loss_reduction', 'treatments.primaryLossReduction'],
  ['secondary_loss_reduction', 'treatments.secondaryLossReduction'],
  ['secondary_loss_probability_reduction', 'treatments.slpReduction'],
];

const TYPE_LABELS = {
  control: 'treatments.typeControl',
  insurance: 'treatments.typeInsurance',
  avoid: 'treatments.typeAvoid',
};

const CASE_LABELS = {
  low: 'residual.caseLow',
  most_likely: 'residual.caseMostLikely',
  high: 'residual.caseHigh',
};

function formatFactor(factor, value) {
  if (PROBABILITY_FACTORS.includes(factor)) return tidyPct(value);
  return factor === 'threat_event_frequency' ? formatRate(value) : formatCurrency(value);
}

// User text inside a table cell or list item must stay on one line.
const oneLine = (text) => String(text).replace(/\s*\n\s*/g, ' ').trim();

const pct1 = (value) => (value * 100).toFixed(1) + '%';

// Callers pass the UI's t so the report renders (and downloads) in the active
// language; the default keeps pure-function callers and tests in English.
const enT = (key, vars) => translate('en', key, vars);

// tolerance (optional): { threshold, probability, actual, within } — the
// project's appetite plus the toleranceStatus() verdict, computed by the
// caller from the persisted exceedance curve.
// details (optional): { sample: 'untouched' | 'edited' | null, project, run,
// agreement, treatment } — provenance the report page collects.
export function executiveSummary(scenario, expected, simulation = null, treatment = null, aiNarrative = null, t = enT, tolerance = null, details = {}) {
  const c = formatCurrency;
  const lines = [
    `# ${t('xr.title', { name: scenario.name })}`,
    '',
    ...(details.sample ? [`> **${t(details.sample === 'edited' ? 'xr.sampleEdited' : 'xr.sampleNotice')}**`, ''] : []),
    ...(details.project ? [t('xr.project', { name: details.project }), ''] : []),
    t('xr.riskStatement', { description: scenario.description }),
    t('xr.owner', { owner: scenario.owner }),
    '',
    `## ${t('xr.exposureTitle')}`,
    '',
    t('xr.exposureBody', { ale: c(expected.ale), lef: formatRate(expected.lef), lm: c(expected.lossMagnitude) }),
  ];
  if (simulation) {
    const tailMultiple = expected.ale ? simulation.percentile_95 / expected.ale : 0;
    lines.push(
      '',
      t('xr.mcP95', { p95: c(simulation.percentile_95) }),
      '',
      `### ${t('xr.interpretTitle')}`,
      '',
      t('xr.interpretBody'),
      '',
      `| ${t('xr.colMeasure')} | ${t('xr.colAnnualLoss')} | ${t('xr.colInterpretation')} |`,
      '|---|---:|---|',
      `| ${t('xr.rowAle')} | ${c(expected.ale)} | ${t('xr.rowAleNote')} |`,
      `| ${t('xr.rowMean')} | ${c(simulation.mean)} | ${t('xr.rowMeanNote')} |`,
      `| ${t('xr.rowMedian')} | ${c(simulation.median)} | ${t('xr.rowMedianNote')} |`,
      `| ${t('xr.rowP90')} | ${c(simulation.percentile_90)} | ${t('xr.rowP90Note')} |`,
      `| ${t('xr.rowP95')} | ${c(simulation.percentile_95)} | ${t('xr.rowP95Note')} |`,
      `| ${t('xr.rowP99')} | ${c(simulation.percentile_99)} | ${t('xr.rowP99Note')} |`,
      '',
      t('xr.tailBody', { multiple: tailMultiple.toFixed(1), zero: pct1(simulation.probability_of_zero_loss) }),
    );
    if (details.agreement && !details.agreement.ok) {
      lines.push('', `> **${t('simulation.reconcileWarn', { ale: c(expected.ale), percent: pct1(details.agreement.relative) })}**`);
    }
    if (details.run) {
      lines.push('', t('simulation.runStamp', {
        iterations: details.run.iterations.toLocaleString(), seed: details.run.seed, date: details.run.date,
      }));
    }
    if (tolerance) {
      lines.push(
        '',
        t(tolerance.within ? 'xr.toleranceWithin' : 'xr.toleranceExceeds', {
          appetite: pct1(tolerance.probability),
          threshold: c(tolerance.threshold),
          actual: pct1(tolerance.actual),
        }),
      );
    }
  }
  if (treatment) {
    lines.push(
      '',
      `## ${t('xr.treatmentTitle')}`,
      '',
      t('xr.treatmentBody', { reduction: c(treatment.riskReduction), net: c(treatment.netBenefit) }),
    );
    const chosen = details.treatment;
    if (chosen) {
      const type = chosen.type || 'control';
      const name = oneLine(chosen.name).replaceAll('|', '/');
      const costKey = type === 'insurance' ? 'treatments.premium'
        : type === 'avoid' ? 'treatments.avoidCost' : 'treatments.annualCost';
      const rows = [];
      if (chosen.alternative_to) rows.push(`| ${t('treatments.alternativeTo')} | ${t('treatments.alternativeBadge')} |`);
      rows.push(`| ${t(costKey)} | ${c(chosen.annual_cost)} |`);
      if (type === 'control') {
        rows.push(...REDUCTION_LABELS.map(([field, key]) => `| ${t(key)} | ${tidyPct(chosen[field] || 0)} |`));
        rows.push(`| ${t('treatments.effectivenessTitle')} | ${t('xr.effectiveness', {
          low: tidyPct(chosen.effectiveness_low ?? 1),
          mostLikely: tidyPct(chosen.effectiveness_most_likely ?? 1),
          high: tidyPct(chosen.effectiveness_high ?? 1),
        })} |`);
      }
      if (type === 'insurance') {
        rows.push(`| ${t('treatments.retention')} | ${c(chosen.retention || 0)} |`);
        rows.push(`| ${t('treatments.limit')} | ${c(chosen.limit || 0)} |`);
      }
      rows.push(`| ${t('treatments.residualAle')} | ${c(treatment.residualAle)} |`);
      lines.push(
        '',
        t('xr.treatmentName', { name, type: t(TYPE_LABELS[type] || TYPE_LABELS.control) }),
        '',
        `| ${t('xr.colMeasure')} | ${name} |`,
        '|---|---:|',
        ...rows,
      );
      if (type === 'insurance') lines.push('', t('xr.insuranceNote'));
      if (type === 'avoid') lines.push('', t('xr.avoidNote'));
    }
  }
  if (details.residual) {
    const { baseline, residual, caseName = 'most_likely', iterations, seed } = details.residual;
    const chosen = details.treatment;
    const name = chosen ? oneLine(chosen.name).replaceAll('|', '/') : '';
    const measures = residualMeasures(baseline, residual, tolerance?.threshold ?? null);
    const fmt = (row, value) => (row.isProbability ? pct1(value) : c(value));
    lines.push(
      '',
      `### ${t('xr.residualTitle', { name })}`,
      '',
      t('xr.residualBody', { caseLabel: t(CASE_LABELS[caseName] || CASE_LABELS.most_likely) }),
      '',
      `| ${t('xr.colMeasure')} | ${t('residual.baseline')} | ${t('residual.residual')} | ${t('residual.change')} |`,
      '|---|---:|---:|---:|',
      ...measures.map((row) => {
        const label = row.labelKey === 'residual.exceedanceRow'
          ? t('residual.exceedanceRow', { threshold: c(row.threshold) })
          : t(row.labelKey);
        const delta = row.residual - row.baseline;
        const deltaText = Math.abs(delta) < 1e-9 ? '—' : (delta < 0 ? '−' : '+') + fmt(row, Math.abs(delta));
        return `| ${label} | ${fmt(row, row.baseline)} | ${fmt(row, row.residual)} | ${deltaText} |`;
      }),
      '',
      t('xr.residualRun', { iterations: Number(iterations).toLocaleString('en-US'), seed }),
    );
    if ((chosen?.type || 'control') === 'insurance') lines.push('', t('residual.insuranceNote'));
  }
  const factors = FAIR_FACTORS.filter((factor) => scenario.fair?.[factor]);
  if (factors.length) {
    lines.push(
      '',
      `## ${t('xr.inputsTitle')}`,
      '',
      `| ${t('xr.colFactor')} | ${t('assumptions.minimum')} | ${t('assumptions.mostLikely')} | ${t('assumptions.maximum')} |`,
      '|---|---:|---:|---:|',
      ...factors.map((factor) => {
        const x = scenario.fair[factor];
        return `| ${t(FACTOR_LABEL_KEYS[factor])} | ${[x.minimum, x.most_likely, x.maximum].map((v) => formatFactor(factor, v)).join(' | ')} |`;
      }),
    );
  }
  lines.push('', `## ${t('xr.assumptionsTitle')}`, '', ...(scenario.assumptions || []).map((item) => `- ${item}`));
  const rationales = FAIR_FACTORS
    .filter((factor) => scenario.fair?.[factor]?.rationale)
    .map((factor) => `- **${t(FACTOR_LABEL_KEYS[factor])}:** ${oneLine(scenario.fair[factor].rationale)}`);
  if (rationales.length) {
    lines.push('', `### ${t('xr.rationaleTitle')}`, '', ...rationales);
  }
  if (aiNarrative?.text) {
    const p = aiNarrative.provenance || {};
    lines.push(
      '',
      `## ${t('xr.aiTitle')}`,
      '',
      `> ${t('xr.aiDisclosure')}`,
      '',
      aiNarrative.text,
      '',
      `*${t('xr.aiProvenance', { label: p.label || p.provider || 'AI', model: p.model || '—', date: p.at || '—' })}*`,
    );
  }
  lines.push('', '---', '', t('xr.version', { version: APP_VERSION }), '', `*${t('xr.methodology')}*`);
  return lines.join('\n');
}
