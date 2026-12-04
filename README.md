# SwitchRx

SwitchRx is a therapeutic-switching tool for pharmacists. It suggests same-class alternatives and, where a sourced rule exists, a switching plan. It is decision support for a clinician who will check the result. It does not replace product labeling, a pharmacist reference, or clinical judgment.

**Verify before clinical use. Decision support only; confirm with current labeling and references.**

No patient data belongs in this repository, in tests, or in screenshots. Use synthetic doses and ages only.

## What the switcher will and will not do

- Pairs without a dedicated rule return **No validated switching protocol, consult references.** The tool does not fill that gap with a generic 1–4 week cross-taper. That includes ACE inhibitors, ARBs, beta blockers, sulfonylureas, metformin to a GLP-1 agonist, lithium to valproate, and DOAC-to-DOAC switches.
- Warfarin to apixaban, rivaroxaban, or dabigatran follows the FDA conversion section for that product (INR below 2.0, below 3.0 in adults, and below 2.0, respectively). The warfarin milligram dose is not converted into a DOAC dose. DOAC to warfarin quotes each label's switching-to-warfarin section (parenteral overlap for apixaban and rivaroxaban; creatinine-clearance timing for dabigatran) and does not calculate a warfarin dose. Sentences marked "Clinical guidance, not label text" are this tool's wording, not a quotation.
- A switch to or from an MAOI is a washout of at least 14 days, for every reason, with no overlap. Stopping fluoxetine before an MAOI is at least 5 weeks (Prozac labeling).
- The dose field is a strength. Doses per day multiply it into the total daily dose used for conversion. A calculated dose below the smallest marketed strength is not given a number and is not called an equivalent dose. Rounding up to a higher strength is labeled "adjusted up to nearest strength," not an equivalent dose. Citalopram is capped at 20 mg/day when age is greater than 60, hepatic impairment is selected, the person is a CYP2C19 poor metabolizer, or a CYP2C19 inhibitor such as cimetidine is noted (Celexa labeling). Age 60 itself keeps the 40 mg ceiling. Pregabalin uses the Lyrica indication maximum (300 mg/day diabetic neuropathy, 450 mg/day fibromyalgia, 600 mg/day otherwise). Venlafaxine uses 225 mg/day for extended release and 375 mg/day for immediate release. The desvenlafaxine 100 mg ceiling is clinical guidance in this tool, not a labeled maximum.
- Citalopram, duloxetine, desvenlafaxine, and levomilnacipran dose anchors are marked unverified on the card. Ziprasidone (30 mg) and paliperidone (2.1 mg) per 1 mg risperidone follow Leucht 2020. Other statin, SSRI, and antipsychotic anchors are regression locks on this tool's table, not independently cited equivalences.
- Opioid rotation was removed. CDC morphine-milligram-equivalent factors are for overdose-risk tallying, not for converting one opioid to another.

## Sources used for the rules in this version

- ELIQUIS (apixaban), converting from or to warfarin. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=41a133ef-e461-48ad-8221-b735bdd0ec25
- XARELTO (rivaroxaban), section 2.3, including switching to warfarin for adults. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=10db92f9-2300-4a80-836b-673e1ae91610
- PRADAXA (dabigatran), section 2.6, including the creatinine-clearance timing when converting to warfarin. https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/022512s049lbl.pdf
- Nardil (phenelzine): at least 14 days. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=513a41d0-37d4-4355-8a6d-a2c643bce6fa
- Fluvoxamine: 14 days to or from an MAOI. https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/021519s026lbl.pdf
- Prozac (fluoxetine): at least 5 weeks after stopping fluoxetine before an MAOI; at least 14 days after stopping an MAOI before fluoxetine.
- Celexa (citalopram): maximum 40 mg/day, or 20 mg/day if older than 60 years, hepatic impairment, a CYP2C19 poor metabolizer, or cimetidine or another CYP2C19 inhibitor. https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/020822s055lbl.pdf
- Lexapro (escitalopram): maximum 20 mg/day. https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=13bb8267-1cab-43e5-acae-55a4d957630a
- Cymbalta (duloxetine): maximum 120 mg/day. https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/021427s055s057lbl.pdf
- Fetzima (levomilnacipran): maximum 120 mg/day. https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/204168s012lbl.pdf
- Livalo (pitavastatin): maximum 4 mg/day. https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/022363s022lbl.pdf
- Zocor (simvastatin): 80 mg restricted to patients already taking 80 mg long term. https://www.accessdata.fda.gov/drugsatfda_docs/label/2023/019766Orig1s103lbl.pdf
- Pravastatin: maximum 80 mg/day. https://dailymed.nlm.nih.gov/dailymed/fda/fdaDrugXsl.cfm?setid=46fdf929-c961-4dd9-8865-8eb4adaa259a&type=display
- 2018 AHA/ACC cholesterol guideline (statin intensity, not a per-milligram equivalence for every pair in the tool): https://www.ahajournals.org/doi/full/10.1161/CIR.0000000000000625
- Leucht 2020 antipsychotic dose-response meta-analysis (ziprasidone and paliperidone factors used here): https://psychiatryonline.org/doi/full/10.1176/appi.ajp.2019.19010034
- CDC 2022 opioid guideline (why MME factors are not used as conversion ratios): https://www.cdc.gov/mmwr/volumes/71/rr/rr7103a1.htm

Golden tests that only restate the tool's statin or SSRI anchors are labeled regression-only in the test file. They do not each cite a separate published equivalence. Label maxima, washouts, the Leucht factors above, and the anticoagulant sections do cite a source in the test comment.

## Run locally

Requirements: Node.js 20 or newer.

1. Install dependencies: `npm ci`
2. Copy `.env.example` to `.env.local` and set:
   - `GEMINI_API_KEY` — server-side Gemini key. Do not use a `NEXT_PUBLIC_` prefix.
   - `COPILOT_ACCESS_CODE` — server-side access code for Infusion Copilot, the AI routes, and `/api/sources/resolve`. At least 16 characters. There is no default. Do not commit a real code.
3. Start the app: `npm run dev`

The AI routes (`/api/ai/stream`, `/api/ai/classify`) and `/api/sources/resolve` refuse requests until an access code of at least 3 characters is set. The browser sends a prompt id; the server chooses the system prompt. Those routes check the HttpOnly session cookie first, then rate limit. The Copilot gate limits password attempts before the compare, keyed by Vercel's `x-vercel-forwarded-for` address. A caller-supplied `x-forwarded-for` value is ignored. Counters live in process memory. On serverless hosting each instance has its own map, so one shared limit would need a shared store. None is included here.

## Checks

- `npm test`
- `npx tsc --noEmit`
- `npm run build`

`lib/clinical-logic.test.ts` covers the switching rules. Comments cite a source for label maxima, washouts, anticoagulant sections, and the Leucht 2020 factors. Statin and SSRI ratio checks that only lock this tool's own anchors are marked regression-only.
