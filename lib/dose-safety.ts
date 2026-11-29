/**
 * Labeled maximum daily doses and rounding onto marketed strengths.
 *
 * Strengths come from each drug's `availableDoses` list when the drug is in the
 * database. A daily dose may be a multiple of the strength increment (for example
 * quetiapine 600 mg from 300 mg tablets), and it is never above the labeled maximum.
 * When the potency-equivalent dose is above that maximum, the result is the maximum
 * and `capped` is true so the UI can flag it.
 *
 * Equivalence ratios live in clinical-logic.ts. This module only clamps and rounds.
 */

import { getDrugProfile } from './drug-db';

export type DoseCapContext = {
  /** Whole years. The citalopram 20 mg cap applies only when this is greater than 60. */
  ageYears?: number | null;
  /** Celexa labeling also caps citalopram at 20 mg/day in hepatic impairment. */
  hepaticImpairment?: boolean;
};

export type SnappedDose = {
  mg: number;
  rawMg: number;
  capped: boolean;
  maxMg: number;
  /** Shown on the card when the dose was reduced to a labeled maximum. */
  warning: string;
};

type Limit = {
  /** Usual adult labeled maximum, mg/day. */
  maxDailyMg: number;
  maxDailyMgAgeOver60?: number;
  maxDailyMgHepatic?: number;
  /**
   * Marketed strengths when the drug is not in the profile database.
   * Otherwise the profile's availableDoses are used.
   */
  strengthsMg?: number[];
  /** Extra clause appended to a cap warning. */
  capReason: string;
};

/**
 * Maxima used when a conversion would otherwise exceed the label.
 * Comments cite the source for the ceiling, not for the equivalence ratio.
 */
const LIMITS: Record<string, Limit> = {
  // Statins. Intensity anchors are the tool's existing ratios. Ceilings:
  // Livalo max 4 mg: https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/022363s022lbl.pdf
  // Zocor: 80 mg is restricted to patients already taking 80 mg chronically without muscle toxicity,
  // so a switch (a new start) is capped at 40 mg.
  // https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/019766Orig1s103lbl.pdf
  // Pravastatin max 80 mg: https://dailymed.nlm.nih.gov/dailymed/fda/fdaDrugXsl.cfm?setid=46fdf929-c961-4dd9-8865-8eb4adaa259a&type=display
  // Class ceilings also tracked in the 2018 AHA/ACC cholesterol guideline, Table 3:
  // https://www.ahajournals.org/doi/full/10.1161/CIR.0000000000000625
  pitavastatin: { maxDailyMg: 4, capReason: 'Livalo labeling maximum is 4 mg/day' },
  rosuvastatin: { maxDailyMg: 40, capReason: 'rosuvastatin labeling maximum is 40 mg/day' },
  atorvastatin: { maxDailyMg: 80, capReason: 'atorvastatin labeling maximum is 80 mg/day' },
  simvastatin: {
    maxDailyMg: 40,
    capReason: 'Zocor labeling restricts 80 mg to patients already taking 80 mg long term without muscle toxicity; a switch is capped at 40 mg/day',
  },
  pravastatin: { maxDailyMg: 80, capReason: 'pravastatin labeling maximum is 80 mg/day' },
  lovastatin: { maxDailyMg: 80, capReason: 'lovastatin labeling maximum is 80 mg/day' },
  fluvastatin: { maxDailyMg: 80, capReason: 'fluvastatin labeling maximum is 80 mg/day' },

  // SSRIs.
  // Celexa: max 40 mg/day; 20 mg/day if older than 60 years, hepatic impairment, or CYP2C19 poor metabolizer.
  // https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/020822s055lbl.pdf
  // Lexapro max 20 mg/day: https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=13bb8267-1cab-43e5-acae-55a4d957630a
  citalopram: {
    maxDailyMg: 40,
    maxDailyMgAgeOver60: 20,
    maxDailyMgHepatic: 20,
    capReason: 'Celexa labeling maximum is 40 mg/day (20 mg/day if older than 60 years or hepatic impairment)',
  },
  escitalopram: { maxDailyMg: 20, capReason: 'Lexapro labeling maximum is 20 mg/day' },
  fluoxetine: { maxDailyMg: 80, capReason: 'fluoxetine labeling maximum is 80 mg/day for major depression' },
  paroxetine: { maxDailyMg: 60, capReason: 'paroxetine labeling maximum is 60 mg/day (obsessive-compulsive disorder; 50 mg/day for depression)' },
  sertraline: { maxDailyMg: 200, capReason: 'sertraline labeling maximum is 200 mg/day' },
  fluvoxamine: { maxDailyMg: 300, capReason: 'fluvoxamine labeling maximum is 300 mg/day' },

  // SNRIs.
  // Cymbalta max 120 mg/day: https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/021427s055s057lbl.pdf
  // Fetzima max 120 mg/day: https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/204168s012lbl.pdf
  venlafaxine: { maxDailyMg: 375, capReason: 'venlafaxine immediate-release labeling maximum is 375 mg/day' },
  duloxetine: { maxDailyMg: 120, capReason: 'Cymbalta labeling maximum is 120 mg/day' },
  desvenlafaxine: { maxDailyMg: 100, capReason: 'desvenlafaxine doses above 100 mg/day are not a recommended target in this tool' },
  levomilnacipran: { maxDailyMg: 120, capReason: 'Fetzima labeling maximum is 120 mg/day' },
  milnacipran: { maxDailyMg: 200, capReason: 'milnacipran labeling maximum is 200 mg/day' },

  // Antipsychotics. Ratios are the tool's existing table. Ceilings:
  // Seroquel schizophrenia max 800 mg/day. Geodon 80 mg twice daily (160 mg/day) and doses above that were not studied.
  // Latuda max 160 mg/day. Zyprexa max 20 mg/day.
  quetiapine: { maxDailyMg: 800, capReason: 'Seroquel labeling maximum is 800 mg/day' },
  olanzapine: { maxDailyMg: 20, capReason: 'olanzapine labeling maximum is 20 mg/day' },
  risperidone: { maxDailyMg: 16, capReason: 'risperidone labeling maximum studied for schizophrenia is 16 mg/day' },
  aripiprazole: { maxDailyMg: 30, capReason: 'aripiprazole labeling maximum is 30 mg/day' },
  ziprasidone: { maxDailyMg: 160, capReason: 'Geodon labeling maximum is 160 mg/day (80 mg twice daily); higher doses were not studied' },
  lurasidone: { maxDailyMg: 160, capReason: 'Latuda labeling maximum is 160 mg/day' },
  paliperidone: { maxDailyMg: 12, capReason: 'paliperidone extended-release labeling maximum is 12 mg/day' },
  haloperidol: { maxDailyMg: 100, capReason: 'haloperidol oral labeling: doses above 100 mg/day are not recommended' },

  // Pregabalin is not in the drug database (the conversion is not offered in the UI dropdown).
  // Lyrica capsule strengths 25, 50, 75, 100, 150, 200, 225, and 300 mg.
  // The highest labeled daily maximum across indications is 600 mg/day; some indications are lower (300 or 450).
  pregabalin: {
    maxDailyMg: 600,
    strengthsMg: [25, 50, 75, 100, 150, 200, 225, 300],
    capReason: 'Lyrica labeling maximum is 600 mg/day (some indications are lower: 300 or 450 mg/day)',
  },
};

function milli(n: number): number {
  return Math.round(n * 1000);
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function roundMg(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function formatMg(n: number): string {
  const rounded = roundMg(n);
  if (Number.isInteger(rounded)) return String(rounded);
  return String(rounded);
}

function strengthsFor(drugKey: string, limit: Limit | undefined): number[] {
  if (limit?.strengthsMg && limit.strengthsMg.length > 0) return limit.strengthsMg;
  const profile = getDrugProfile(drugKey);
  return profile?.availableDoses?.filter(d => d > 0) ?? [];
}

function applicableMax(limit: Limit, ctx: DoseCapContext | undefined): { maxMg: number; reason: string } {
  let maxMg = limit.maxDailyMg;
  let reason = limit.capReason;
  const age = ctx?.ageYears;
  if (limit.maxDailyMgAgeOver60 != null && age != null && age > 60) {
    if (limit.maxDailyMgAgeOver60 < maxMg) {
      maxMg = limit.maxDailyMgAgeOver60;
      reason = 'Celexa labeling maximum is 20 mg/day for patients older than 60 years';
    }
  }
  if (limit.maxDailyMgHepatic != null && ctx?.hepaticImpairment) {
    if (limit.maxDailyMgHepatic < maxMg) {
      maxMg = limit.maxDailyMgHepatic;
      reason = 'Celexa labeling maximum is 20 mg/day in hepatic impairment';
    } else if (limit.maxDailyMgHepatic === maxMg && age != null && age > 60) {
      reason = 'Celexa labeling maximum is 20 mg/day for age greater than 60 or hepatic impairment';
    }
  }
  return { maxMg, reason };
}

/**
 * Round `rawMg` onto a dose that can be made from marketed strengths and does not exceed the labeled maximum.
 * Returns null when this drug has no strength or maximum data (the caller must not invent a number).
 */
export function snapConvertedDose(drugKey: string, rawMg: number, ctx?: DoseCapContext): SnappedDose | null {
  if (!Number.isFinite(rawMg) || rawMg <= 0) return null;
  const limit = Object.hasOwn(LIMITS, drugKey) ? LIMITS[drugKey] : undefined;
  const strengths = strengthsFor(drugKey, limit);
  if (!limit && strengths.length === 0) return null;

  const maxMg = limit ? applicableMax(limit, ctx).maxMg : Math.max(...strengths);
  const reason = limit ? applicableMax(limit, ctx).reason : 'capped at the highest listed strength';
  const capped = rawMg > maxMg + 1e-6;
  const target = Math.min(rawMg, maxMg);
  const usable = strengths.filter(s => s <= maxMg + 1e-9);
  if (usable.length === 0) {
    const mg = roundMg(maxMg);
    return {
      mg,
      rawMg,
      capped: true,
      maxMg,
      warning: `Dose capped at ${formatMg(mg)} mg/day (${reason}). The potency-equivalent dose was ${formatMg(rawMg)} mg.`,
    };
  }

  const incrementMilli = usable
    .map(milli)
    .reduce((g, s) => gcdInt(g, s));
  const increment = incrementMilli / 1000;
  const min = Math.min(...usable);
  let snapped = Math.round(target / increment) * increment;
  if (snapped < min - 1e-9) snapped = min;
  const maxSnap = Math.floor((maxMg + 1e-9) / increment) * increment;
  if (snapped > maxSnap + 1e-9) snapped = maxSnap;
  const mg = roundMg(snapped);
  return {
    mg,
    rawMg,
    capped,
    maxMg,
    warning: capped
      ? `Dose capped at ${formatMg(mg)} mg/day (${reason}). The potency-equivalent dose was ${formatMg(rawMg)} mg.`
      : '',
  };
}
