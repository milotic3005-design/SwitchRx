import { getDrugProfile, drugClasses, biologicIndications, resolveDrugKey, getDrugClass } from './drug-db';
import { monographs } from './drug-monographs';
import { parseAgeYears, readDoseField, validateAge } from './clinical-input';
import { formatMg, snapConvertedDose, type DoseCapContext } from './dose-safety';

export type SwitchPatient = {
  /** Whole years. Used for the citalopram cap when greater than 60. Invalid ages are ignored. */
  ageYears?: number | null;
  /** Celexa labeling also caps citalopram at 20 mg/day in hepatic impairment. */
  hepaticImpairment?: boolean;
  /** Celexa labeling: 20 mg/day for a CYP2C19 poor metabolizer or a CYP2C19 inhibitor such as cimetidine. */
  cyp2c19Cap?: boolean;
  /** Used when the target is venlafaxine. Defaults to extended release (225 mg/day). */
  venlafaxineFormulation?: 'ir' | 'er';
  /** Used when the target is pregabalin. Defaults to the 600 mg/day ceiling. */
  pregabalinIndication?: 'diabetic-neuropathy' | 'fibromyalgia' | 'other' | 'unspecified';
};

// Cache for precompiled contraindication regular expressions
const contraindicationRegexCache = new Map<string, { contra: string; pattern: RegExp }[]>();

export type SwitchRequest = {
  fromDrug: string;
  currentDose: string;
  duration: string;
  toDrug: string;
  reason: string;
  patient?: SwitchPatient;
};

export type SwitchResponse = {
  fromDrug: string;
  toDrug: string;
  rationale: string;
  protocol: string;
  monitoring: string[];
  references: string[];
  /** Contraindication matches and labeled-maximum caps. The switching card renders these as an alert. */
  warnings?: string[];
};

/** Returned for pairs that do not have a dedicated, sourced rule. Not a dosing template. */
export const NO_VALIDATED_PROTOCOL = 'No validated switching protocol, consult references.';

// --- DRUG CLASS EQUIVALENCY DICTIONARIES ---

// Statin equivalent doses (relative to Atorvastatin 10mg)
const statinEquivalents: Record<string, number> = {
  'pitavastatin': 2,
  'rosuvastatin': 5,
  'atorvastatin': 10,
  'simvastatin': 20,
  'lovastatin': 40,
  'pravastatin': 40,
  'fluvastatin': 80
};

// SSRI equivalent doses (relative to Fluoxetine 20mg)
const ssriEquivalents: Record<string, number> = {
  'escitalopram': 10,
  'citalopram': 20,
  'fluoxetine': 20,
  'paroxetine': 20,
  'sertraline': 50
};

// SNRI equivalent doses (relative to Venlafaxine 75mg)
const snriEquivalents: Record<string, number> = {
  'venlafaxine': 75,
  'duloxetine': 30,
  'desvenlafaxine': 50,
  'levomilnacipran': 40
};

// MAOIs, taken from the drug class table so fluvoxamine-style gaps cannot come from a second hand list.
const maoiKeys = new Set<string>(drugClasses.MAOIs);

// TCAs
const tcas = ['amitriptyline', 'nortriptyline', 'imipramine', 'desipramine', 'clomipramine', 'doxepin', 'protriptyline', 'trimipramine', 'amoxapine', 'maprotiline'];

function hasEq(table: Record<string, number>, key: string): boolean {
  return Object.hasOwn(table, key);
}

/**
 * Celexa dosage section names cimetidine and "another CYP2C19 inhibitor" without a closed list.
 * The extra names are common CYP2C19 inhibitors so a free-text medication list can trip the 20 mg cap.
 * https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/020822s055lbl.pdf
 */
const CYP2C19_INHIBITOR_NAMES = ['cimetidine', 'omeprazole', 'esomeprazole', 'fluconazole', 'fluvoxamine'];

export function mentionsCyp2c19Inhibitor(text: string): string | null {
  const lower = text.toLowerCase();
  for (const name of CYP2C19_INHIBITOR_NAMES) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(lower)) return name;
  }
  return null;
}

/**
 * Gabapentin and pregabalin have a conversion rule but are not in the drug database,
 * so they are not offered in the UI. Accept those two names exactly, and nothing else
 * that failed database resolution. Opioid names are intentionally absent.
 */
const CONVERSION_ONLY_KEYS = new Set(['gabapentin', 'pregabalin']);
const TRAILING_DOSE = /\s+\d+(?:\.\d+)?(?:\s*(?:mg|mcg|µg|ug|g))?\s*$/i;

function canonicalDrug(name: unknown): string | null {
  const resolved = resolveDrugKey(name);
  if (resolved) return resolved;
  if (typeof name !== 'string') return null;
  const normalized = name.toLowerCase().trim().replace(/\s+/g, ' ');
  if (!normalized) return null;
  if (CONVERSION_ONLY_KEYS.has(normalized)) return normalized;
  const stripped = normalized.replace(TRAILING_DOSE, '').trim();
  if (stripped && CONVERSION_ONLY_KEYS.has(stripped)) return stripped;
  return null;
}

function withWarnings(response: SwitchResponse, warnings: string[]): SwitchResponse {
  return warnings.length > 0 ? { ...response, warnings } : response;
}

/** Ratios with no cited source. The card says so instead of presenting them as established. */
const UNVERIFIED_RATIO = new Set(['citalopram', 'duloxetine', 'desvenlafaxine', 'levomilnacipran']);

/**
 * Words placed after "Start … at". Uses "equivalent dose" only when the shown number
 * was not raised to a higher strength and is not missing.
 */
function describeTargetDose(
  toKey: string,
  rawMg: number | null,
  patient: SwitchPatient | undefined,
  unverifiedKeys: string[] = [],
): { clause: string; warnings: string[] } {
  const unverified = unverifiedKeys.filter(key => UNVERIFIED_RATIO.has(key));
  const unverifiedWarning = unverified.length
    ? [`Unverified dose ratio for ${unverified.join(' and ')}. This tool does not cite a published equivalence for that drug. Confirm the dose before clinical use.`]
    : [];
  if (rawMg == null) {
    return { clause: 'a target once a current total daily dose is entered', warnings: unverifiedWarning };
  }
  const ctx: DoseCapContext = {
    ageYears: patient?.ageYears ?? null,
    hepaticImpairment: patient?.hepaticImpairment === true,
    cyp2c19Cap: patient?.cyp2c19Cap === true,
    venlafaxineFormulation: patient?.venlafaxineFormulation,
    pregabalinIndication: patient?.pregabalinIndication,
  };
  const snapped = snapConvertedDose(toKey, rawMg, ctx);
  if (!snapped || snapped.mg == null) {
    const warning = snapped?.warning
      ?? `Calculated dose ${formatMg(rawMg)} mg/day could not be matched to a marketed strength. No dose was suggested.`;
    return {
      clause: snapped?.belowMinimum
        ? `no suggested dose (calculated ${formatMg(rawMg)} mg/day is below the smallest marketed strength of ${formatMg(snapped.minMg)} mg)`
        : `no suggested dose (calculated ${formatMg(rawMg)} mg/day)`,
      warnings: [warning, ...unverifiedWarning],
    };
  }
  const warnings = [...unverifiedWarning];
  if (snapped.warning) warnings.unshift(snapped.warning);
  if (snapped.belowMinimum) {
    return {
      clause: `no suggested dose (calculated ${formatMg(rawMg)} mg/day is below the smallest marketed strength of ${formatMg(snapped.minMg)} mg)`,
      warnings,
    };
  }
  if (snapped.roundedUp) {
    return {
      clause: `adjusted up to nearest strength (${formatMg(snapped.mg)} mg; calculated ${formatMg(snapped.rawMg)} mg)`,
      warnings,
    };
  }
  if (snapped.capped) {
    const how = snapped.guidanceCap ? 'by clinical guidance in this tool, not a quoted label maximum' : 'at the labeled maximum';
    return {
      clause: `the equivalent dose (${formatMg(snapped.mg)} mg, DOSE CAPPED ${how}; calculated dose was ${formatMg(snapped.rawMg)} mg)`,
      warnings,
    };
  }
  return { clause: `the equivalent dose (${formatMg(snapped.mg)} mg)`, warnings };
}

function doseRejected(fromDrug: string, toDrug: string, error: string): SwitchResponse {
  return {
    fromDrug,
    toDrug,
    rationale: 'The current dose could not be used, so no converted dose was calculated.',
    protocol: `Dose rejected: ${error} No converted dose was calculated.`,
    monitoring: ['Enter a finite dose greater than 0 before using a numeric conversion.'],
    references: [],
    warnings: [`Dose rejected: ${error}`],
  };
}

/**
 * Any switch that starts or stops an MAOI. Washout only: never a cross-taper, for every reason.
 * Fluoxetine stopped before an MAOI is at least 5 weeks (Prozac labeling). Every other direction is at least 14 days.
 */
function maoiWashout(fromKey: string, toKey: string, fromDrug: string, toDrug: string): SwitchResponse {
  const fromName = getDrugProfile(fromKey)?.name ?? fromDrug;
  const toName = getDrugProfile(toKey)?.name ?? toDrug;
  const stoppingFluoxetine = fromKey === 'fluoxetine';
  const wait = stoppingFluoxetine ? 'at least 5 weeks (35 days)' : 'at least 14 days';
  const why = stoppingFluoxetine
    ? 'Prozac labeling requires at least 5 weeks after the last fluoxetine dose before an MAOI is started, because of fluoxetine’s long half-life.'
    : 'MAOI labeling, including Nardil (phenelzine), requires at least 14 days after stopping one medicine before starting the other. Prozac labeling likewise requires at least 14 days after stopping an MAOI before fluoxetine.';
  return {
    fromDrug,
    toDrug,
    rationale: `Switching to or from an MAOI (${fromName} to ${toName}) can cause serotonin toxicity or a hypertensive crisis. The medicines must not be overlapped, whatever the reason for the switch.`,
    protocol: `1. Stop ${fromName}. Do not overlap the two medicines.\n2. MANDATORY WASHOUT: Wait ${wait} before starting ${toName}.\n3. Then start ${toName} at its usual starting dose.\n\n${why}`,
    monitoring: [
      'Serotonin syndrome (hyperreflexia, clonus, autonomic instability, altered mental status)',
      'Hypertensive crisis if an irreversible MAOI is involved (dietary tyramine restrictions)',
      'Worsening depression or suicidality during the washout',
    ],
    references: [
      'Prozac (fluoxetine) prescribing information: at least 5 weeks after stopping fluoxetine before an MAOI; at least 14 days after stopping an MAOI before fluoxetine.',
      'Nardil (phenelzine) prescribing information: at least 14 days between stopping the MAOI and starting a serotonergic agent. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=513a41d0-37d4-4355-8a6d-a2c643bce6fa',
      'Fluvoxamine prescribing information: do not use with an MAOI or within 14 days of stopping one. https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/021519s026lbl.pdf',
    ],
  };
}

/**
 * Warfarin to a DOAC, using each product’s FDA labeling. The warfarin milligram dose is not converted.
 * DOAC-to-warfarin text is in doacToWarfarin. DOAC-to-DOAC still has no rule.
 */
function warfarinToDoac(toKey: string, fromDrug: string, toDrug: string): SwitchResponse | null {
  const toName = getDrugProfile(toKey)?.name ?? toDrug;
  if (toKey === 'apixaban') {
    return {
      fromDrug,
      toDrug,
      rationale: `Switching from warfarin to ${toName} follows the Eliquis conversion section. Warfarin is stopped and apixaban is started when the INR is below 2.0. The warfarin milligram dose is not an apixaban dose.`,
      protocol: `Switching from warfarin to apixaban (ELIQUIS prescribing information, Converting from or to ELIQUIS):\n\n1. Discontinue warfarin.\n2. Start apixaban when the INR is below 2.0.\n3. Use the apixaban dose labeled for the patient’s indication. Do not convert the warfarin milligram dose.\n4. Stopping anticoagulation early raises the risk of thrombosis. If apixaban is later stopped for a reason other than bleeding or completion of therapy, consider coverage with another anticoagulant.\n5. Clinical guidance, not label text: do not step warfarin down while titrating apixaban up.\n\nThis is the adult label instruction. It does not choose the indication-specific apixaban dose.`,
      monitoring: [
        'INR until it is below 2.0, then stop using INR to adjust apixaban',
        'Signs of bleeding and of thrombosis during the transition',
        'Renal and hepatic function and interacting drugs before choosing the labeled apixaban dose',
      ],
      references: [
        'ELIQUIS (apixaban) prescribing information, Converting from or to ELIQUIS: discontinue warfarin and start ELIQUIS when the INR is below 2.0. DailyMed, updated September 24, 2026. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=41a133ef-e461-48ad-8221-b735bdd0ec25',
      ],
    };
  }
  if (toKey === 'rivaroxaban') {
    return {
      fromDrug,
      toDrug,
      rationale: `Switching from warfarin to ${toName} follows the Xarelto conversion section for adults: stop warfarin and start rivaroxaban when the INR is below 3.0. The warfarin milligram dose is not converted.`,
      protocol: `Switching from warfarin to rivaroxaban (XARELTO prescribing information, section 2.3), adults:\n\n1. Discontinue warfarin.\n2. Start rivaroxaban as soon as the INR is below 3.0, to avoid a period of inadequate anticoagulation.\n3. Use the rivaroxaban dose labeled for the patient’s indication. Do not convert the warfarin milligram dose.\n4. The pediatric INR threshold on the same label is below 2.5. This tool does not apply a pediatric protocol.\n5. Stopping anticoagulation early raises the risk of thrombosis.\n6. Clinical guidance, not label text: do not step warfarin down while titrating rivaroxaban up.`,
      monitoring: [
        'INR until it is below 3.0 in adults',
        'Signs of bleeding and of thrombosis during the transition',
        'Renal function before choosing the labeled rivaroxaban dose',
      ],
      references: [
        'XARELTO (rivaroxaban) prescribing information, section 2.3: for adults, discontinue warfarin and start XARELTO when the INR is below 3.0 (below 2.5 in pediatric patients). https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=10db92f9-2300-4a80-836b-673e1ae91610',
      ],
    };
  }
  if (toKey === 'dabigatran') {
    return {
      fromDrug,
      toDrug,
      rationale: `Switching from warfarin to ${toName} follows the Pradaxa conversion section: stop warfarin and start dabigatran when the INR is below 2.0. The warfarin milligram dose is not converted.`,
      protocol: `Switching from warfarin to dabigatran (PRADAXA prescribing information, section 2.6):\n\n1. Discontinue warfarin.\n2. Start dabigatran when the INR is below 2.0.\n3. Use the dabigatran dose labeled for the patient’s indication and renal function. Do not convert the warfarin milligram dose.\n4. Stopping anticoagulation early raises the risk of thrombosis.\n5. Clinical guidance, not label text: do not step warfarin down while titrating dabigatran up.`,
      monitoring: [
        'INR until it is below 2.0',
        'Creatinine clearance before choosing the labeled dabigatran dose',
        'Signs of bleeding and of thrombosis during the transition',
      ],
      references: [
        'PRADAXA (dabigatran) prescribing information, section 2.6: discontinue warfarin and start PRADAXA when the INR is below 2.0. https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/022512s049lbl.pdf',
      ],
    };
  }
  return null;
}

/**
 * DOAC to warfarin, quoting each label's switching-to-warfarin section.
 * Warfarin milligrams are not calculated from the DOAC dose.
 */
function doacToWarfarin(fromKey: string, fromDrug: string, toDrug: string): SwitchResponse | null {
  if (fromKey === 'apixaban') {
    return {
      fromDrug,
      toDrug,
      rationale: 'Switching from apixaban to warfarin follows the Eliquis conversion section. Apixaban affects the INR, so early INR values may not show the warfarin effect. The label describes one approach, not a calculated warfarin dose.',
      protocol: `Switching from apixaban to warfarin (ELIQUIS prescribing information, Converting from or to ELIQUIS):\n\nLabel: ELIQUIS affects INR, so that initial INR measurements during the transition to warfarin may not be useful for determining the appropriate dose of warfarin. One approach is to discontinue ELIQUIS and begin both a parenteral anticoagulant and warfarin at the time the next dose of ELIQUIS would have been taken, discontinuing the parenteral anticoagulant when INR reaches an acceptable range.\n\nThe same labeling notes a higher stroke rate during the transition from ELIQUIS to warfarin in atrial fibrillation trials. If apixaban is stopped for a reason other than bleeding or completion of therapy, consider coverage with another anticoagulant.\n\nClinical guidance, not label text: this tool does not calculate a warfarin milligram dose from the apixaban dose.`,
      monitoring: [
        'INR, knowing early values during the transition may not reflect the warfarin dose',
        'Bleeding and thrombosis, including stroke risk during the transition',
        'When the parenteral anticoagulant is stopped, once the INR is in the accepted range',
      ],
      references: [
        'ELIQUIS (apixaban) prescribing information, Converting from or to ELIQUIS, switching from ELIQUIS to warfarin. DailyMed. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=41a133ef-e461-48ad-8221-b735bdd0ec25',
      ],
    };
  }
  if (fromKey === 'rivaroxaban') {
    return {
      fromDrug,
      toDrug,
      rationale: 'Switching from rivaroxaban to warfarin follows the adult Xarelto section. The label says trial data do not guide the conversion and describes one approach. This tool does not calculate a warfarin dose.',
      protocol: `Switching from rivaroxaban to warfarin (XARELTO prescribing information, section 2.3), adults:\n\nLabel: No clinical trial data are available to guide converting patients from XARELTO to warfarin. XARELTO affects INR, so INR measurements made during coadministration with warfarin may not be useful for determining the appropriate dose of warfarin. One approach is to discontinue XARELTO and begin both a parenteral anticoagulant and warfarin at the time the next dose of XARELTO would have been taken.\n\nClinical guidance, not label text: the pediatric coadministration schedule on the same label is not applied here, and this tool does not calculate a warfarin milligram dose from the rivaroxaban dose.`,
      monitoring: [
        'INR after rivaroxaban has been stopped, because values during coadministration may not reflect warfarin',
        'Bleeding and thrombosis during the parenteral overlap',
      ],
      references: [
        'XARELTO (rivaroxaban) prescribing information, section 2.3, Switching from XARELTO to Warfarin (adults). https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=10db92f9-2300-4a80-836b-673e1ae91610',
      ],
    };
  }
  if (fromKey === 'dabigatran') {
    return {
      fromDrug,
      toDrug,
      rationale: 'Switching from dabigatran to warfarin follows the Pradaxa section that times the warfarin start from creatinine clearance. This tool quotes every row and does not choose one.',
      protocol: `Switching from dabigatran to warfarin (PRADAXA prescribing information, section 2.6), adults:\n\nLabel: When converting from PRADAXA to warfarin, adjust the starting time of warfarin as follows:\n- Creatinine clearance at least 50 mL/min: start warfarin 3 days before discontinuing PRADAXA.\n- Creatinine clearance 30 to 50 mL/min: start warfarin 2 days before discontinuing PRADAXA.\n- Creatinine clearance 15 to 30 mL/min: start warfarin 1 day before discontinuing PRADAXA.\n- Creatinine clearance below 15 mL/min: no recommendation can be made.\nBecause PRADAXA can increase INR, the INR better reflects warfarin's effect only after PRADAXA has been stopped for at least 2 days.\n\nClinical guidance, not label text: this tool does not estimate creatinine clearance and does not pick one of those rows.`,
      monitoring: [
        'Creatinine clearance before choosing which labeled row applies',
        'INR only after dabigatran has been stopped for at least 2 days',
        'Bleeding and thrombosis during the overlap',
      ],
      references: [
        'PRADAXA (dabigatran) prescribing information, section 2.6, Converting from or to Warfarin. https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/022512s049lbl.pdf',
      ],
    };
  }
  return null;
}

// Antipsychotic equivalent doses (relative to Risperidone 1mg).
// ziprasidone 30 and paliperidone 2.1 follow Leucht 2020 (per 1 mg risperidone).
// https://psychiatryonline.org/doi/full/10.1176/appi.ajp.2019.19010034
// The other factors in this table are the tool's existing anchors and are not re-cited here.
const antipsychoticEquivalents: Record<string, number> = {
  'risperidone': 1,
  'olanzapine': 2.5,
  'quetiapine': 75,
  'aripiprazole': 2,
  // Leucht 2020 dose-response meta-analysis, about 30 mg ziprasidone and 2.1 mg paliperidone per 1 mg risperidone.
  // https://psychiatryonline.org/doi/full/10.1176/appi.ajp.2019.19010034
  'ziprasidone': 30,
  'lurasidone': 20,
  'paliperidone': 2.1,
  'haloperidol': 1
};

export function getSwitchingProtocol(req: SwitchRequest | null | undefined): SwitchResponse | null {
  if (!req || typeof req.fromDrug !== 'string' || typeof req.toDrug !== 'string') return null;
  const from = canonicalDrug(req.fromDrug);
  const to = canonicalDrug(req.toDrug);
  if (!from || !to) return null;
  const reason = typeof req.reason === 'string' ? req.reason : '';
  const doseField = readDoseField(req.currentDose);
  const dose = doseField.status === 'ok' ? doseField.mg : Number.NaN;
  const patient = req.patient;

  if (from === to) {
    const name = getDrugProfile(from)?.name ?? req.fromDrug;
    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `${name} to ${name} is the same medication, so there is nothing to convert.`,
      protocol: `Same medication: ${name} to ${name} is not a switch. No conversion is applied.`,
      monitoring: [],
      references: [],
    };
  }

  // MAOI washout outranks every other reason, including anticholinergic burden. Never overlap.
  if (maoiKeys.has(from) || maoiKeys.has(to)) {
    return maoiWashout(from, to, req.fromDrug, req.toDrug);
  }

  const doac = warfarinToDoac(to, req.fromDrug, req.toDrug);
  if (from === 'warfarin' && doac) return doac;
  if (to === 'warfarin') {
    const reverse = doacToWarfarin(from, req.fromDrug, req.toDrug);
    if (reverse) return reverse;
  }

  if (doseField.status === 'invalid') {
    return doseRejected(req.fromDrug, req.toDrug, doseField.error);
  }

  // --- ANTICHOLINERGIC BURDEN SWITCHES ---
  const fromProfile = getDrugProfile(from);
  const toProfile = getDrugProfile(to);

  if (fromProfile && toProfile && reason.toLowerCase().includes('anticholinergic')) {
    const fromHighAntiChol = fromProfile.anticholinergic === 'High' || fromProfile.anticholinergic === 'Moderate';
    const toHighAntiChol = toProfile.anticholinergic === 'High' || toProfile.anticholinergic === 'Moderate';

    if (fromHighAntiChol && !toHighAntiChol) {
       return {
          fromDrug: req.fromDrug,
          toDrug: req.toDrug,
          rationale: `Switching from ${req.fromDrug} (which has a ${fromProfile.anticholinergic.toLowerCase()} anticholinergic burden) to ${req.toDrug} (which has a ${toProfile.anticholinergic.toLowerCase()} burden) is appropriate to alleviate anticholinergic side effects like dry mouth, constipation, or cognitive impairment.`,
          protocol: `Cross-taper recommended to avoid cholinergic rebound. \n\n1. Gradually reduce ${req.fromDrug} over 2-4 weeks (slower if the patient has been on it long-term).\n2. Initiate ${req.toDrug} at a low starting dose and titrate up as ${req.fromDrug} is tapered.`,
          monitoring: [
            "Cholinergic rebound (nausea, vomiting, sweating, diarrhea) if tapered too quickly",
            "Resolution of anticholinergic side effects",
            "Emergence of new side effects from the new agent"
          ],
          references: [
            "Maudsley Prescribing Guidelines in Psychiatry",
            "Clinical Pharmacokinetics of Antidepressants"
          ]
       };
    } else if (!fromHighAntiChol && toHighAntiChol) {
       return {
          fromDrug: req.fromDrug,
          toDrug: req.toDrug,
          rationale: `Switching to ${req.toDrug} introduces a ${toProfile.anticholinergic.toLowerCase()} anticholinergic burden. Caution is advised, especially in elderly patients or those with pre-existing cognitive impairment, BPH, or narrow-angle glaucoma.`,
          protocol: `1. Taper ${req.fromDrug} as clinically appropriate.\n2. Initiate ${req.toDrug} at the lowest possible dose.\n3. Titrate slowly, monitoring closely for anticholinergic adverse effects.`,
          monitoring: [
            "Anticholinergic side effects (dry mouth, constipation, urinary retention, blurred vision, tachycardia)",
            "Cognitive changes or delirium (especially in older adults)",
            "Worsening of underlying conditions (e.g., BPH, glaucoma)"
          ],
          references: [
            "Maudsley Prescribing Guidelines in Psychiatry",
            "American Geriatrics Society Beers Criteria"
          ]
       };
    } else if (fromHighAntiChol && toHighAntiChol) {
       return {
          fromDrug: req.fromDrug,
          toDrug: req.toDrug,
          rationale: `Switching between two medications with significant anticholinergic burden (${req.fromDrug} and ${req.toDrug}). Concurrent use during a cross-taper increases the risk of severe anticholinergic toxicity.`,
          protocol: `Conservative cross-taper or washout recommended. \n\n1. Taper ${req.fromDrug} to a low dose before initiating ${req.toDrug}.\n2. Avoid overlapping high doses of both agents.\n3. Consider a brief washout if clinically feasible to minimize cumulative anticholinergic load.`,
          monitoring: [
            "Anticholinergic toxicity (delirium, hyperthermia, paralytic ileus, urinary retention)",
            "Cholinergic rebound from tapering the first agent"
          ],
          references: [
            "Maudsley Prescribing Guidelines in Psychiatry"
          ]
       };
    }
  }

  // --- CROSS-CLASS SWITCHES ---

  // 0c. SSRI/SNRI to Vortioxetine
  if ((hasEq(ssriEquivalents, from) || hasEq(snriEquivalents, from)) && to === 'vortioxetine') {
    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Vortioxetine is a multimodal serotonergic agent. Clinical guidelines recommend a direct switch or a brief cross-taper depending on the current dose of the SSRI/SNRI.`,
      protocol: `Direct Switch (Preferred for low/moderate doses): Stop ${req.fromDrug} and start Vortioxetine 10mg the next day.\n\nCross-Taper (For high doses): Reduce ${req.fromDrug} by 50% for 1 week while starting Vortioxetine 10mg, then stop ${req.fromDrug}.`,
      monitoring: [
        "Nausea (very common with Vortioxetine initiation)",
        "Serotonin syndrome",
        "Discontinuation symptoms from the previous agent"
      ],
      references: [
        "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults"
      ]
    };
  }

  // 1. SSRI to Bupropion
  if (hasEq(ssriEquivalents, from) && to === 'bupropion') {
    let protocol = "Cross-taper recommended. Halve the dose of the current SSRI and initiate Bupropion at 150mg XL daily. After 1-2 weeks, discontinue the SSRI and titrate Bupropion as clinically indicated.";
    
    if (req.duration === '> 8 weeks' && dose > ssriEquivalents[from]) {
       protocol = "Prolonged cross-taper recommended due to extended duration of therapy and higher dose. Reduce SSRI dose by 25-50% every 1-2 weeks while initiating Bupropion 150mg XL to minimize SSRI withdrawal syndrome.";
    }
    
    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Bupropion is a Norepinephrine-Dopamine Reuptake Inhibitor (NDRI). It lacks serotonergic activity, making it an evidence-based switch for patients experiencing SSRI-induced ${reason.toLowerCase() || 'adverse effects'}.`,
      protocol: protocol,
      monitoring: [
        "SSRI withdrawal symptoms (FINISH syndrome)", 
        "Blood pressure (Bupropion can cause dose-related hypertension)", 
        "Seizure risk (avoid if history of seizures or eating disorders)"
      ],
      references: [
        "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults", 
        "Practice Guideline for the Treatment of Patients With Major Depressive Disorder, 3rd (2010) - American Psychiatric Association"
      ]
    };
  }

  // 1b. SSRI/SNRI to Mirtazapine
  if ((hasEq(ssriEquivalents, from) || hasEq(snriEquivalents, from)) && to === 'mirtazapine') {
    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Mirtazapine is an alpha-2 antagonist that enhances noradrenergic and serotonergic release. It is often chosen for its sleep-promoting and appetite-stimulating properties.`,
      protocol: `Cross-taper recommended to minimize withdrawal from the ${req.fromDrug}. \n\n1. Reduce ${req.fromDrug} by 50%.\n2. Initiate Mirtazapine at 15mg at bedtime.\n3. After 1-2 weeks, discontinue ${req.fromDrug} and titrate Mirtazapine to 30mg at bedtime if needed.`,
      monitoring: [
        "Sedation (usually transient, often worse at lower 15mg dose than 30mg)",
        "Weight gain and metabolic changes",
        "Discontinuation symptoms from the previous agent"
      ],
      references: [
        "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults"
      ]
    };
  }

  // 1c. SSRI/SNRI to TCA
  if ((hasEq(ssriEquivalents, from) || hasEq(snriEquivalents, from)) && tcas.includes(to)) {
    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `TCAs are potent but have significant anticholinergic and cardiovascular side effects. Caution is required when switching from SSRIs (especially fluoxetine/paroxetine) due to CYP2D6 inhibition, which can dangerously increase TCA levels.`,
      protocol: `Cross-taper with extreme caution. \n\n1. Reduce ${req.fromDrug} by 50%.\n2. Initiate ${req.toDrug} at a very low dose (e.g., 10-25mg at bedtime).\n3. Gradually taper off ${req.fromDrug} over 1-2 weeks.\n4. Slowly titrate ${req.toDrug} based on tolerability and efficacy.\n\n*Note: If switching from Fluoxetine or Paroxetine, consider a washout or use much lower TCA doses due to prolonged CYP2D6 inhibition.*`,
      monitoring: [
        "Anticholinergic effects (dry mouth, constipation, urinary retention)",
        "Orthostatic hypotension and QTc prolongation (baseline ECG recommended)",
        "TCA toxicity (due to CYP450 interactions)"
      ],
      references: [
        "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults"
      ]
    };
  }

  // 2. Fluoxetine to SNRI
  if (from === 'fluoxetine' && ['venlafaxine', 'duloxetine', 'desvenlafaxine'].includes(to)) {
    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Switching to an SNRI is a standard step for lack of efficacy on an SSRI. Fluoxetine and its active metabolite have a very long half-life (up to 16 days) and inhibit CYP2D6.`,
      protocol: `Direct switch with caution. Stop Fluoxetine. Wait 4-7 days before initiating ${req.toDrug} at a low starting dose. DO NOT cross-taper due to high risk of serotonin syndrome.`,
      monitoring: [
        "Serotonin syndrome (mental status changes, autonomic instability, neuromuscular hyperactivity)", 
        "Worsening depression during the washout period"
      ],
      references: [
        "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults"
      ]
    };
  }

  // 2b. SSRI to SNRI (General, excluding Fluoxetine which is handled above)
  if (hasEq(ssriEquivalents, from) && hasEq(snriEquivalents, to) && from !== 'fluoxetine') {
    const fromEq = ssriEquivalents[from];
    const isHighDose = !isNaN(dose) && dose >= (fromEq * 2); // e.g., Citalopram >= 40mg, Sertraline >= 100mg

    let protocolText = `Step-wise Cross-Taper Protocol (Recommended to minimize withdrawal and improve tolerability):\n\nWeek 1:\n- Reduce ${req.fromDrug} dose by 50%.\n- Initiate ${req.toDrug} at its lowest starting dose (e.g., Venlafaxine 37.5mg or Duloxetine 20-30mg).\n\nWeek 2:\n- Discontinue ${req.fromDrug} completely.\n- Maintain ${req.toDrug} at the starting dose.\n\nWeek 3+:\n- Titrate ${req.toDrug} upwards based on clinical response and tolerability to the target therapeutic dose.`;
    
    if (!isHighDose) {
      protocolText += `\n\nAlternative (Direct Switch for low doses only):\nStop ${req.fromDrug} and start ${req.toDrug} the next day at the starting dose.`;
    }

    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Switching from an SSRI to an SNRI due to ${reason.toLowerCase() || 'lack of efficacy'}. SNRIs provide additional noradrenergic reuptake inhibition. A step-wise cross-taper reduces the risk of serotonergic withdrawal.`,
      protocol: protocolText,
      monitoring: [
        "Serotonin syndrome",
        "Blood pressure (SNRIs can cause dose-related hypertension)",
        "SSRI discontinuation syndrome (dizziness, nausea, lethargy)"
      ],
      references: [
        "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults"
      ]
    };
  }

  // 2c. SNRI to SSRI
  if (hasEq(snriEquivalents, from) && hasEq(ssriEquivalents, to)) {
    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Switching from an SNRI to an SSRI due to ${reason.toLowerCase() || 'adverse effects or lack of efficacy'}.`,
      protocol: `Cross-taper recommended. SNRIs (especially Venlafaxine and Desvenlafaxine) have a high risk of severe discontinuation syndrome. \n\n1. Reduce ${req.fromDrug} gradually over 2-4 weeks.\n2. Initiate ${req.toDrug} at a low dose and titrate up as ${req.fromDrug} is reduced.`,
      monitoring: [
        "SNRI withdrawal symptoms (brain zaps, dizziness, nausea, irritability)",
        "Serotonin syndrome"
      ],
      references: [
        "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults"
      ]
    };
  }

  // 3. Gabapentin to Pregabalin
  if (from === 'gabapentin' && to === 'pregabalin') {
    const raw = Number.isNaN(dose) ? null : dose / 6;
    const target = describeTargetDose('pregabalin', raw, patient);
    const fromText = Number.isNaN(dose) ? '[Dose]' : `${formatMg(dose)} mg`;
    return withWarnings({
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Pregabalin has more predictable, linear pharmacokinetics and higher bioavailability compared to gabapentin, which relies on a saturable transport mechanism. The 6:1 ratio is an approximation. A result below the smallest capsule strength is not rounded up. The daily maximum follows the Lyrica indication (300 mg diabetic neuropathy, 450 mg fibromyalgia, 600 mg otherwise).`,
      protocol: `Direct switch at the next scheduled dose. The approximate conversion ratio is 6:1 (Gabapentin:Pregabalin). \n\nFor a gabapentin dose of ${fromText}/day, the pregabalin target is ${target.clause}.\n\nDiscontinue gabapentin and initiate pregabalin at the next scheduled dosing time. Divide the daily amount BID or TID when a dose is suggested.`,
      monitoring: [
        "Somnolence and dizziness (common during transition)",
        "Peripheral edema",
        "Renal function (both require dose adjustment in renal impairment)"
      ],
      references: [
        "Lyrica (pregabalin) prescribing information: capsule strengths and a maximum of 600 mg/day for the highest-labeled indication.",
        "Pharmacotherapy: A Pathophysiologic Approach (Neuropathic Pain Guidelines)"
      ]
    }, target.warnings);
  }

  // 4. Aripiprazole to Risperidone
  if (from === 'aripiprazole' && to === 'risperidone') {
    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Switching from a partial D2 agonist (Aripiprazole) to a strong D2 antagonist (Risperidone) due to ${reason.toLowerCase() || 'lack of efficacy or adverse effects'}.`,
      protocol: `Cross-taper over 1 to 4 weeks. \n\n1. Initiate Risperidone at 1-2mg/day.\n2. Gradually decrease Aripiprazole dose by 25-50% every 1-2 weeks.\n3. Titrate Risperidone up to target therapeutic dose while completing the Aripiprazole taper.\n\nCaution: Aripiprazole has a very long half-life (75 hours).`,
      monitoring: [
        "Extrapyramidal symptoms (EPS) and tardive dyskinesia",
        "Prolactin elevation",
        "Rebound psychosis during cross-taper"
      ],
      references: ["Practice Guideline for the Treatment of Patients With Schizophrenia, 3rd Ed (2020) - American Psychiatric Association"]
    };
  }

  // --- INTRA-CLASS SWITCHES (DYNAMIC) ---

  // A. Statins
  if (hasEq(statinEquivalents, from) && hasEq(statinEquivalents, to)) {
    const fromEq = statinEquivalents[from];
    const toEq = statinEquivalents[to];
    const raw = Number.isNaN(dose) ? null : (dose / fromEq) * toEq;
    const target = describeTargetDose(to, raw, patient);

    return withWarnings({
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Intra-class statin switch. The target uses this tool's statin anchors, then a marketed strength that is not above the calculated dose and not above the labeled maximum. A calculated dose below the smallest strength is not given a number.`,
      protocol: `Standard Direct Switch:\n1. Stop ${req.fromDrug} today.\n2. Start ${req.toDrug} tomorrow at ${target.clause}.\n\nStep-wise Protocol (If history of Statin Intolerance/SAMS):\n1. Discontinue ${req.fromDrug} and observe a 2-4 week washout until muscle symptoms resolve.\n2. Initiate ${req.toDrug} at the lowest available dose (e.g., Rosuvastatin 5mg or Pravastatin 10mg).\n3. Re-evaluate in 4-6 weeks and gradually titrate dose upwards to achieve LDL-C goals.`,
      monitoring: [
        "Lipid panel (fasting) in 4-12 weeks",
        "Creatine kinase (CK) if muscle symptoms occur",
        "Hepatic transaminases (if clinically indicated)"
      ],
      references: [
        "2018 AHA/ACC/AACVPR/AAPA/ABC/ACPM/ADA/AGS/APhA/ASPC/NLA/PCNA Guideline on the Management of Blood Cholesterol. https://www.ahajournals.org/doi/full/10.1161/CIR.0000000000000625",
        "Product labeling for the labeled maximum of the target statin (for example Livalo 4 mg/day, Zocor 40 mg/day for a new start)."
      ]
    }, target.warnings);
  }

  // Opioid rotation was removed. CDC MME factors are for overdose-risk tallying, not for converting
  // one opioid to another, and the previous text both cut the dose by 25% and told the reader to cut it again.
  // https://www.cdc.gov/mmwr/volumes/71/rr/rr7103a1.htm

  // C. SSRIs
  if (hasEq(ssriEquivalents, from) && hasEq(ssriEquivalents, to)) {
    const fromEq = ssriEquivalents[from];
    const toEq = ssriEquivalents[to];
    const raw = Number.isNaN(dose) ? null : (dose / fromEq) * toEq;
    const target = describeTargetDose(to, raw, patient, [from, to]);

    return withWarnings({
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Intra-class SSRI switch due to ${reason.toLowerCase() || 'clinical indications'}. The target is a marketed strength at or below the calculated dose, and it is capped at the labeled maximum. Citalopram's place in the ratio table is unverified.`,
      protocol: `Step-wise Cross-Taper Protocol (Preferred for sensitive patients or high doses):\n\nWeek 1:\n- Reduce ${req.fromDrug} dose by 50%.\n- Initiate ${req.toDrug} at about half of the target below.\n\nWeek 2:\n- Discontinue ${req.fromDrug} completely.\n- Increase ${req.toDrug} to ${target.clause}.\n\nAlternative (Direct Switch):\nStop ${req.fromDrug} and start ${req.toDrug} at ${target.clause} the next day. (Caution if switching from paroxetine due to withdrawal risk, or from fluoxetine due to long half-life).`,
      monitoring: [
        "Serotonin syndrome",
        "Discontinuation syndrome (especially if stopping paroxetine)",
        "Efficacy of new agent"
      ],
      references: [
        "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults",
        "Celexa (citalopram) labeling: maximum 40 mg/day, or 20 mg/day if older than 60 years or hepatic impairment. https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/020822s055lbl.pdf",
        "Lexapro (escitalopram) labeling: maximum 20 mg/day. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=13bb8267-1cab-43e5-acae-55a4d957630a"
      ]
    }, target.warnings);
  }

  // D. SNRIs
  if (hasEq(snriEquivalents, from) && hasEq(snriEquivalents, to)) {
    const fromEq = snriEquivalents[from];
    const toEq = snriEquivalents[to];
    const raw = Number.isNaN(dose) ? null : (dose / fromEq) * toEq;
    const target = describeTargetDose(to, raw, patient, [from, to]);

    return withWarnings({
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Intra-class SNRI switch due to ${reason.toLowerCase() || 'clinical indications'}. Duloxetine, desvenlafaxine, and levomilnacipran anchors in this table are unverified. Venlafaxine's ceiling follows the formulation (immediate release 375 mg/day, extended release 225 mg/day).`,
      protocol: `Step-wise Cross-Taper Protocol (Highly recommended due to severe SNRI withdrawal risks):\n\nWeek 1-2:\n- Reduce ${req.fromDrug} dose by 25-50%.\n- Initiate ${req.toDrug} at its lowest starting dose.\n\nWeek 3-4:\n- Discontinue ${req.fromDrug} completely.\n- Titrate ${req.toDrug} to ${target.clause}.\n\nAlternative (Direct Switch for low doses only):\nStop ${req.fromDrug} and start ${req.toDrug} at ${target.clause} the next day.`,
      monitoring: [
        "Blood pressure",
        "SNRI discontinuation syndrome (brain zaps, dizziness, nausea)",
        "Efficacy of new agent"
      ],
      references: [
        "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults",
        "Cymbalta (duloxetine) labeling: maximum 120 mg/day. https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/021427s055s057lbl.pdf",
        "Fetzima (levomilnacipran) labeling: maximum 120 mg/day. https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/204168s012lbl.pdf"
      ]
    }, target.warnings);
  }

  // E. Antipsychotics
  if (hasEq(antipsychoticEquivalents, from) && hasEq(antipsychoticEquivalents, to) && !(from === 'aripiprazole' && to === 'risperidone')) {
    const fromEq = antipsychoticEquivalents[from];
    const toEq = antipsychoticEquivalents[to];
    const raw = Number.isNaN(dose) ? null : (dose / fromEq) * toEq;
    const target = describeTargetDose(to, raw, patient);

    return withWarnings({
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Antipsychotic switch due to ${reason.toLowerCase() || 'lack of efficacy or adverse effects'}. Ziprasidone and paliperidone use Leucht 2020 (30 mg and 2.1 mg per 1 mg risperidone). Other anchors in this table are the tool's existing factors. The result is capped at the labeled maximum and is not rounded up from below the smallest strength.`,
      protocol: `Cross-taper over 1 to 4 weeks (Plateau Cross-Taper method is generally preferred). \n\n1. Initiate ${req.toDrug} at a low dose.\n2. Gradually decrease ${req.fromDrug} dose by 25-50% every 1-2 weeks.\n3. Titrate ${req.toDrug} up to the target while completing the ${req.fromDrug} taper. \n\nTarget for ${req.toDrug}: ${target.clause}.`,
      monitoring: [
        "Rebound psychosis or agitation during cross-taper",
        "Extrapyramidal symptoms (EPS)",
        "Metabolic parameters (weight, glucose, lipids) - especially if switching to/from Olanzapine or Quetiapine",
        "QTc prolongation"
      ],
      references: [
        "Practice Guideline for the Treatment of Patients With Schizophrenia, 3rd Ed (2020) - American Psychiatric Association",
        "Leucht S, et al. Dose-response meta-analysis of antipsychotic drugs for acute schizophrenia. Am J Psychiatry. 2020. Ziprasidone about 30 mg and paliperidone about 2.1 mg per 1 mg risperidone. https://psychiatryonline.org/doi/full/10.1176/appi.ajp.2019.19010034",
        "BAP guidelines on the management of weight gain, metabolic disturbances and cardiovascular risk associated with psychosis and antipsychotic drug treatment (Cooper SJ, et al. 2016)"
      ]
    }, target.warnings);
  }

  // F. Biologics
  const isFromBiologic = ['Biologics (TNF inhibitors)', 'Biologics (IL inhibitors)', 'Biologics (Integrin/Other)'].some(c => drugClasses[c as keyof typeof drugClasses]?.includes(from));
  const isToBiologic = ['Biologics (TNF inhibitors)', 'Biologics (IL inhibitors)', 'Biologics (Integrin/Other)'].some(c => drugClasses[c as keyof typeof drugClasses]?.includes(to));
  
  if (isFromBiologic && isToBiologic) {
    return {
      fromDrug: req.fromDrug,
      toDrug: req.toDrug,
      rationale: `Biologic switch due to ${reason.toLowerCase() || 'clinical indications'}.`,
      protocol: `Direct Switch (No Washout Period Required): \n\n1. Discontinue ${req.fromDrug}.\n2. Initiate ${req.toDrug} at the time the next dose of ${req.fromDrug} would have been due.\n3. Administer loading doses of ${req.toDrug} as per standard induction protocol for the specific indication.\n\nNote: If switching due to severe adverse event (e.g., severe infection), a washout period may be considered until the event resolves.`,
      monitoring: [
        "Monitor for disease flare during the transition period.",
        "Monitor for infection risk, especially if switching due to previous infection.",
        "Assess clinical response at 12-16 weeks post-induction."
      ],
      references: [
        "American College of Rheumatology (ACR) Guidelines",
        "American Gastroenterological Association (AGA) Guidelines"
      ]
    };
  }

  return null;
}

export type ReplacementSuggestion = {
  drug: string;
  score: number;
  rationale: string[];
  protocol: SwitchResponse;
  warnings?: string[];
};

export function suggestReplacements(req: {
  fromDrug: string;
  currentDose: string;
  duration: string;
  reason: string;
  secondaryEffect: string;
  indication?: string;
  patientContext?: {
    age: string;
    weight: string;
    renalFunction: string;
    hepaticFunction: string;
    comorbidities: string;
    infectionHistory?: string;
    otherMedications: string;
    cyp2d6Status?: string;
    cyp2c19Status?: 'Unknown' | 'Poor' | 'Inhibitor';
    venlafaxineFormulation?: 'ir' | 'er';
    pregabalinIndication?: 'diabetic-neuropathy' | 'fibromyalgia' | 'other' | 'unspecified';
  };
}): ReplacementSuggestion[] {
  if (!req || typeof req.fromDrug !== 'string') return [];
  const { fromDrug, currentDose, duration, reason, secondaryEffect, indication, patientContext } = req;
  const fromKey = resolveDrugKey(fromDrug);
  const fromProfile = fromKey ? getDrugProfile(fromKey) : null;
  if (!fromKey || !fromProfile) return [];

  // Determine broad category to keep suggestions within the same general indication.
  // Class membership is an exact key lookup, so a padded name still stays in its class.
  const fromClass = getDrugClass(fromKey);
  
  const isAntidepressant = ['SSRIs', 'SNRIs', 'Atypicals / Others', 'TCAs', 'MAOIs', 'Novel / Other Antidepressants'].includes(fromClass || '');
  const isAntipsychotic = ['Antipsychotics (Atypical)', 'Antipsychotics (Typical)'].includes(fromClass || '');
  const isStatin = fromClass === 'Statins';
  const isBiologic = ['Biologics (TNF inhibitors)', 'Biologics (IL inhibitors)', 'Biologics (Integrin/Other)'].includes(fromClass || '');
  const isAntidiabetic = fromClass === 'Antidiabetics';
  const isAntihypertensive = ['Antihypertensives (ACE inhibitors)', 'Antihypertensives (ARBs)', 'Antihypertensives (Beta-blockers)'].includes(fromClass || '');
  const isAnticoagulant = fromClass === 'Anticoagulants';
  const isMoodStabilizer = fromClass === 'Mood Stabilizers / Anticonvulsants';

  const allDrugs = Object.keys(drugClasses).flatMap(c => drugClasses[c as keyof typeof drugClasses]);
  
  let candidates = allDrugs.filter(d => d !== fromKey);

  // Filter by broad category to prevent absurd cross-class suggestions
  if (isAntidepressant) {
    candidates = candidates.filter(d => ['SSRIs', 'SNRIs', 'Atypicals / Others', 'TCAs', 'Novel / Other Antidepressants'].some(c => drugClasses[c as keyof typeof drugClasses]?.includes(d)));
  } else if (isAntipsychotic) {
    candidates = candidates.filter(d => ['Antipsychotics (Atypical)', 'Antipsychotics (Typical)'].some(c => drugClasses[c as keyof typeof drugClasses]?.includes(d)));
  } else if (isStatin) {
    candidates = candidates.filter(d => drugClasses['Statins']?.includes(d));
  } else if (isAntidiabetic) {
    candidates = candidates.filter(d => drugClasses['Antidiabetics']?.includes(d));
  } else if (isAntihypertensive) {
    candidates = candidates.filter(d => ['Antihypertensives (ACE inhibitors)', 'Antihypertensives (ARBs)', 'Antihypertensives (Beta-blockers)'].some(c => drugClasses[c as keyof typeof drugClasses]?.includes(d)));
  } else if (isAnticoagulant) {
    candidates = candidates.filter(d => drugClasses['Anticoagulants']?.includes(d));
  } else if (isMoodStabilizer) {
    candidates = candidates.filter(d => drugClasses['Mood Stabilizers / Anticonvulsants']?.includes(d));
  } else if (isBiologic) {
    // For biologics, only suggest other biologics that are approved for the SAME indication
    candidates = candidates.filter(d => {
      const isBio = ['Biologics (TNF inhibitors)', 'Biologics (IL inhibitors)', 'Biologics (Integrin/Other)'].some(c => drugClasses[c as keyof typeof drugClasses]?.includes(d));
      if (!isBio) return false;
      
      // If a specific indication was provided, strictly filter by it
      if (indication) {
        return biologicIndications[d]?.indications.includes(indication);
      }
      
      return true;
    });
  }

  // Score candidates based on reason, secondary effect, and patient context
  const scoredCandidates = candidates.map(drugName => {
    const profile = getDrugProfile(drugName);
    if (!profile) return { drug: drugName, score: -1, rationale: [] as string[] };

    let score = 0;
    let rationaleParts: string[] = [];

    // Reason logic
    if (reason.includes('Weight Gain') && (profile.weightGain === 'Low' || profile.weightGain === 'Minimal')) {
      score += 5;
      rationaleParts.push('lower risk of weight gain');
    } else if (reason.includes('Sexual Dysfunction') && (profile.sexualDysfunction === 'Low' || profile.sexualDysfunction === 'Minimal')) {
      score += 5;
      rationaleParts.push('lower risk of sexual dysfunction');
    } else if (reason.includes('Sedation') && (profile.sedation === 'Low' || profile.sedation === 'Minimal')) {
      score += 5;
      rationaleParts.push('less sedating');
    } else if (reason.includes('Insomnia') && (profile.insomnia === 'Low' || profile.insomnia === 'Minimal')) {
      score += 5;
      rationaleParts.push('lower risk of insomnia');
    } else if (reason.includes('GI Upset') && (profile.giUpset === 'Low' || profile.giUpset === 'Minimal')) {
      score += 5;
      rationaleParts.push('better GI tolerability');
    } else if (reason.includes('Anticholinergic') && (profile.anticholinergic === 'Low' || profile.anticholinergic === 'Minimal')) {
      score += 5;
      rationaleParts.push('lower anticholinergic burden');
    }

    // Secondary effect logic
    if (secondaryEffect === 'weight_loss' && (profile.weightGain === 'Low' || profile.weightGain === 'Minimal')) {
      score += 3;
      rationaleParts.push('weight neutral/favorable profile');
    } else if (secondaryEffect === 'improved_sleep' && (profile.sedation === 'Moderate' || profile.sedation === 'High')) {
      score += 3;
      rationaleParts.push('sedating properties may aid sleep');
    } else if (secondaryEffect === 'activating' && (profile.sedation === 'Low' || profile.sedation === 'Minimal') && (profile.insomnia === 'Moderate' || profile.insomnia === 'High')) {
      score += 3;
      rationaleParts.push('activating properties');
    } else if (secondaryEffect === 'low_sexual_se' && (profile.sexualDysfunction === 'Low' || profile.sexualDysfunction === 'Minimal')) {
      score += 3;
      rationaleParts.push('favorable sexual side effect profile');
    }

    // If it's just lack of efficacy, prefer a different class if possible, or just a standard alternative
    if (reason === 'Lack of Efficacy') {
      score += 1;
      rationaleParts.push('alternative option for lack of efficacy');
    }

    // These reasons are selectable in the UI. A score of 0 used to drop every candidate.
    if (reason.includes('Cost') || reason.includes('Formulary') || reason.includes('Transition of Care')) {
      score += 1;
      rationaleParts.push('alternative option for the selected switch reason');
    }

    // Biologic-specific logic
    if (isBiologic) {
      const toClass = getDrugClass(drugName);
      
      const isToTNF = toClass === 'Biologics (TNF inhibitors)';
      const isToIL = toClass === 'Biologics (IL inhibitors)';
      const isToIntegrin = toClass === 'Biologics (Integrin/Other)';

      // TNF to IL specific logic
      if (fromClass === 'Biologics (TNF inhibitors)' && isToIL) {
        score += 2;
        rationaleParts.push('IL inhibitor class often preferred after TNF inhibitor failure/intolerance');
      }

      if (reason === 'Primary Non-response') {
        if (fromClass !== toClass) {
          score += 5;
          let specificRationale = 'different mechanism of action preferred for primary non-response';
          if (fromClass === 'Biologics (TNF inhibitors)' && isToIL) {
             specificRationale = 'Switching to an IL inhibitor is preferred after primary non-response to a TNF inhibitor due to differing inflammatory pathways';
          } else if (fromClass === 'Biologics (IL inhibitors)' && isToTNF) {
             specificRationale = 'Switching to a TNF inhibitor provides a distinct mechanism of action after primary non-response to an IL inhibitor';
          } else if (isToIntegrin) {
             specificRationale = 'Integrin inhibitors offer a targeted alternative mechanism after primary non-response to systemic biologics';
          }
          rationaleParts.push(specificRationale);
        } else {
          score -= 2; // Penalize same class for primary non-response
        }
      } else if (reason === 'Secondary Loss of Response') {
        if (fromClass === toClass) {
          score += 3;
          rationaleParts.push(`cycling to another ${toClass?.replace('Biologics (', '').replace(')', '')} is effective for secondary loss of response (often due to immunogenicity)`);
        } else {
          score += 2;
          rationaleParts.push('alternative mechanism of action can recapture response after secondary failure');
        }
      } else if (reason === 'Adverse Effect: Infection Risk') {
        if (drugName.toLowerCase() === 'vedolizumab' && (indication === "Crohn's Disease" || indication === "Ulcerative Colitis")) {
          score += 6;
          rationaleParts.push('gut-selective mechanism (α4β7 integrin inhibitor) significantly lowers systemic immunosuppression and infection risk');
        } else if (isToIL) {
          score += 4;
          rationaleParts.push('IL inhibitors generally demonstrate a more favorable systemic infection risk profile compared to TNF inhibitors');
        } else if (!isToTNF) {
          score += 3;
          rationaleParts.push('non-TNF inhibitor option preferred to minimize broad immunosuppression');
        }
      }

      // Infection history logic
      const hasInfectionHistory = patientContext?.infectionHistory === 'Yes' ||
        patientContext?.comorbidities.toLowerCase().includes('infection') ||
        patientContext?.comorbidities.toLowerCase().includes('tb') ||
        patientContext?.comorbidities.toLowerCase().includes('tuberculosis');

      if (hasInfectionHistory) {
        if (isToTNF) {
          score -= 6;
          rationaleParts.push('caution: TNF inhibitors carry higher risk of serious infections/reactivation');
        } else if (isToIL) {
          score += 3;
          rationaleParts.push('favorable: IL inhibitors generally have lower serious infection risk than TNF inhibitors');
        } else if (isToIntegrin && (indication === "Crohn's Disease" || indication === "Ulcerative Colitis")) {
          score += 5;
          rationaleParts.push('favorable: gut-selective mechanism minimizes systemic immunosuppression');
        }
      }
    }

    // Patient Context Logic
    if (patientContext) {
      const ageNum = validateAge(patientContext.age) === null ? parseAgeYears(patientContext.age) : null;
      if (ageNum != null && ageNum >= 65) {
        // Elderly patients: penalize high anticholinergic, high sedation, high CNS effects
        if (profile.anticholinergic === 'High' || profile.anticholinergic === 'Moderate') {
          score -= 3;
        } else if (profile.anticholinergic === 'Low' || profile.anticholinergic === 'Minimal') {
          score += 2;
          rationaleParts.push('favorable in elderly (low anticholinergic)');
        }
        if (profile.sedation === 'High') {
          score -= 2;
        }
      }

      if (patientContext.renalFunction.includes('Impairment') || patientContext.renalFunction.includes('ESRD')) {
        // Generic penalty/bonus for renal impairment (would need specific DB flags for perfection, but we can add generic rationale)
        rationaleParts.push('requires renal dose adjustment review');
      }

      if (patientContext.hepaticFunction.includes('Impairment')) {
        rationaleParts.push('requires hepatic dose adjustment review');
      }

      const comorbiditiesLower = patientContext.comorbidities.toLowerCase();
      if (comorbiditiesLower.includes('diabetes') || comorbiditiesLower.includes('obesity')) {
        if (profile.metabolic === 'High' || profile.weightGain === 'High') {
          score -= 4;
        } else if (profile.metabolic === 'Low' || profile.metabolic === 'Minimal') {
          score += 2;
          rationaleParts.push('metabolically favorable for comorbidities');
        }
      }
      
      if (comorbiditiesLower.includes('cardiac') || comorbiditiesLower.includes('arrhythmia') || comorbiditiesLower.includes('qt')) {
        if (profile.qtcProlongation === 'High') {
          score -= 5;
        } else if (profile.qtcProlongation === 'Low' || profile.qtcProlongation === 'Minimal') {
          score += 2;
          rationaleParts.push('favorable QTc profile');
        }
      }

      // Pharmacogenomics Logic
      if (patientContext.cyp2d6Status && patientContext.cyp2d6Status !== 'Unknown' && patientContext.cyp2d6Status !== 'Normal') {
        const status = patientContext.cyp2d6Status;
        const drugLower = drugName.toLowerCase();
        const cyp2d6Substrates = ['fluoxetine', 'paroxetine', 'venlafaxine', 'nortriptyline', 'amitriptyline', 'aripiprazole', 'risperidone', 'haloperidol', 'duloxetine'];
        
        if (status === 'Poor') {
          if (cyp2d6Substrates.includes(drugLower)) {
            score -= 6;
            rationaleParts.push('caution: major CYP2D6 substrate in poor metabolizer (increased toxicity risk)');
          } else {
            score += 2;
            rationaleParts.push('favorable: not highly dependent on CYP2D6');
          }
        } else if (status === 'Intermediate') {
          if (cyp2d6Substrates.includes(drugLower)) {
            score -= 2;
            rationaleParts.push('caution: major CYP2D6 substrate in intermediate metabolizer (may require dose adjustment)');
          }
        } else if (status === 'Ultrarapid') {
          if (cyp2d6Substrates.includes(drugLower)) {
            score -= 5;
            rationaleParts.push('caution: potential for subtherapeutic levels due to ultrarapid CYP2D6 metabolism');
          } else {
            score += 2;
            rationaleParts.push('favorable: not highly dependent on CYP2D6');
          }
        }
      }
    }

    return {
      drug: profile.name,
      score,
      rationale: rationaleParts
    };
  }).filter(c => c.score > 0);

  // Sort by score descending
  scoredCandidates.sort((a, b) => b.score - a.score);

  // Return all valid candidates so the client can filter and slice
  const topCandidates = scoredCandidates;

  const ageYears = patientContext && validateAge(patientContext.age) === null
    ? parseAgeYears(patientContext.age)
    : null;
  const otherMeds = patientContext?.otherMedications ?? '';
  const namedInhibitor = mentionsCyp2c19Inhibitor(otherMeds);
  const switchPatient: SwitchPatient = {
    ageYears,
    hepaticImpairment: Boolean(patientContext?.hepaticFunction?.includes('Impairment')),
    cyp2c19Cap: patientContext?.cyp2c19Status === 'Poor' || patientContext?.cyp2c19Status === 'Inhibitor' || namedInhibitor != null,
    venlafaxineFormulation: patientContext?.venlafaxineFormulation === 'ir' ? 'ir' : 'er',
    pregabalinIndication: patientContext?.pregabalinIndication ?? 'unspecified',
  };

  const suggestions: ReplacementSuggestion[] = [];
  for (const candidate of topCandidates) {
    let protocol = getSwitchingProtocol({
      fromDrug,
      currentDose,
      duration,
      toDrug: candidate.drug,
      reason,
      patient: switchPatient,
    });
    
    if (!protocol) {
      protocol = {
        fromDrug,
        toDrug: candidate.drug,
        rationale: `No validated switching protocol is available for ${fromProfile.name} to ${candidate.drug}.`,
        protocol: NO_VALIDATED_PROTOCOL,
        monitoring: [
          'Confirm the plan with current product labeling and a pharmacist reference before any change.',
        ],
        references: [
          'No class-specific switching protocol is implemented for this pair. Consult current FDA labeling and a pharmacist reference.',
        ],
      };
    }
    
    const warnings: string[] = [...(protocol.warnings ?? [])];
    if (patientContext) {
      const candidateKey = resolveDrugKey(candidate.drug) ?? '';
      const monograph = candidateKey ? monographs[candidateKey] : undefined;
      if (monograph && monograph.contraindications) {
        const contextText = `${patientContext.comorbidities} ${patientContext.otherMedications}`.toLowerCase();
        
        // Simple keyword matching for contraindications using precompiled regex for performance
        if (!contraindicationRegexCache.has(candidateKey)) {
          const compiledPatterns = monograph.contraindications.map(contra => {
            const contraLower = contra.toLowerCase();
            const keyTerms = contraLower.split(/[\s,()]+/).filter(t => t.length > 3 && !['concurrent', 'use', 'with', 'history', 'prior', 'current', 'diagnosis'].includes(t));

            if (keyTerms.length === 0) return null;

            // Escape special regex characters in terms and join with OR
            const patternString = keyTerms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
            return { contra, pattern: new RegExp(patternString) };
          }).filter(p => p !== null) as { contra: string; pattern: RegExp }[];
          
          contraindicationRegexCache.set(candidateKey, compiledPatterns);
        }

        const cachedPatterns = contraindicationRegexCache.get(candidateKey) || [];
        for (const { contra, pattern } of cachedPatterns) {
          if (pattern.test(contextText)) {
            warnings.push(`Contraindication match: ${contra}`);
          }
        }
      }
    }

    suggestions.push({
      drug: candidate.drug,
      score: candidate.score,
      rationale: candidate.rationale,
      protocol,
      warnings: warnings.length > 0 ? warnings : undefined
    });
  }

  return suggestions;
}
