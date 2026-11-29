"use client";
import { useState } from 'react';
import { suggestReplacements, ReplacementSuggestion } from '@/lib/clinical-logic';
import { totalDailyDoseMg, validateAge, validateWeight } from '@/lib/clinical-input';
import { getDrugProfile, DrugProfile, drugClasses } from '@/lib/drug-db';

// Biologic drug classes are intentionally excluded from the switching protocols UI.
const BIOLOGIC_CLASSES = [
  'Biologics (TNF inhibitors)',
  'Biologics (IL inhibitors)',
  'Biologics (Integrin/Other)',
] as const;
const BIOLOGIC_DRUGS = new Set(
  BIOLOGIC_CLASSES.flatMap(c => drugClasses[c as keyof typeof drugClasses] ?? [])
);
const visibleDrugClasses = Object.fromEntries(
  Object.entries(drugClasses).filter(([cls]) => !BIOLOGIC_CLASSES.includes(cls as typeof BIOLOGIC_CLASSES[number]))
) as typeof drugClasses;
import { monographs } from '@/lib/drug-monographs';
import { ArrowRight, ArrowRightLeft, AlertTriangle, CheckCircle2, BookOpen, Activity, ShieldAlert, Info, X, Search, ChevronDown, ChevronUp, Loader2, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@/components/ui/Button';
import { Segmented } from '@/components/ui/Segmented';
import { SectionCard } from '@/components/ui/SectionCard';
import { fieldClass, labelClass } from '@/components/ui/styles';

const SETUP_SECTIONS = [
  { value: 'therapy', label: 'Current Therapy' },
  { value: 'patient', label: 'Patient Context' },
] as const;

const VIEWS = [
  {
    value: 'setup',
    label: (
      <span className="inline-flex items-center gap-2">
        <Activity size={16} aria-hidden="true" />
        Setup
      </span>
    ),
  },
  {
    value: 'suggestions',
    label: (
      <span className="inline-flex items-center gap-2">
        <Sparkles size={16} aria-hidden="true" />
        Suggestions
      </span>
    ),
  },
] as const;

export function SwitchingProtocols() {
  const [fromDrug, setFromDrug] = useState('');
  const [currentDose, setCurrentDose] = useState('');
  const [dosesPerDay, setDosesPerDay] = useState('1');
  const [venlafaxineFormulation, setVenlafaxineFormulation] = useState<'er' | 'ir'>('er');
  const [pregabalinIndication, setPregabalinIndication] = useState<'unspecified' | 'diabetic-neuropathy' | 'fibromyalgia' | 'other'>('unspecified');
  const [duration, setDuration] = useState('< 4 weeks');
  const [reason, setReason] = useState('Lack of Efficacy');
  const [secondaryEffect, setSecondaryEffect] = useState('none');
  
  // Patient Context State
  const [age, setAge] = useState('');
  const [weight, setWeight] = useState('');
  const [renalFunction, setRenalFunction] = useState('Normal');
  const [hepaticFunction, setHepaticFunction] = useState('Normal');
  const [comorbidities, setComorbidities] = useState('');
  const [infectionHistory, setInfectionHistory] = useState('No');
  const [otherMedications, setOtherMedications] = useState('');
  const [cyp2d6Status, setCyp2d6Status] = useState('Unknown');
  const [cyp2c19Status, setCyp2c19Status] = useState<'Unknown' | 'Poor' | 'Inhibitor'>('Unknown');

  const [suggestions, setSuggestions] = useState<ReplacementSuggestion[] | null>(null);
  const [showMonographFor, setShowMonographFor] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);

  const [mainTab, setMainTab] = useState<'setup' | 'suggestions'>('setup');
  const [subTab, setSubTab] = useState<'therapy' | 'patient'>('therapy');

  const ageError = validateAge(age);
  const weightError = validateWeight(weight);

  const handleSearch = async () => {
    if (!fromDrug || ageError || weightError) return;
    
    setSuggestions(null);
    setIsSearching(true);

    await new Promise(resolve => setTimeout(resolve, 600));

    const strength = Number(currentDose);
    const perDay = Number(dosesPerDay);
    const daily = totalDailyDoseMg(strength, perDay);
    const results = suggestReplacements({
      fromDrug,
      currentDose: daily == null ? currentDose : String(daily),
      duration,
      reason,
      secondaryEffect,
      indication: '',
      patientContext: {
        age,
        weight,
        renalFunction,
        hepaticFunction,
        comorbidities,
        infectionHistory,
        otherMedications,
        cyp2d6Status,
        cyp2c19Status,
        venlafaxineFormulation,
        pregabalinIndication,
      }
    });
    setSuggestions(results);
    setIsSearching(false);
    setMainTab('suggestions');
  };

  const reasons = [
    "Lack of Efficacy",
    "Primary Non-response",
    "Secondary Loss of Response",
    "Adverse Effect: Sexual Dysfunction (Libido/Anorgasmia)",
    "Adverse Effect: Weight Gain",
    "Adverse Effect: Metabolic Changes (Lipids/Glucose)",
    "Adverse Effect: Sedation / Fatigue",
    "Adverse Effect: Insomnia",
    "Adverse Effect: GI Upset",
    "Adverse Effect: Anticholinergic (Dry Mouth/Constipation)",
    "Adverse Effect: CNS / EPS (Tremor/Akathisia)",
    "Adverse Effect: Injection Site Reaction",
    "Adverse Effect: Infection Risk",
    "Transition of Care (e.g., IV to PO/SC)",
    "Cost / Formulary Issue"
  ];

  const durations = [
    "< 4 weeks",
    "4-8 weeks",
    "> 8 weeks"
  ];

  const getSortedDrugs = (drugs: string[]) => {
    return [...drugs].sort((a, b) => {
      const nameA = getDrugProfile(a)?.name || a;
      const nameB = getDrugProfile(b)?.name || b;
      return nameA.localeCompare(nameB);
    });
  };

  const filteredSuggestions = suggestions
    ?.filter(s => !BIOLOGIC_DRUGS.has(s.drug.toLowerCase()))
    .slice(0, 3);

  return (
    <div className="w-full max-w-5xl mx-auto">
      <div className="mb-6 rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 py-3 text-sm text-amber-100" role="note">
        Verify before clinical use. Decision support only; confirm with current labeling and references.
      </div>
      {/* View and section switches */}
      <div className="flex flex-col items-center gap-3 mb-8">
        {mainTab === 'setup' && (
          <Segmented options={SETUP_SECTIONS} value={subTab} onChange={setSubTab} ariaLabel="Setup section" />
        )}
        <Segmented options={VIEWS} value={mainTab} onChange={setMainTab} ariaLabel="View" />
      </div>

      {/* Content Area */}
      <div className="glass-card p-6 md:p-8 relative z-10 w-full max-w-[100%]">
        <AnimatePresence mode="wait">
          {mainTab === 'setup' ? (
            <motion.div
              key="setup"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              {subTab === 'therapy' ? (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    {/* Left Side: Current Therapy */}
                    <SectionCard icon={Activity} title="Current Therapy">
                    <div className="space-y-5">
                      
                      <div>
                        <label className={labelClass} htmlFor="current-medication">Current Medication</label>
                        <div className="relative">
                          <select 
                            id="current-medication" value={fromDrug}
                            onChange={(e) => {
                              setFromDrug(e.target.value);
                              setCurrentDose('');
                            }}
                            className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                            suppressHydrationWarning
                          >
                            <option className="bg-[#121212] text-white" value="">Select a medication...</option>
                            {Object.entries(visibleDrugClasses).map(([className, drugs]) => (
                              <optgroup className="bg-[#121212] text-white" key={className} label={className}>
                                {getSortedDrugs(drugs).map(drug => {
                                  const profile = getDrugProfile(drug);
                                  const brandStr = profile?.brandNames && profile.brandNames.length > 0 ? ` (${profile.brandNames.join(', ')})` : '';
                                  return <option className="bg-[#121212] text-white" key={drug} value={drug}>{profile?.name || drug}{brandStr}</option>;
                                })}
                              </optgroup>
                            ))}
                          </select>
                          <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className={labelClass} htmlFor="current-dose">Current Dose</label>
                          <div className="relative">
                            <select 
                              id="current-dose" value={currentDose}
                              onChange={(e) => setCurrentDose(e.target.value)}
                              disabled={!fromDrug}
                              className={`${fieldClass} appearance-none pr-10 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`}
                              suppressHydrationWarning
                            >
                              <option className="bg-[#121212] text-white" value="">{fromDrug ? "Select dose..." : "Select drug first"}</option>
                              {fromDrug && getDrugProfile(fromDrug)?.availableDoses?.map(dose => (
                                <option className="bg-[#121212] text-white" key={dose} value={dose}>{dose} mg</option>
                              ))}
                            </select>
                            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          </div>
                          {currentDose && (
                            <p className="mt-1.5 text-[13px] text-slate-400">
                              Conversion uses {Number(currentDose) * Number(dosesPerDay)} mg/day ({currentDose} mg × {dosesPerDay} per day).
                            </p>
                          )}
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="doses-per-day">Doses per day</label>
                          <div className="relative">
                            <select
                              id="doses-per-day"
                              value={dosesPerDay}
                              onChange={(e) => setDosesPerDay(e.target.value)}
                              className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                              suppressHydrationWarning
                            >
                              <option className="bg-[#121212] text-white" value="1">Once daily (total daily dose)</option>
                              <option className="bg-[#121212] text-white" value="2">Twice daily</option>
                              <option className="bg-[#121212] text-white" value="3">Three times daily</option>
                              <option className="bg-[#121212] text-white" value="4">Four times daily</option>
                            </select>
                            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          </div>
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="duration">Duration</label>
                          <div className="relative">
                            <select 
                              id="duration" value={duration}
                              onChange={(e) => setDuration(e.target.value)}
                              className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                              suppressHydrationWarning
                            >
                              {durations.map(d => <option className="bg-[#121212] text-white" key={d} value={d}>{d}</option>)}
                            </select>
                            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className={labelClass} htmlFor="venlafaxine-formulation">Venlafaxine formulation</label>
                        <p className="mb-1.5 text-[12px] text-slate-500">Used when venlafaxine is the target. Extended release is capped at 225 mg/day. Immediate release is capped at 375 mg/day.</p>
                        <div className="relative">
                          <select
                            id="venlafaxine-formulation"
                            value={venlafaxineFormulation}
                            onChange={(e) => setVenlafaxineFormulation(e.target.value === 'ir' ? 'ir' : 'er')}
                            className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                            suppressHydrationWarning
                          >
                            <option className="bg-[#121212] text-white" value="er">Extended release (max 225 mg/day)</option>
                            <option className="bg-[#121212] text-white" value="ir">Immediate release (max 375 mg/day)</option>
                          </select>
                          <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        </div>
                      </div>
                      <div>
                        <label className={labelClass} htmlFor="pregabalin-indication">Pregabalin indication</label>
                        <p className="mb-1.5 text-[12px] text-slate-500">Lyrica daily maximum: 300 mg diabetic neuropathy, 450 mg fibromyalgia, 600 mg otherwise.</p>
                        <div className="relative">
                          <select
                            id="pregabalin-indication"
                            value={pregabalinIndication}
                            onChange={(e) => setPregabalinIndication(e.target.value as typeof pregabalinIndication)}
                            className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                            suppressHydrationWarning
                          >
                            <option className="bg-[#121212] text-white" value="unspecified">Not selected (600 mg/day ceiling)</option>
                            <option className="bg-[#121212] text-white" value="diabetic-neuropathy">Diabetic neuropathy (300 mg/day)</option>
                            <option className="bg-[#121212] text-white" value="fibromyalgia">Fibromyalgia (450 mg/day)</option>
                            <option className="bg-[#121212] text-white" value="other">Other indication (600 mg/day)</option>
                          </select>
                          <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        </div>
                      </div>

                    </div>
                    </SectionCard>

                    {/* Right Side: Switch To */}
                    <SectionCard icon={ArrowRight} title="Switching Parameters">
                    <div className="space-y-5">

                      <div>
                        <label className={labelClass} htmlFor="reason">Primary Reason for Switch</label>
                        <div className="relative">
                          <select 
                            id="reason" value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                            suppressHydrationWarning
                          >
                            {reasons.map(r => <option className="bg-[#121212] text-white" key={r} value={r}>{r}</option>)}
                          </select>
                          <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        </div>
                      </div>
                    </div>
                    </SectionCard>
                  </div>
                  
                  <div className="mt-8 pt-6 border-t border-white/5 flex justify-end">
                    <Button variant="primary" onClick={handleSearch} disabled={!fromDrug || isSearching || !!ageError || !!weightError}>
                      {isSearching ? (
                        <>
                          <Loader2 size={18} className="animate-spin" />
                          Analyzing Protocols...
                        </>
                      ) : (
                        <>
                          <Search size={18} />
                          Find Switching Protocols
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  <SectionCard icon={Info} title="Patient Context (Optional)">
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                    <div>
                      <label className={labelClass} htmlFor="age">Age (yrs)</label>
                        <input 
                        type="number" 
                        id="age" value={age} 
                        onChange={(e) => setAge(e.target.value)} 
                        placeholder="e.g. 45"
                        min={0}
                        max={120}
                        aria-invalid={ageError ? true : undefined}
                        aria-describedby={ageError ? 'age-error' : undefined}
                        className={fieldClass}
                        suppressHydrationWarning
                      />
                      {ageError && (
                        <p id="age-error" role="alert" className="mt-1.5 text-[13px] text-amber-300">{ageError}</p>
                      )}
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="weight">Weight (kg)</label>
                      <input 
                        type="number" 
                        id="weight" value={weight} 
                        onChange={(e) => setWeight(e.target.value)} 
                        placeholder="e.g. 70"
                        min={1}
                        max={400}
                        aria-invalid={weightError ? true : undefined}
                        aria-describedby={weightError ? 'weight-error' : undefined}
                        className={fieldClass}
                        suppressHydrationWarning
                      />
                      {weightError && (
                        <p id="weight-error" role="alert" className="mt-1.5 text-[13px] text-amber-300">{weightError}</p>
                      )}
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="renal-function">Renal Function</label>
                      <div className="relative">
                        <select 
                          id="renal-function" value={renalFunction} 
                          onChange={(e) => setRenalFunction(e.target.value)}
                          className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                          suppressHydrationWarning
                        >
                          <option className="bg-[#121212] text-white" value="Normal">Normal</option>
                          <option className="bg-[#121212] text-white" value="Mild Impairment">Mild Impairment</option>
                          <option className="bg-[#121212] text-white" value="Moderate Impairment">Moderate Impairment</option>
                          <option className="bg-[#121212] text-white" value="Severe Impairment">Severe Impairment</option>
                          <option className="bg-[#121212] text-white" value="ESRD/Dialysis">ESRD / Dialysis</option>
                        </select>
                        <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      </div>
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="hepatic-function">Hepatic Function</label>
                      <div className="relative">
                        <select 
                          id="hepatic-function" value={hepaticFunction} 
                          onChange={(e) => setHepaticFunction(e.target.value)}
                          className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                          suppressHydrationWarning
                        >
                          <option className="bg-[#121212] text-white" value="Normal">Normal</option>
                          <option className="bg-[#121212] text-white" value="Mild Impairment">Mild Impairment (Child-Pugh A)</option>
                          <option className="bg-[#121212] text-white" value="Moderate Impairment">Moderate Impairment (Child-Pugh B)</option>
                          <option className="bg-[#121212] text-white" value="Severe Impairment">Severe Impairment (Child-Pugh C)</option>
                        </select>
                        <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      </div>
                    </div>
                    <div className="lg:col-span-2">
                      <label className={labelClass} htmlFor="comorbidities">Comorbidities</label>
                      <input 
                        type="text" 
                        id="comorbidities" value={comorbidities} 
                        onChange={(e) => setComorbidities(e.target.value)} 
                        placeholder="e.g. Diabetes, Hypertension"
                        className={fieldClass}
                        suppressHydrationWarning
                      />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="infection-history">History of Severe Infections</label>
                      <div className="relative">
                        <select 
                          id="infection-history" value={infectionHistory} 
                          onChange={(e) => setInfectionHistory(e.target.value)}
                          className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                          suppressHydrationWarning
                        >
                          <option className="bg-[#121212] text-white" value="No">No</option>
                          <option className="bg-[#121212] text-white" value="Yes">Yes</option>
                        </select>
                        <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      </div>
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="other-medications">Other Current Medications</label>
                      <input 
                        type="text" 
                        id="other-medications" value={otherMedications} 
                        onChange={(e) => setOtherMedications(e.target.value)} 
                        placeholder="e.g. Lisinopril, Metformin"
                        className={fieldClass}
                        suppressHydrationWarning
                      />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="cyp2d6-status">CYP2D6 Status</label>
                      <div className="relative">
                        <select 
                          id="cyp2d6-status" value={cyp2d6Status} 
                          onChange={(e) => setCyp2d6Status(e.target.value)}
                          className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                          suppressHydrationWarning
                        >
                          <option className="bg-[#121212] text-white" value="Unknown">Unknown</option>
                          <option className="bg-[#121212] text-white" value="Poor">Poor Metabolizer</option>
                          <option className="bg-[#121212] text-white" value="Intermediate">Intermediate Metabolizer</option>
                          <option className="bg-[#121212] text-white" value="Normal">Normal Metabolizer</option>
                          <option className="bg-[#121212] text-white" value="Ultrarapid">Ultrarapid Metabolizer</option>
                        </select>
                        <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      </div>
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="cyp2c19-status">CYP2C19</label>
                      <p className="mb-1.5 text-[12px] text-slate-500">Celexa is capped at 20 mg/day for a poor metabolizer or a CYP2C19 inhibitor such as cimetidine. Cimetidine in other medications is also detected.</p>
                      <div className="relative">
                        <select
                          id="cyp2c19-status"
                          value={cyp2c19Status}
                          onChange={(e) => setCyp2c19Status(e.target.value as typeof cyp2c19Status)}
                          className={`${fieldClass} appearance-none pr-10 cursor-pointer`}
                          suppressHydrationWarning
                        >
                          <option className="bg-[#121212] text-white" value="Unknown">Unknown</option>
                          <option className="bg-[#121212] text-white" value="Poor">Poor metabolizer</option>
                          <option className="bg-[#121212] text-white" value="Inhibitor">Taking a CYP2C19 inhibitor</option>
                        </select>
                        <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      </div>
                    </div>
                  </div>
                  </SectionCard>
                  
                  <div className="mt-8 pt-6 border-t border-white/5 flex justify-end">
                    <Button variant="primary" onClick={handleSearch} disabled={!fromDrug || isSearching || !!ageError || !!weightError}>
                      {isSearching ? (
                        <>
                          <Loader2 size={18} className="animate-spin" />
                          Analyzing Protocols...
                        </>
                      ) : (
                        <>
                          <Search size={18} />
                          Find Switching Protocols
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="suggestions"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              {!suggestions ? (
                <div className="text-center py-12 text-slate-400">
                  <Sparkles size={48} className="mx-auto mb-4 opacity-20" />
                  <p>Configure therapy and patient context to see suggestions.</p>
                  <button onClick={() => setMainTab('setup')} className="mt-4 text-blue-400 hover:text-blue-300">Go to Setup</button>
                </div>
              ) : suggestions.length === 0 ? (
                <div className="text-center py-12 text-slate-400">
                  <AlertTriangle size={48} className="mx-auto mb-4 opacity-20" />
                  <p>No suitable replacements found for this specific scenario.</p>
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="flex items-center justify-between mb-6">
                    <h3 className="text-xl font-semibold text-white">Suggested Replacements</h3>
                  </div>

                  <div className="grid gap-4">
                    {filteredSuggestions?.map((suggestion, index) => {
                      const profile = getDrugProfile(suggestion.drug);

                      return (
                        <div key={suggestion.drug} className="bg-white/5 border border-white/10 rounded-2xl p-6 hover:bg-white/10 transition-colors">
                          {suggestion.warnings && suggestion.warnings.length > 0 && (
                            <div role="alert" className="mb-4 rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 py-3 text-sm text-amber-100">
                              <div className="mb-1 flex items-center gap-2 font-medium text-amber-200">
                                <AlertTriangle size={16} aria-hidden="true" />
                                Safety alerts
                              </div>
                              <ul className="list-disc space-y-1 pl-5">
                                {suggestion.warnings.map((warning) => (
                                  <li key={warning}>{warning}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          <div className="flex justify-between items-start mb-4">
                            <div>
                              <div className="flex items-center gap-3 mb-1">
                                <h4 className="text-lg font-bold text-white capitalize">{suggestion.drug}</h4>
                                {index === 0 && (
                                  <span className="bg-emerald-500/20 text-emerald-400 text-[10px] uppercase tracking-wider font-bold px-2 py-1 rounded-full border border-emerald-500/20">
                                    Top Match
                                  </span>
                                )}
                              </div>
                              <div className="text-sm text-slate-400">
                                <div>{profile?.brandNames?.join(', ')}</div>
                                {profile?.biosimilars && profile.biosimilars.length > 0 && (
                                  <div className="text-xs text-slate-500 mt-1">
                                    (Biosimilars: {profile.biosimilars.join(', ')})
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-2xl font-bold text-blue-400">{suggestion.score}</div>
                              <div className="text-[10px] text-slate-500 uppercase tracking-wider">Match Score</div>
                            </div>
                          </div>

                          <div className="grid md:grid-cols-2 gap-6 mt-6">
                            <div>
                              <h5 className="text-[12px] font-medium text-slate-500 uppercase tracking-wider mb-3 flex items-center gap-2">
                                <CheckCircle2 size={14} className="text-emerald-400" />
                                Rationale
                              </h5>
                              <ul className="space-y-2">
                                {suggestion.rationale.map((r, i) => (
                                  <li key={i} className="text-sm text-slate-300 flex items-start gap-2">
                                    <span className="text-emerald-500 mt-1">•</span>
                                    <span>{r}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                            
                            <div>
                              <h5 className="text-[12px] font-medium text-slate-500 uppercase tracking-wider mb-3 flex items-center gap-2">
                                <ShieldAlert size={14} className="text-amber-400" />
                                Side Effect Profile
                              </h5>
                              <div className="grid grid-cols-2 gap-2">
                                {profile && Object.entries({
                                  'Weight Gain': profile.weightGain,
                                  'Sedation': profile.sedation,
                                  'Sexual Dys.': profile.sexualDysfunction,
                                  'GI Upset': profile.giUpset
                                }).map(([key, value]) => (
                                  <div key={key} className="bg-black/20 rounded-lg p-2 flex justify-between items-center border border-white/5">
                                    <span className="text-[11px] text-slate-400">{key}</span>
                                    <span className={`text-[11px] font-medium ${
                                      value === 'High' ? 'text-rose-400' : 
                                      value === 'Moderate' ? 'text-amber-400' : 
                                      'text-emerald-400'
                                    }`}>{value}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>

                          {suggestion.protocol?.references && suggestion.protocol.references.length > 0 && (
                            <div className="mt-6">
                              <h5 className="text-[12px] font-medium text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-2">
                                <BookOpen size={14} className="text-slate-400" />
                                Sources
                              </h5>
                              <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">
                                {suggestion.protocol.references.map((source) => (
                                  <li key={source}>{source}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          <div className="mt-6 pt-4 border-t border-white/5 flex justify-between items-center">
                            <button 
                              onClick={() => setShowMonographFor(showMonographFor === suggestion.drug ? null : suggestion.drug)}
                              className="text-[13px] text-blue-400 hover:text-blue-300 font-medium flex items-center gap-1 transition-colors"
                            >
                              <BookOpen size={14} />
                              {showMonographFor === suggestion.drug ? 'Hide Protocol Details' : 'View Protocol Details'}
                            </button>
                          </div>

                          {showMonographFor === suggestion.drug && (
                            <motion.div 
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              className="mt-4 bg-black/30 rounded-xl p-5 border border-white/5 text-sm text-slate-300 space-y-6"
                            >
                              {suggestion.protocol && (
                                <div>
                                  <h6 className="font-medium text-white mb-3 flex items-center gap-2">
                                    <ArrowRightLeft size={16} className="text-blue-400" />
                                    Step-wise Switching Protocol
                                  </h6>
                                  <div className="bg-blue-500/10 border border-blue-500/20 rounded-lg p-4 text-blue-100 whitespace-pre-wrap leading-relaxed">
                                    {suggestion.protocol.protocol}
                                  </div>
                                </div>
                              )}
                              
                              {suggestion.protocol && suggestion.protocol.monitoring && suggestion.protocol.monitoring.length > 0 && (
                                <div>
                                  <h6 className="font-medium text-white mb-2 flex items-center gap-2">
                                    <Activity size={16} className="text-emerald-400" />
                                    Monitoring Parameters
                                  </h6>
                                  <ul className="list-disc pl-5 space-y-1">
                                    {suggestion.protocol.monitoring.map((m, i) => (
                                      <li key={i}>{m}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {monographs[suggestion.drug.toLowerCase()] && (
                                <div className="pt-4 border-t border-white/10 space-y-4">
                                  <div>
                                    <h6 className="font-medium text-white mb-1">Mechanism of Action</h6>
                                    <p className="leading-relaxed">{monographs[suggestion.drug.toLowerCase()].mechanismOfAction}</p>
                                  </div>
                                  <div>
                                    <h6 className="font-medium text-white mb-1">Contraindications</h6>
                                    <ul className="list-disc pl-4 space-y-1">
                                      {monographs[suggestion.drug.toLowerCase()].contraindications.map((c, i) => (
                                        <li key={i}>{c}</li>
                                      ))}
                                    </ul>
                                  </div>
                                  <div>
                                    <h6 className="font-medium text-white mb-1">Side Effects Management</h6>
                                    <ul className="list-disc pl-4 space-y-1">
                                      {monographs[suggestion.drug.toLowerCase()].sideEffectsManagement.map((se, i) => (
                                        <li key={i}><span className="text-amber-400">{se.effect}:</span> {se.management}</li>
                                      ))}
                                    </ul>
                                  </div>
                                </div>
                              )}
                            </motion.div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
