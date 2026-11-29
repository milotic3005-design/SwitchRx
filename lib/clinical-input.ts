/**
 * Boundary checks for switching inputs.
 * Doses are interpreted as mg/day. Microgram amounts are converted, never read as milligrams.
 */

export type DoseParse =
  | { ok: true; mg: number }
  | { ok: false; error: string };

const DOSE_RE = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(mg|mcg|µg|ug)?$/i;

/** Above this, a "dose" is not a plausible daily milligram amount for the drugs this tool converts. */
const MAX_PLAUSIBLE_MG = 100_000;

/**
 * Parse a dose string into milligrams.
 * Accepts "30", "30mg", "1,000", "500 mcg".
 * Rejects blank-as-a-number, zero, negatives, Infinity, scientific notation, and slash-separated text.
 * An empty string is not a parsed dose; callers treat that as "no dose entered".
 */
export function parseDoseMg(input: unknown): DoseParse {
  if (typeof input !== 'string') {
    return { ok: false, error: 'Dose must be a finite number greater than 0.' };
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, error: 'Dose must be a finite number greater than 0.' };
  }
  const match = DOSE_RE.exec(trimmed);
  if (!match) {
    return { ok: false, error: 'Dose must be a finite number greater than 0, in mg or mcg.' };
  }
  const whole = match[1].replace(/,/g, '');
  const fraction = match[2] ? `.${match[2]}` : '';
  const value = Number(whole + fraction);
  if (!Number.isFinite(value) || value <= 0) {
    return { ok: false, error: 'Dose must be a finite number greater than 0.' };
  }
  const unit = (match[3] ?? 'mg').toLowerCase();
  const mg = unit === 'mcg' || unit === 'µg' || unit === 'ug' ? value / 1000 : value;
  if (!Number.isFinite(mg) || mg <= 0) {
    return { ok: false, error: 'Dose must be a finite number greater than 0.' };
  }
  if (mg > MAX_PLAUSIBLE_MG) {
    return { ok: false, error: 'Dose is outside a plausible daily range.' };
  }
  return { ok: true, mg };
}

export type DoseField =
  | { status: 'empty' }
  | { status: 'ok'; mg: number }
  | { status: 'invalid'; error: string };

/** Distinguish "the pharmacist has not chosen a dose yet" from a dose that must be rejected. */
export function readDoseField(input: unknown): DoseField {
  if (typeof input !== 'string' || input.trim() === '') return { status: 'empty' };
  const parsed = parseDoseMg(input);
  if (!parsed.ok) return { status: 'invalid', error: parsed.error };
  return { status: 'ok', mg: parsed.mg };
}

/** Inline error for an optional age, or null when the field is blank or valid. Whole years, 0 through 120. */
export function validateAge(input: unknown): string | null {
  if (typeof input !== 'string' || input.trim() === '') return null;
  if (!/^\d+$/.test(input.trim())) {
    return 'Age must be a whole number from 0 to 120 years.';
  }
  const age = Number(input.trim());
  if (!Number.isInteger(age) || age < 0 || age > 120) {
    return 'Age must be a whole number from 0 to 120 years.';
  }
  return null;
}

/** Parsed age when the field is valid, otherwise null (blank or rejected). */
export function parseAgeYears(input: unknown): number | null {
  if (validateAge(input) !== null) return null;
  if (typeof input !== 'string' || input.trim() === '') return null;
  return Number(input.trim());
}

/**
 * Strength times doses per day. The switching conversion uses this total, not a single administration.
 * dosesPerDay is 1 through 4.
 */
export function totalDailyDoseMg(strengthMg: number, dosesPerDay: number): number | null {
  if (!Number.isFinite(strengthMg) || strengthMg <= 0) return null;
  if (!Number.isInteger(dosesPerDay) || dosesPerDay < 1 || dosesPerDay > 4) return null;
  return strengthMg * dosesPerDay;
}

/** Inline error for an optional weight, or null when the field is blank or valid. 1 through 400 kg. */
export function validateWeight(input: unknown): string | null {
  if (typeof input !== 'string' || input.trim() === '') return null;
  if (!/^\d+(?:\.\d+)?$/.test(input.trim())) {
    return 'Weight must be between 1 and 400 kg.';
  }
  const weight = Number(input.trim());
  if (!Number.isFinite(weight) || weight < 1 || weight > 400) {
    return 'Weight must be between 1 and 400 kg.';
  }
  return null;
}
