// Validation for the QCR domain objects. Estimates and treatments are plain
// objects (they live encrypted in IndexedDB); these validators are the port of
// v0's dataclass __post_init__ checks and throw with user-facing messages.

export const FAIR_FACTORS = [
  'threat_event_frequency',
  'vulnerability',
  'primary_loss',
  'secondary_loss',
  'secondary_loss_probability',
];

// Factors that are probabilities and therefore bounded above by 1. The
// simulation clamps them to [0, 1], so letting a larger value through here
// would make the deterministic ALE disagree with the simulated one.
export const PROBABILITY_FACTORS = ['vulnerability', 'secondary_loss_probability'];

// 0 <= minimum <= most_likely <= maximum, all finite numbers.
export function validateEstimate(estimate, label = 'estimate') {
  const { minimum, most_likely, maximum } = estimate || {};
  for (const [name, value] of [['minimum', minimum], ['most likely', most_likely], ['maximum', maximum]]) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`${label}: ${name} must be a number`);
    }
  }
  if (minimum < 0) throw new Error(`${label}: minimum must be at least 0`);
  if (minimum > most_likely || most_likely > maximum) {
    throw new Error(`${label}: values must satisfy minimum ≤ most likely ≤ maximum`);
  }
  return estimate;
}

export function validateFairModel(fair) {
  for (const factor of FAIR_FACTORS) {
    if (!fair?.[factor]) throw new Error(`FAIR model is missing ${factor}`);
    const label = factor.replaceAll('_', ' ');
    validateEstimate(fair[factor], label);
    if (PROBABILITY_FACTORS.includes(factor) && fair[factor].maximum > 1) {
      throw new Error(`${label}: a probability cannot be greater than 1`);
    }
  }
  return fair;
}

export const REDUCTION_FIELDS = [
  'frequency_reduction',
  'vulnerability_reduction',
  'primary_loss_reduction',
  'secondary_loss_reduction',
  'secondary_loss_probability_reduction',
];

export const TREATMENT_TYPES = ['control', 'insurance', 'avoid'];
export const EFFECTIVENESS_FIELDS = ['effectiveness_low', 'effectiveness_most_likely', 'effectiveness_high'];
export const MAX_EFFECTIVENESS = 1.5;

export function validateTreatment(treatment) {
  const cost = treatment?.annual_cost;
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) {
    throw new Error('annual cost must be a non-negative number');
  }
  const type = treatment?.type ?? 'control';
  if (!TREATMENT_TYPES.includes(type)) {
    throw new Error(`treatment type must be one of: ${TREATMENT_TYPES.join(', ')}`);
  }
  for (const field of REDUCTION_FIELDS) {
    const value = treatment[field] ?? 0;
    if (typeof value !== 'number' || value < 0 || value > 1) {
      throw new Error(`${field.replaceAll('_', ' ')} must be between 0 and 1`);
    }
  }
  for (const field of EFFECTIVENESS_FIELDS) {
    const value = treatment[field] ?? 1;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_EFFECTIVENESS) {
      throw new Error(`${field.replaceAll('_', ' ')} must be between 0 and ${MAX_EFFECTIVENESS}`);
    }
  }
  if (type === 'insurance') {
    for (const field of ['retention', 'limit']) {
      const value = treatment[field] ?? 0;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new Error(`insurance ${field} must be a non-negative number`);
      }
    }
  }
  if (treatment?.alternative_to !== undefined && treatment.alternative_to !== null && typeof treatment.alternative_to !== 'string') {
    throw new Error('alternative_to must be a treatment id or null');
  }
  return treatment;
}
