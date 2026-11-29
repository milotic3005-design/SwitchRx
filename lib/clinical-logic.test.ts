import { describe, expect, it } from 'vitest';
import { getDrugProfile } from './drug-db';
import { parseAgeYears, parseDoseMg, validateAge, validateWeight } from './clinical-input';
import { NO_VALIDATED_PROTOCOL, getSwitchingProtocol, suggestReplacements, type SwitchRequest } from './clinical-logic';

function req(partial: Partial<SwitchRequest> & Pick<SwitchRequest, 'fromDrug' | 'toDrug'>): SwitchRequest {
  return {
    currentDose: '10',
    duration: '< 4 weeks',
    reason: 'Lack of Efficacy',
    ...partial,
  };
}

function protocolOf(partial: Partial<SwitchRequest> & Pick<SwitchRequest, 'fromDrug' | 'toDrug'>) {
  const result = getSwitchingProtocol(req(partial));
  expect(result).not.toBeNull();
  return result!;
}

const patient = (overrides: Record<string, string> = {}) => ({
  age: '',
  weight: '',
  renalFunction: 'Normal',
  hepaticFunction: 'Normal',
  comorbidities: '',
  otherMedications: '',
  ...overrides,
});

describe('generic fallback is not a cross-taper template', () => {
  // Classes without a sourced rule must say so. A 1–4 week cross-taper is not a protocol
  // for anticoagulants, ACE inhibitors, ARBs, beta blockers, sulfonylureas, metformin, or lithium.
  const pairs: Array<[string, string]> = [
    ['lisinopril', 'Losartan'],
    ['metoprolol', 'Carvedilol'],
    ['atenolol', 'Metoprolol'],
    ['metformin', 'Glipizide'],
    ['metformin', 'Semaglutide'],
    ['lithium', 'Valproate (Divalproex)'],
    ['rivaroxaban', 'Apixaban'],
  ];

  it.each(pairs)('%s to %s consults references instead of inventing a taper', (fromDrug, toName) => {
    const suggestions = suggestReplacements({
      fromDrug,
      currentDose: '10',
      duration: '4-8 weeks',
      reason: 'Lack of Efficacy',
      secondaryEffect: 'none',
    });
    const match = suggestions.find(s => s.drug === toName);
    expect(match, `${fromDrug} should suggest ${toName}`).toBeTruthy();
    expect(match!.protocol.protocol).toBe(NO_VALIDATED_PROTOCOL);
    expect(match!.protocol.protocol.toLowerCase()).not.toContain('cross-taper');
    expect(match!.protocol.protocol).not.toContain('25-50%');
  });

  it('warfarin to apixaban starts when the INR is below 2.0', () => {
    // ELIQUIS labeling, Converting from or to ELIQUIS: discontinue warfarin and start
    // apixaban when the INR is below 2.0.
    // https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=41a133ef-e461-48ad-8221-b735bdd0ec25
    const result = protocolOf({ fromDrug: 'warfarin', toDrug: 'apixaban', currentDose: '5' });
    expect(result.protocol).toMatch(/INR is below 2\.0/);
    expect(result.protocol.toLowerCase()).not.toContain('cross-taper');
    expect(result.protocol).not.toContain('25-50%');
    expect(result.references.join(' ')).toContain('ELIQUIS');
  });

  it('warfarin to rivaroxaban uses the adult INR threshold below 3.0', () => {
    // XARELTO labeling section 2.3: adults, start when the INR is below 3.0.
    // Pediatric threshold on the same label is below 2.5 and is not applied here.
    // https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=10db92f9-2300-4a80-836b-673e1ae91610
    const result = protocolOf({ fromDrug: 'warfarin', toDrug: 'rivaroxaban', currentDose: '5' });
    expect(result.protocol).toMatch(/INR is below 3\.0/);
    expect(result.protocol).toContain('2.5');
    expect(result.protocol.toLowerCase()).not.toContain('cross-taper');
  });

  it('apixaban to warfarin quotes the Eliquis approach and does not invent a warfarin dose', () => {
    // ELIQUIS labeling, switching from ELIQUIS to warfarin: one approach is a parenteral anticoagulant
    // plus warfarin at the next apixaban dose, because apixaban affects INR.
    // https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=41a133ef-e461-48ad-8221-b735bdd0ec25
    const result = protocolOf({ fromDrug: 'apixaban', toDrug: 'warfarin', currentDose: '5' });
    expect(result.protocol).toMatch(/parenteral anticoagulant and warfarin/i);
    expect(result.protocol).toMatch(/affects INR/i);
    expect(result.protocol).toMatch(/Clinical guidance, not label text/i);
    expect(result.references.join(' ')).toContain('dailymed.nlm.nih.gov');
    expect(result.protocol).not.toBe(NO_VALIDATED_PROTOCOL);
  });

  it('rivaroxaban to warfarin quotes the adult Xarelto section', () => {
    // XARELTO section 2.3, adults: no trial data guide conversion; one approach is parenteral anticoagulant plus warfarin.
    // https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=10db92f9-2300-4a80-836b-673e1ae91610
    const result = protocolOf({ fromDrug: 'rivaroxaban', toDrug: 'warfarin', currentDose: '20' });
    expect(result.protocol).toMatch(/No clinical trial data are available/i);
    expect(result.protocol).toMatch(/parenteral anticoagulant and warfarin/i);
    expect(result.protocol).toMatch(/Clinical guidance, not label text/i);
  });

  it('dabigatran to warfarin quotes every Pradaxa creatinine-clearance row', () => {
    // PRADAXA section 2.6: warfarin start is 3, 2, or 1 days before stopping dabigatran, by CrCl, or no recommendation below 15.
    // https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/022512s049lbl.pdf
    const result = protocolOf({ fromDrug: 'dabigatran', toDrug: 'warfarin', currentDose: '150' });
    expect(result.protocol).toMatch(/3 days before/);
    expect(result.protocol).toMatch(/2 days before/);
    expect(result.protocol).toMatch(/1 day before/);
    expect(result.protocol).toMatch(/no recommendation can be made/i);
    expect(result.protocol).toMatch(/at least 2 days/);
    expect(result.protocol).toMatch(/Clinical guidance, not label text/i);
  });

  it('warfarin to dabigatran starts when the INR is below 2.0', () => {
    // PRADAXA labeling section 2.6: discontinue warfarin and start dabigatran when the INR is below 2.0.
    // https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/022512s049lbl.pdf
    const result = protocolOf({ fromDrug: 'warfarin', toDrug: 'dabigatran', currentDose: '5' });
    expect(result.protocol).toMatch(/INR is below 2\.0/);
    expect(result.protocol).not.toMatch(/\b5 mg\b/);
  });
});

describe('MAOI washout', () => {
  // Nardil labeling: at least 14 days between the MAOI and a serotonergic agent.
  // https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=513a41d0-37d4-4355-8a6d-a2c643bce6fa
  // Fluvoxamine labeling: 14 days to or from an MAOI.
  // https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/021519s026lbl.pdf
  // Prozac labeling: at least 5 weeks after stopping fluoxetine before an MAOI.
  const directions: Array<[string, string, string]> = [
    ['phenelzine', 'sertraline', 'Lack of Efficacy'],
    ['phenelzine', 'mirtazapine', 'Lack of Efficacy'],
    ['phenelzine', 'amitriptyline', 'Lack of Efficacy'],
    ['phenelzine', 'fluvoxamine', 'Lack of Efficacy'],
    ['phenelzine', 'trazodone', 'Lack of Efficacy'],
    ['fluvoxamine', 'phenelzine', 'Lack of Efficacy'],
    ['clomipramine', 'phenelzine', 'Lack of Efficacy'],
    ['mirtazapine', 'tranylcypromine', 'Lack of Efficacy'],
    ['trazodone', 'phenelzine', 'Lack of Efficacy'],
    ['vortioxetine', 'phenelzine', 'Lack of Efficacy'],
    ['phenelzine', 'sertraline', 'Adverse Effect: Anticholinergic (Dry Mouth/Constipation)'],
    ['amitriptyline', 'phenelzine', 'Adverse Effect: Anticholinergic (Dry Mouth/Constipation)'],
    ['tranylcypromine', 'venlafaxine', 'Adverse Effect: Anticholinergic (Dry Mouth/Constipation)'],
  ];

  it.each(directions)('%s to %s (%s) waits at least 14 days and does not overlap', (fromDrug, toDrug, reason) => {
    const result = protocolOf({ fromDrug, toDrug, reason, currentDose: '15' });
    expect(result.protocol).toContain('at least 14 days');
    expect(result.protocol.toLowerCase()).not.toContain('exactly 14');
    expect(result.protocol.toLowerCase()).not.toContain('cross-taper');
  });

  it('fluoxetine to an MAOI waits at least 5 weeks', () => {
    // Prozac labeling: at least 5 weeks after stopping fluoxetine before an MAOI.
    const result = protocolOf({ fromDrug: 'fluoxetine', toDrug: 'tranylcypromine', currentDose: '20' });
    expect(result.protocol).toContain('at least 5 weeks');
    expect(result.protocol.toLowerCase()).not.toContain('cross-taper');
  });

  it('every phenelzine suggestion carries a washout, including the anticholinergic reason', () => {
    for (const reason of ['Lack of Efficacy', 'Adverse Effect: Anticholinergic (Dry Mouth/Constipation)']) {
      const suggestions = suggestReplacements({
        fromDrug: 'phenelzine',
        currentDose: '15',
        duration: '4-8 weeks',
        reason,
        secondaryEffect: 'none',
      });
      expect(suggestions.length).toBeGreaterThan(0);
      for (const suggestion of suggestions) {
        expect(suggestion.protocol.protocol, suggestion.drug).toContain('at least 14 days');
        expect(suggestion.protocol.protocol.toLowerCase(), suggestion.drug).not.toContain('cross-taper');
      }
    }
  });
});

describe('dose caps and marketed strengths', () => {
  it('caps atorvastatin 80 mg at pitavastatin 4 mg', () => {
    // Ratio in this tool: atorvastatin 10 ~ pitavastatin 2, so 80 mg would be 16 mg.
    // Livalo maximum is 4 mg/day.
    // https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/022363s022lbl.pdf
    const result = protocolOf({ fromDrug: 'atorvastatin', toDrug: 'pitavastatin', currentDose: '80' });
    expect(result.protocol).toMatch(/equivalent dose \(4 mg/);
    expect(result.protocol).toContain('DOSE CAPPED');
    expect(result.warnings?.join(' ')).toMatch(/capped at 4 mg/i);
  });

  it('caps rosuvastatin 40 mg at pravastatin 80 mg', () => {
    // Pravastatin maximum is 80 mg/day.
    // https://dailymed.nlm.nih.gov/dailymed/fda/fdaDrugXsl.cfm?setid=46fdf929-c961-4dd9-8865-8eb4adaa259a&type=display
    const result = protocolOf({ fromDrug: 'rosuvastatin', toDrug: 'pravastatin', currentDose: '40' });
    expect(result.protocol).toMatch(/equivalent dose \(80 mg/);
    expect(result.protocol).toContain('DOSE CAPPED');
    expect(result.protocol).not.toMatch(/equivalent dose \(320/);
  });

  it('caps a new simvastatin start at 40 mg', () => {
    // Zocor: 80 mg is restricted to patients already taking 80 mg chronically.
    // https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/019766Orig1s103lbl.pdf
    const fromRosuva = protocolOf({ fromDrug: 'rosuvastatin', toDrug: 'simvastatin', currentDose: '40' });
    const fromAtorva = protocolOf({ fromDrug: 'atorvastatin', toDrug: 'simvastatin', currentDose: '40' });
    expect(fromRosuva.protocol).toMatch(/equivalent dose \(40 mg/);
    expect(fromAtorva.protocol).toMatch(/equivalent dose \(40 mg/);
    expect(fromRosuva.warnings?.join(' ')).toMatch(/capped/i);
    expect(fromAtorva.warnings?.join(' ')).toMatch(/capped/i);
  });

  it('caps sertraline 200 mg at citalopram 40 mg, or 20 mg when age is over 60', () => {
    // Celexa: maximum 40 mg/day; 20 mg/day if older than 60 years.
    // https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/020822s055lbl.pdf
    const adult = protocolOf({ fromDrug: 'sertraline', toDrug: 'citalopram', currentDose: '200' });
    expect(adult.protocol).toMatch(/equivalent dose \(40 mg/);
    expect(adult.warnings?.join(' ')).toMatch(/capped at 40 mg/i);

    const older = protocolOf({
      fromDrug: 'sertraline',
      toDrug: 'citalopram',
      currentDose: '200',
      patient: { ageYears: 72 },
    });
    expect(older.protocol).toMatch(/equivalent dose \(20 mg/);
    expect(older.warnings?.join(' ')).toMatch(/20 mg/);

    const sixty = protocolOf({
      fromDrug: 'sertraline',
      toDrug: 'citalopram',
      currentDose: '200',
      patient: { ageYears: 60 },
    });
    expect(sixty.protocol).toMatch(/equivalent dose \(40 mg/);
  });

  it('applies the citalopram cap from the suggestion path when age is over 60', () => {
    const suggestions = suggestReplacements({
      fromDrug: 'sertraline',
      currentDose: '200',
      duration: '> 8 weeks',
      reason: 'Lack of Efficacy',
      secondaryEffect: 'none',
      patientContext: patient({ age: '72', hepaticFunction: 'Moderate Impairment' }),
    });
    const citalopram = suggestions.find(s => s.drug === 'Citalopram');
    expect(citalopram).toBeTruthy();
    expect(citalopram!.protocol.protocol).toMatch(/equivalent dose \(20 mg/);
    expect(citalopram!.warnings?.join(' ')).toMatch(/capped/i);
  });

  it('caps escitalopram at 20 mg', () => {
    // Lexapro maximum is 20 mg/day.
    // https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=13bb8267-1cab-43e5-acae-55a4d957630a
    const result = protocolOf({ fromDrug: 'sertraline', toDrug: 'escitalopram', currentDose: '200' });
    expect(result.protocol).toMatch(/equivalent dose \(20 mg/);
    expect(result.warnings?.join(' ')).toMatch(/capped/i);
  });

  it('caps duloxetine at 120 mg and levomilnacipran at 120 mg', () => {
    // Cymbalta maximum 120 mg/day: https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/021427s055s057lbl.pdf
    // Fetzima maximum 120 mg/day: https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/204168s012lbl.pdf
    const duloxetine = protocolOf({ fromDrug: 'venlafaxine', toDrug: 'duloxetine', currentDose: '375' });
    const levomilnacipran = protocolOf({ fromDrug: 'venlafaxine', toDrug: 'levomilnacipran', currentDose: '375' });
    expect(duloxetine.protocol).toMatch(/equivalent dose \(120 mg/);
    expect(duloxetine.protocol).toContain('DOSE CAPPED');
    expect(levomilnacipran.protocol).toMatch(/equivalent dose \(120 mg/);
    expect(levomilnacipran.warnings?.join(' ')).toMatch(/capped/i);
  });

  it('caps antipsychotic targets at their labeled maxima', () => {
    // Seroquel 800 mg/day, Geodon 160 mg/day, Zyprexa 20 mg/day, Latuda 160 mg/day.
    expect(protocolOf({ fromDrug: 'risperidone', toDrug: 'quetiapine', currentDose: '16' }).protocol).toMatch(/800 mg/);
    expect(protocolOf({ fromDrug: 'risperidone', toDrug: 'ziprasidone', currentDose: '12' }).protocol).toMatch(/160 mg/);
    expect(protocolOf({ fromDrug: 'haloperidol', toDrug: 'olanzapine', currentDose: '20' }).protocol).toMatch(/20 mg/);
    expect(protocolOf({ fromDrug: 'risperidone', toDrug: 'lurasidone', currentDose: '16' }).protocol).toMatch(/160 mg/);
    expect(protocolOf({ fromDrug: 'olanzapine', toDrug: 'quetiapine', currentDose: '20' }).protocol).toMatch(/600 mg/);
  });

  it('does not present a below-minimum statin dose as an equivalent strength', () => {
    // Regression on this tool's statin anchors (not an independent equivalence citation):
    // pravastatin 10 / 40 * rosuvastatin 5 = 1.25 mg, under the 5 mg tablet.
    // simvastatin 10 / 20 * 5 = 2.5 mg, also under 5 mg.
    // pravastatin 20 / 40 * atorvastatin 10 = 5 mg, under the 10 mg tablet.
    const lowRosuva = protocolOf({ fromDrug: 'pravastatin', toDrug: 'rosuvastatin', currentDose: '10' });
    const simva = protocolOf({ fromDrug: 'simvastatin', toDrug: 'rosuvastatin', currentDose: '10' });
    const lowAtorva = protocolOf({ fromDrug: 'pravastatin', toDrug: 'atorvastatin', currentDose: '20' });
    for (const result of [lowRosuva, simva, lowAtorva]) {
      expect(result.protocol.toLowerCase()).not.toContain('equivalent dose');
      expect(result.protocol).toMatch(/no suggested dose/i);
      expect(result.warnings?.join(' ')).toMatch(/below the smallest marketed strength/i);
    }
    expect(lowRosuva.protocol).toContain('1.25');
    expect(lowRosuva.protocol).not.toMatch(/equivalent dose \(5 mg/);
  });

  it('flags an upward strength adjustment and does not call it an equivalent dose', () => {
    // Regression on the tool's anchors: atorvastatin 15 mg -> rosuvastatin 7.5 mg, nearest strength 10 mg.
    const result = protocolOf({ fromDrug: 'atorvastatin', toDrug: 'rosuvastatin', currentDose: '15' });
    expect(result.protocol.toLowerCase()).not.toContain('equivalent');
    expect(result.protocol).toMatch(/adjusted up to nearest strength/i);
    expect(result.warnings?.join(' ')).toMatch(/adjusted up to nearest strength/i);
  });

  it('rounds gabapentin 500 mg down onto a capsule and does not round 100 mg up to 25 mg', () => {
    // Lyrica capsules start at 25 mg. 100 mg gabapentin / 6 is about 16.7 mg, below 25 mg.
    // 500 / 6 is about 83 mg, nearer 75 mg than 100 mg. 4800 / 6 is 800 mg, above the 600 mg ceiling.
    const low = protocolOf({ fromDrug: 'gabapentin', toDrug: 'pregabalin', currentDose: '100' });
    const mid = protocolOf({ fromDrug: 'gabapentin', toDrug: 'pregabalin', currentDose: '500' });
    const high = protocolOf({ fromDrug: 'gabapentin', toDrug: 'pregabalin', currentDose: '4800' });
    expect(low.protocol.toLowerCase()).not.toContain('equivalent');
    expect(low.protocol).toMatch(/no suggested dose/i);
    expect(low.protocol).not.toContain('17 mg');
    expect(mid.protocol).toMatch(/75 mg/);
    expect(mid.protocol).not.toContain('83 mg');
    expect(high.protocol).toContain('600 mg');
    expect(high.warnings?.join(' ')).toMatch(/capped/i);
  });

  it('uses the Lyrica indication maximum for pregabalin', () => {
    // Lyrica: 300 mg/day diabetic peripheral neuropathy, 450 mg/day fibromyalgia, 600 mg/day otherwise.
    const neuropathy = protocolOf({
      fromDrug: 'gabapentin',
      toDrug: 'pregabalin',
      currentDose: '4800',
      patient: { pregabalinIndication: 'diabetic-neuropathy' },
    });
    const fibro = protocolOf({
      fromDrug: 'gabapentin',
      toDrug: 'pregabalin',
      currentDose: '4800',
      patient: { pregabalinIndication: 'fibromyalgia' },
    });
    expect(neuropathy.protocol).toContain('300 mg');
    expect(fibro.protocol).toContain('450 mg');
  });

  it('caps venlafaxine by formulation', () => {
    // Effexor XR maximum 225 mg/day. Effexor immediate-release maximum 375 mg/day.
    // Duloxetine 120 mg maps through this tool's unverified anchor to 300 mg venlafaxine.
    const extended = protocolOf({
      fromDrug: 'duloxetine',
      toDrug: 'venlafaxine',
      currentDose: '120',
      patient: { venlafaxineFormulation: 'er' },
    });
    const immediate = protocolOf({
      fromDrug: 'duloxetine',
      toDrug: 'venlafaxine',
      currentDose: '120',
      patient: { venlafaxineFormulation: 'ir' },
    });
    expect(extended.protocol).toMatch(/225 mg/);
    expect(extended.warnings?.join(' ')).toMatch(/225 mg/);
    expect(immediate.protocol).toMatch(/300 mg/);
    expect(immediate.protocol).not.toMatch(/DOSE CAPPED/);
  });

  it('keeps in-range statin and SSRI results that land on a strength', () => {
    // Regression only. These lock the tool's own anchors (atorvastatin 40 -> rosuvastatin 20,
    // sertraline 100 -> escitalopram 20). They are not an independent published equivalence check.
    expect(protocolOf({ fromDrug: 'atorvastatin', toDrug: 'rosuvastatin', currentDose: '40' }).protocol).toMatch(/equivalent dose \(20 mg\)/);
    expect(protocolOf({ fromDrug: 'sertraline', toDrug: 'escitalopram', currentDose: '100' }).protocol).toMatch(/equivalent dose \(20 mg\)/);
    const citalopram = protocolOf({ fromDrug: 'fluoxetine', toDrug: 'citalopram', currentDose: '20' });
    expect(citalopram.protocol).toMatch(/equivalent dose \(20 mg\)/);
    expect(citalopram.warnings?.join(' ')).toMatch(/unverified dose ratio for citalopram/i);
  });

  it('uses Leucht 2020 for ziprasidone and paliperidone', () => {
    // Leucht 2020: about 30 mg ziprasidone and 2.1 mg paliperidone per 1 mg risperidone.
    // https://psychiatryonline.org/doi/full/10.1176/appi.ajp.2019.19010034
    // Risperidone 2 mg -> ziprasidone 60 mg exactly on that factor (the previous factor of 20 mg would have been 40 mg).
    // Risperidone 10 mg -> paliperidone 21 mg, which is above the 12 mg ceiling.
    const ziprasidone = protocolOf({ fromDrug: 'risperidone', toDrug: 'ziprasidone', currentDose: '2' });
    const paliperidone = protocolOf({ fromDrug: 'risperidone', toDrug: 'paliperidone', currentDose: '10' });
    expect(ziprasidone.protocol).toMatch(/equivalent dose \(60 mg\)/);
    expect(paliperidone.warnings?.join(' ')).toMatch(/21 mg/);
    expect(paliperidone.protocol).toMatch(/12 mg/);
  });
});

describe('opioid conversion is not offered', () => {
  it('does not turn CDC MME factors into a dose', () => {
    // CDC 2022 MME factors estimate overdose risk. They are not equianalgesic conversion ratios,
    // and the removed text both reduced the dose by 25% and told the reader to reduce it again.
    // https://www.cdc.gov/mmwr/volumes/71/rr/rr7103a1.htm
    expect(getSwitchingProtocol(req({
      fromDrug: 'oxycodone po',
      toDrug: 'morphine po',
      currentDose: '30',
    }))).toBeNull();
    expect(getSwitchingProtocol(req({
      fromDrug: 'hydromorphone iv',
      toDrug: 'morphine po',
      currentDose: '500 mcg',
    }))).toBeNull();
  });
});

describe('dose and name input', () => {
  it('parses mg, mcg, and thousands separators, and rejects garbage', () => {
    // "500 mcg" is 0.5 mg, not 500 mg. https://www.cdc.gov/mmwr/volumes/71/rr/rr7103a1.htm
    expect(parseDoseMg('500 mcg')).toEqual({ ok: true, mg: 0.5 });
    expect(parseDoseMg('30mg')).toEqual({ ok: true, mg: 30 });
    expect(parseDoseMg('1,000')).toEqual({ ok: true, mg: 1000 });
    expect(parseDoseMg('1,000 mg')).toEqual({ ok: true, mg: 1000 });
    for (const bad of ['0', '-30', 'Infinity', '10/20', '1e12', '1000000000000']) {
      expect(parseDoseMg(bad).ok, bad).toBe(false);
    }
  });

  it('does not calculate a dose from a rejected value', () => {
    const rejected = protocolOf({ fromDrug: 'sertraline', toDrug: 'escitalopram', currentDose: 'Infinity' });
    expect(rejected.protocol).toContain('Dose rejected');
    expect(rejected.protocol).not.toMatch(/\d+\s*mg/);
  });

  it('treats a thousands separator as the full number', () => {
    // 1,000 mg sertraline is not 1 mg. The result is the citalopram maximum, not a 5 mg tablet.
    const result = protocolOf({ fromDrug: 'sertraline', toDrug: 'citalopram', currentDose: '1,000' });
    expect(result.protocol).toMatch(/equivalent dose \(40 mg/);
    expect(result.warnings?.join(' ')).toMatch(/capped/i);
  });

  it('does not read micrograms as milligrams in the gabapentin conversion', () => {
    // 500 mcg is 0.5 mg. Divided by 6 that is far below the smallest Lyrica capsule (25 mg).
    // Lyrica (pregabalin) prescribing information lists capsules starting at 25 mg.
    // The old failure mode treated "500 mcg" as 500 mg and suggested about 83 mg.
    const result = protocolOf({ fromDrug: 'gabapentin', toDrug: 'pregabalin', currentDose: '500 mcg' });
    expect(result.protocol.toLowerCase()).not.toContain('equivalent');
    expect(result.protocol).toMatch(/no suggested dose/i);
    expect(result.protocol).toContain('0.5 mg/day');
    expect(result.protocol).toContain('0.083 mg/day');
    expect(result.warnings?.join(' ')).toMatch(/below the smallest marketed strength/i);
  });

  it('does not round sertraline 0.5 mg up to an escitalopram tablet', () => {
    // 0.5 mg sertraline is 0.1 mg escitalopram on this tool's anchor, below the 5 mg tablet.
    const result = protocolOf({ fromDrug: 'sertraline', toDrug: 'escitalopram', currentDose: '0.5' });
    expect(result.protocol.toLowerCase()).not.toContain('equivalent');
    expect(result.protocol).toMatch(/no suggested dose/i);
  });

  it('caps citalopram at 20 mg for a CYP2C19 poor metabolizer or cimetidine', () => {
    // Celexa labeling: 20 mg/day for CYP2C19 poor metabolizers or cimetidine or another CYP2C19 inhibitor.
    // https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/020822s055lbl.pdf
    const poor = protocolOf({
      fromDrug: 'sertraline',
      toDrug: 'citalopram',
      currentDose: '200',
      patient: { cyp2c19Cap: true, ageYears: 40 },
    });
    expect(poor.protocol).toMatch(/equivalent dose \(20 mg/);
    const fromList = suggestReplacements({
      fromDrug: 'sertraline',
      currentDose: '200',
      duration: '> 8 weeks',
      reason: 'Lack of Efficacy',
      secondaryEffect: 'none',
      patientContext: patient({ age: '40', otherMedications: 'cimetidine 400 mg' }),
    }).find(s => s.drug === 'Citalopram');
    expect(fromList?.protocol.protocol).toMatch(/equivalent dose \(20 mg/);
  });

  it('matches drug names exactly', () => {
    // "Escitalopram 10mg" contains the letters of citalopram and must not resolve to it.
    expect(getDrugProfile('Escitalopram 10mg')?.name).toBe('Escitalopram');
    expect(getDrugProfile('a')).toBeNull();
    expect(getDrugProfile('pram')).toBeNull();
    expect(getDrugProfile(' sertraline ')?.name).toBe('Sertraline');
    const named = getSwitchingProtocol(req({ fromDrug: 'Sertraline 100mg', toDrug: 'escitalopram', currentDose: '100' }));
    expect(named?.fromDrug).toBe('Sertraline 100mg');
    expect(named?.protocol).toMatch(/equivalent dose \(20 mg\)/);
  });

  it('keeps a padded sertraline search inside antidepressants', () => {
    const base = suggestReplacements({
      fromDrug: 'sertraline',
      currentDose: '50',
      duration: '< 4 weeks',
      reason: 'Lack of Efficacy',
      secondaryEffect: 'none',
    }).map(s => s.drug).sort();
    const padded = suggestReplacements({
      fromDrug: ' sertraline ',
      currentDose: '50',
      duration: '< 4 weeks',
      reason: 'Lack of Efficacy',
      secondaryEffect: 'none',
    }).map(s => s.drug).sort();
    expect(padded).toEqual(base);
    expect(padded).not.toContain('Atorvastatin');
  });

  it('rejects the same drug and an undefined request', () => {
    const same = protocolOf({ fromDrug: 'sertraline', toDrug: 'sertraline', currentDose: '100' });
    expect(same.protocol).toMatch(/not a switch/i);
    expect(getSwitchingProtocol(undefined)).toBeNull();
    expect(suggestReplacements({
      fromDrug: undefined as unknown as string,
      currentDose: '50',
      duration: '< 4 weeks',
      reason: 'Lack of Efficacy',
      secondaryEffect: 'none',
    })).toEqual([]);
  });

  it('still suggests alternatives for cost and transition reasons', () => {
    for (const reason of ['Cost / Formulary Issue', 'Transition of Care (e.g., IV to PO/SC)']) {
      const suggestions = suggestReplacements({
        fromDrug: 'sertraline',
        currentDose: '50',
        duration: '< 4 weeks',
        reason,
        secondaryEffect: 'none',
      });
      expect(suggestions.length).toBeGreaterThan(0);
    }
  });

  it('validates age and weight bounds', () => {
    expect(validateAge('')).toBeNull();
    expect(validateAge('0')).toBeNull();
    expect(validateAge('120')).toBeNull();
    expect(validateAge('121')).toMatch(/0 to 120/);
    expect(validateAge('-1')).toMatch(/0 to 120/);
    expect(validateAge('60.5')).toMatch(/0 to 120/);
    expect(parseAgeYears('72')).toBe(72);
    expect(validateWeight('')).toBeNull();
    expect(validateWeight('1')).toBeNull();
    expect(validateWeight('400')).toBeNull();
    expect(validateWeight('0.5')).toMatch(/1 and 400/);
    expect(validateWeight('401')).toMatch(/1 and 400/);
  });
});
