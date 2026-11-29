# SwitchRx

SwitchRx is a therapeutic-switching tool for pharmacists. It suggests same-class alternatives and, where a sourced rule exists, a switching plan. It is decision support for a clinician who will check the result. It does not replace product labeling, a pharmacist reference, or clinical judgment.

**Verify before clinical use. Decision support only; confirm with current labeling and references.**

No patient data belongs in this repository, in tests, or in screenshots. Use synthetic doses and ages only.

## What the switcher will and will not do

- Pairs without a dedicated rule return **No validated switching protocol, consult references.** The tool does not fill that gap with a generic 1–4 week cross-taper. That includes ACE inhibitors, ARBs, beta blockers, sulfonylureas, metformin to a GLP-1 agonist, lithium to valproate, and anticoagulant directions other than warfarin to a DOAC.
- Warfarin to apixaban, rivaroxaban, or dabigatran follows the FDA conversion section for that product (INR below 2.0, below 3.0 in adults, and below 2.0, respectively). The warfarin milligram dose is not converted into a DOAC dose. DOAC to warfarin and DOAC to DOAC are left as “consult references” because the labels differ (parenteral overlap, creatinine clearance, and next-dose timing) and are not collapsed into one template.
- A switch to or from an MAOI is a washout of at least 14 days, for every reason, with no overlap. Stopping fluoxetine before an MAOI is at least 5 weeks (Prozac labeling).
- Converted doses are rounded to a dose that can be made from marketed strengths and are capped at the labeled maximum. A capped dose is flagged on the suggestion card. Citalopram is capped at 20 mg/day when age is greater than 60 or hepatic impairment is selected (Celexa labeling). Age 60 itself keeps the 40 mg ceiling.
- Opioid rotation was removed. CDC morphine-milligram-equivalent factors are for overdose-risk tallying, not for converting one opioid to another.

## Sources used for the rules in this version

- ELIQUIS (apixaban), converting from warfarin: INR below 2.0. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=41a133ef-e461-48ad-8221-b735bdd0ec25
- XARELTO (rivaroxaban), section 2.3: adults, INR below 3.0 (pediatric threshold on the label is below 2.5 and is not applied here). https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=10db92f9-2300-4a80-836b-673e1ae91610
- PRADAXA (dabigatran), section 2.6: INR below 2.0. https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/022512s049lbl.pdf
- Nardil (phenelzine): at least 14 days. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=513a41d0-37d4-4355-8a6d-a2c643bce6fa
- Fluvoxamine: 14 days to or from an MAOI. https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/021519s026lbl.pdf
- Prozac (fluoxetine): at least 5 weeks after stopping fluoxetine before an MAOI; at least 14 days after stopping an MAOI before fluoxetine.
- Celexa (citalopram): maximum 40 mg/day, or 20 mg/day if older than 60 years or hepatic impairment. https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/020822s055lbl.pdf
- Lexapro (escitalopram): maximum 20 mg/day. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=13bb8267-1cab-43e5-acae-55a4d957630a
- Cymbalta (duloxetine): maximum 120 mg/day. https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/021427s055s057lbl.pdf
- Fetzima (levomilnacipran): maximum 120 mg/day. https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/204168s012lbl.pdf
- Livalo (pitavastatin): maximum 4 mg/day. https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/022363s022lbl.pdf
- Zocor (simvastatin): 80 mg restricted to patients already taking 80 mg long term. https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/019766Orig1s103lbl.pdf
- Pravastatin: maximum 80 mg/day. https://dailymed.nlm.nih.gov/dailymed/fda/fdaDrugXsl.cfm?setid=46fdf929-c961-4dd9-8865-8eb4adaa259a&type=display
- 2018 AHA/ACC cholesterol guideline (statin intensity table): https://www.ahajournals.org/doi/full/10.1161/CIR.0000000000000625
- CDC 2022 opioid guideline (why MME factors are not used as conversion ratios): https://www.cdc.gov/mmwr/volumes/71/rr/rr7103a1.htm

Equivalence ratios already in the tool (statins, SSRIs, SNRIs, antipsychotics, gabapentin to pregabalin) were kept. The ceilings and the rounding are new. A ratio is not a labeled dose.

## Run locally

Requirements: Node.js 20 or newer.

1. Install dependencies: `npm ci`
2. Copy `.env.example` to `.env.local` and set:
   - `GEMINI_API_KEY` — server-side Gemini key. Do not use a `NEXT_PUBLIC_` prefix.
   - `COPILOT_ACCESS_CODE` — server-side access code for Infusion Copilot and the AI routes. There is no default. Do not commit a real code.
3. Start the app: `npm run dev`

The AI routes (`/api/ai/stream`, `/api/ai/classify`) refuse requests until the access code is set. The browser sends a prompt id; the server chooses the system prompt. Both routes are rate limited and require the HttpOnly session cookie issued by `POST /api/auth/gate`.

## Checks

- `npm test`
- `npx tsc --noEmit`
- `npm run build`

`lib/clinical-logic.test.ts` is the golden suite for the switching rules. Each expected ceiling or washout cites the source above in a comment.
