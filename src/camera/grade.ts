import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Camera picture grading (the Adjust panel on the camera screen): seven sliders in
 * Google Photos style — each is -100..100 with 0 = neutral — applied to the camera
 * picture in the native GL filter chain, under the score graphics and sponsor
 * overlays, so grading never washes those out. The values persist, so a stream
 * restart (or the next match) keeps the look the operator chose. The operator can
 * also LOCK the adjustments (FAISAL, 2026-12-12): while locked, no slider — and
 * not Reset either — can change the look, and the lock itself persists too, so a
 * locked look stays locked across restarts until it is deliberately unlocked.
 */

export interface GradeValues {
  /** GL exposure, in stops: the slider maps to -1..+1 (picture ×0.5..×2). */
  exposure: number;
  /** Added light: the slider maps to the brightness filter's 0.5..1.5 level. */
  brightness: number;
  /** Bright areas only: + pushes them brighter, − pulls them back (sky, whites). */
  highlights: number;
  /** Dark areas only: + lifts them (faces in shade), − deepens them. */
  shadows: number;
  /** Contrast around mid-grey: the slider maps to a 0.05..2 multiplier. */
  contrast: number;
  /** Colour strength: the slider maps to a 0..2 mix (0 = greyscale, 1 = as shot). */
  saturation: number;
  /** Warmth: the slider maps to the temperature filter's 0..1 (0.5 = as shot). */
  warmth: number;
}

export const DEFAULT_GRADE: GradeValues = { exposure: 0, brightness: 0, highlights: 0, shadows: 0, contrast: 0, saturation: 0, warmth: 0 };

export const GRADE_KEYS = ['exposure', 'brightness', 'highlights', 'shadows', 'contrast', 'saturation', 'warmth'] as const satisfies readonly (keyof GradeValues)[];

const GRADE_STORAGE_KEY = 'cwm:cameraGrade';

/** One slider value: a finite number rounded and clamped to -100..100; anything else is neutral. */
export function clampGradeValue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(-100, Math.round(value)));
}

/** Any parsed JSON (or garbage) shaped into a valid set of grade values. */
export function sanitizeGrade(raw: unknown): GradeValues {
  const src = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<keyof GradeValues, unknown>>;
  return {
    exposure: clampGradeValue(src.exposure),
    brightness: clampGradeValue(src.brightness),
    highlights: clampGradeValue(src.highlights),
    shadows: clampGradeValue(src.shadows),
    contrast: clampGradeValue(src.contrast),
    saturation: clampGradeValue(src.saturation),
    warmth: clampGradeValue(src.warmth),
  };
}

export function isNeutralGrade(grade: GradeValues): boolean {
  return GRADE_KEYS.every((k) => grade[k] === 0);
}

/** The persisted Adjust state: the slider values plus whether they are locked. */
export interface GradeState {
  grade: GradeValues;
  locked: boolean;
}

/**
 * Any parsed JSON shaped into a valid stored state. Values saved by older builds
 * (five sliders, no lock) read back with highlights/shadows neutral and unlocked;
 * only a literal `true` locks, so a corrupt flag can never lock the operator out.
 */
export function sanitizeGradeState(raw: unknown): GradeState {
  const src = (typeof raw === 'object' && raw !== null ? raw : {}) as { locked?: unknown };
  return { grade: sanitizeGrade(raw), locked: src.locked === true };
}

/**
 * A slider change, honouring the lock: locked returns the current values
 * untouched (the same object, so callers can tell nothing changed); unlocked
 * returns the sanitized next values.
 */
export function applyGradeChange(current: GradeValues, next: GradeValues, locked: boolean): GradeValues {
  return locked ? current : sanitizeGrade(next);
}

/**
 * Reset, honouring the lock: Reset IS a change to every adjustment, so a locked
 * look cannot be reset away by an accidental tap — unlock first, then reset.
 * Resetting never touches the lock itself (an unlocked reset stays unlocked).
 */
export function resetGrade(current: GradeValues, locked: boolean): GradeValues {
  return locked ? current : { ...DEFAULT_GRADE };
}

/** The values the native filters take, computed from the slider positions. */
export interface NativeGrade {
  /** Combined grade filter brightness level, 1.0 neutral (the native side turns it into its -0.5..0.5 offset). */
  brightness: number;
  /** Exposure stops, 0 neutral (the shader multiplies by 2^stops). */
  exposure: number;
  /** Highlights tone shift -1..1, 0 neutral (the tone filter weights it to bright areas). */
  highlights: number;
  /** Shadows tone shift -1..1, 0 neutral (the tone filter weights it to dark areas). */
  shadows: number;
  /** Contrast multiplier, 1.0 neutral. Floored so the picture can never go fully flat. */
  contrast: number;
  /** Saturation mix, 1.0 neutral, 0 = greyscale, 2 = double colour. */
  saturation: number;
  /** Temperature input 0..1, 0.5 neutral (the filter stores 2×input − 1). */
  temperature: number;
}

export function gradeToNative(grade: GradeValues): NativeGrade {
  const g = sanitizeGrade(grade);
  return {
    brightness: 1 + g.brightness / 200,
    exposure: g.exposure / 100,
    highlights: g.highlights / 100,
    shadows: g.shadows / 100,
    contrast: Math.max(0.05, 1 + g.contrast / 100),
    saturation: 1 + g.saturation / 100,
    temperature: 0.5 + g.warmth / 200,
  };
}

export async function loadGradeState(): Promise<GradeState> {
  try {
    const raw = await AsyncStorage.getItem(GRADE_STORAGE_KEY);
    if (raw) return sanitizeGradeState(JSON.parse(raw) as unknown);
  } catch {
    // A broken stored value reads back as neutral and unlocked; the next save replaces it.
  }
  return { grade: { ...DEFAULT_GRADE }, locked: false };
}

export async function saveGradeState(grade: GradeValues, locked: boolean): Promise<void> {
  try {
    // Flat shape, as before, with the lock beside the sliders: an older build
    // reading this simply ignores the keys it does not know.
    await AsyncStorage.setItem(GRADE_STORAGE_KEY, JSON.stringify({ ...sanitizeGrade(grade), locked: locked === true }));
  } catch {
    // The in-memory values still apply for this session.
  }
}
