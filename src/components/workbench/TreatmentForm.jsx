import React, { useState, useEffect } from 'react';
import { useI18n } from '@/lib/I18nContext';
import { formatPercent } from '@/lib/qcr/format';
import { MAX_EFFECTIVENESS, TREATMENT_TYPES } from '@/lib/qcr/models';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';

const REDUCTIONS = [
  { key: 'frequency_reduction', labelKey: 'treatments.frequencyReduction' },
  { key: 'vulnerability_reduction', labelKey: 'treatments.vulnerabilityReduction' },
  { key: 'primary_loss_reduction', labelKey: 'treatments.primaryLossReduction' },
  { key: 'secondary_loss_reduction', labelKey: 'treatments.secondaryLossReduction' },
  { key: 'secondary_loss_probability_reduction', labelKey: 'treatments.slpReduction' },
];

const EFFECTIVENESS = [
  { key: 'effectiveness_low', labelKey: 'treatments.effectivenessLow' },
  { key: 'effectiveness_most_likely', labelKey: 'treatments.effectivenessMostLikely' },
  { key: 'effectiveness_high', labelKey: 'treatments.effectivenessHigh' },
];

const TYPE_LABELS = {
  control: 'treatments.typeControl',
  insurance: 'treatments.typeInsurance',
  avoid: 'treatments.typeAvoid',
};

// Everything starts at zero. A prefilled reduction is an assumption the user
// never made, and it is easy to miss when only one slider is being set.
// Effectiveness starts at 100% for each case — the reductions the user enters
// apply in full until they give a low or high case.
const DEFAULTS = {
  type: 'control',
  name: '',
  annual_cost: 0,
  frequency_reduction: 0,
  vulnerability_reduction: 0,
  primary_loss_reduction: 0,
  secondary_loss_reduction: 0,
  secondary_loss_probability_reduction: 0,
  effectiveness_low: 1,
  effectiveness_most_likely: 1,
  effectiveness_high: 1,
  retention: 0,
  limit: 0,
  alternative_to: null,
};

// `draft` optionally pre-fills create mode (e.g. an AI-suggested treatment the
// user chose to review); the user still adjusts and explicitly saves it.
// `otherTreatments` are the scenario's existing treatments, for the
// "Alternative to" setting.
export default function TreatmentForm({ open, treatment, draft = null, otherTreatments = [], onClose, onSubmit, saving }) {
  const { t } = useI18n();
  const [form, setForm] = useState(DEFAULTS);

  useEffect(() => {
    if (open) {
      const source = treatment || draft || {};
      setForm({
        ...DEFAULTS,
        ...source,
        type: source.type || 'control',
        alternative_to: source.alternative_to ?? null,
        effectiveness_low: source.effectiveness_low ?? 1,
        effectiveness_most_likely: source.effectiveness_most_likely ?? 1,
        effectiveness_high: source.effectiveness_high ?? 1,
        retention: source.retention ?? 0,
        limit: source.limit ?? 0,
      });
    }
  }, [open, treatment, draft]);

  const type = form.type || 'control';
  const alternatives = otherTreatments.filter((x) => x.id !== treatment?.id);
  const costLabel = type === 'insurance' ? 'treatments.premium'
    : type === 'avoid' ? 'treatments.avoidCost' : 'treatments.annualCost';

  const submit = () => {
    onSubmit({
      ...form,
      type,
      alternative_to: form.alternative_to || null,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{treatment ? t('treatments.editTitle') : t('treatments.newTitle')}</DialogTitle>
          <DialogDescription>{t('treatments.formDesc')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5 py-2">
          <div>
            <label className="text-sm font-medium mb-1.5 block">{t('treatments.type')}</label>
            <Select value={type} onValueChange={(v) => setForm((f) => ({ ...f, type: v }))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {TREATMENT_TYPES.map((value) => (
                  <SelectItem key={value} value={value}>{t(TYPE_LABELS[value])}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-1.5">
              {t(type === 'insurance' ? 'treatments.typeInsuranceHelp'
                : type === 'avoid' ? 'treatments.typeAvoidHelp' : 'treatments.typeControlHelp')}
            </p>
          </div>
          <div>
            <label className="text-sm font-medium mb-1.5 block">{t('treatments.name')}</label>
            <Input placeholder={t('treatments.defaultName')} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div>
            <label className="text-sm font-medium mb-1.5 block">{t(costLabel)}</label>
            <Input
              type="number" min="0" step="10000" className="tabular-nums"
              value={form.annual_cost}
              onChange={(e) => setForm((f) => ({ ...f, annual_cost: Math.max(0, Number(e.target.value) || 0) }))}
            />
          </div>

          {type === 'control' && (
            <>
              {REDUCTIONS.map(({ key, labelKey }) => (
                <div key={key}>
                  <div className="flex items-baseline justify-between mb-1.5">
                    <label className="text-sm font-medium">{t(labelKey)}</label>
                    <span className="text-xs text-muted-foreground tabular-nums">{formatPercent(form[key] || 0, 0)}</span>
                  </div>
                  <Slider
                    value={[Math.round((form[key] || 0) * 100)]}
                    min={0} max={100} step={1}
                    onValueChange={([v]) => setForm((f) => ({ ...f, [key]: v / 100 }))}
                  />
                </div>
              ))}
              <div className="border-t border-border pt-4">
                <p className="text-sm font-medium mb-1">{t('treatments.effectivenessTitle')}</p>
                <p className="text-xs text-muted-foreground mb-3">{t('treatments.effectivenessHelp')}</p>
                <div className="grid grid-cols-3 gap-2">
                  {EFFECTIVENESS.map(({ key, labelKey }) => (
                    <div key={key}>
                      <label className="text-xs text-muted-foreground mb-1 block">{t(labelKey)}</label>
                      <div className="flex items-center gap-1">
                        <Input
                          type="number" min="0" max={MAX_EFFECTIVENESS * 100} step="5" className="tabular-nums"
                          value={Math.round((form[key] ?? 1) * 100)}
                          onChange={(e) => {
                            const pct = Math.max(0, Math.min(MAX_EFFECTIVENESS * 100, Number(e.target.value) || 0));
                            setForm((f) => ({ ...f, [key]: pct / 100 }));
                          }}
                        />
                        <span className="text-xs text-muted-foreground">%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {type === 'insurance' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium mb-1.5 block">{t('treatments.retention')}</label>
                <Input
                  type="number" min="0" step="10000" className="tabular-nums"
                  value={form.retention ?? 0}
                  onChange={(e) => setForm((f) => ({ ...f, retention: Math.max(0, Number(e.target.value) || 0) }))}
                />
              </div>
              <div>
                <label className="text-sm font-medium mb-1.5 block">{t('treatments.limit')}</label>
                <Input
                  type="number" min="0" step="100000" className="tabular-nums"
                  value={form.limit ?? 0}
                  onChange={(e) => setForm((f) => ({ ...f, limit: Math.max(0, Number(e.target.value) || 0) }))}
                />
              </div>
            </div>
          )}

          {type === 'avoid' && (
            <p className="text-xs text-muted-foreground">{t('treatments.typeAvoidHelp')}</p>
          )}

          {alternatives.length > 0 && (
            <div>
              <label className="text-sm font-medium mb-1.5 block">{t('treatments.alternativeTo')}</label>
              <Select
                value={form.alternative_to || 'none'}
                onValueChange={(v) => setForm((f) => ({ ...f, alternative_to: v === 'none' ? null : v }))}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('treatments.alternativeNone')}</SelectItem>
                  {alternatives.map((x) => (
                    <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1.5">{t('treatments.alternativeHelp')}</p>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={submit} disabled={!form.name?.trim() || saving}>
            {saving ? t('common.saving') : (treatment ? t('common.save') : t('treatments.compare'))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
