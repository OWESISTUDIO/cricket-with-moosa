import { describe, expect, it, vi } from 'vitest';
import { planFps } from '@/accounts/plan';
import { DEFAULT_GRADE, applyGradeChange, clampGradeValue, gradeToNative, isNeutralGrade, loadGradeState, resetGrade, sanitizeGrade, sanitizeGradeState, saveGradeState } from '@/camera/grade';

// In-memory AsyncStorage, same pattern as tests/autoSpeed.test.ts (vi.mock is
// hoisted by vitest, so the imports above still get the mock).
const disk = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      disk.set(k, v);
      return Promise.resolve();
    },
    removeItem: (k: string) => {
      disk.delete(k);
      return Promise.resolve();
    },
  },
}));

describe('grade values', () => {
  it('clamps one slider value to -100..100 and rounds it', () => {
    expect(clampGradeValue(0)).toBe(0);
    expect(clampGradeValue(42.6)).toBe(43);
    expect(clampGradeValue(-42.4)).toBe(-42);
    expect(clampGradeValue(150)).toBe(100);
    expect(clampGradeValue(-150)).toBe(-100);
  });

  it('reads non-numbers as neutral', () => {
    expect(clampGradeValue('50')).toBe(0);
    expect(clampGradeValue(null)).toBe(0);
    expect(clampGradeValue(undefined)).toBe(0);
    expect(clampGradeValue(Number.NaN)).toBe(0);
    expect(clampGradeValue(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('sanitizes any stored shape, keeping only the seven sliders', () => {
    expect(sanitizeGrade(null)).toEqual(DEFAULT_GRADE);
    expect(sanitizeGrade('junk')).toEqual(DEFAULT_GRADE);
    expect(sanitizeGrade({ brightness: 25, warmth: -30 })).toEqual({ exposure: 0, brightness: 25, highlights: 0, shadows: 0, contrast: 0, saturation: 0, warmth: -30 });
    expect(sanitizeGrade({ exposure: 999, contrast: 'high', extra: 5 })).toEqual({ exposure: 100, brightness: 0, highlights: 0, shadows: 0, contrast: 0, saturation: 0, warmth: 0 });
    expect(sanitizeGrade({ highlights: -140, shadows: 60 })).toEqual({ ...DEFAULT_GRADE, highlights: -100, shadows: 60 });
  });

  it('knows the neutral grade', () => {
    expect(isNeutralGrade(DEFAULT_GRADE)).toBe(true);
    expect(isNeutralGrade({ ...DEFAULT_GRADE, warmth: 1 })).toBe(false);
    expect(isNeutralGrade({ ...DEFAULT_GRADE, highlights: -1 })).toBe(false);
    expect(isNeutralGrade({ ...DEFAULT_GRADE, shadows: 1 })).toBe(false);
  });
});

describe('grade to native filter values', () => {
  it('maps neutral sliders to neutral filters', () => {
    expect(gradeToNative(DEFAULT_GRADE)).toEqual({ brightness: 1, exposure: 0, highlights: 0, shadows: 0, contrast: 1, saturation: 1, temperature: 0.5 });
  });

  it('maps the slider ends to the filter ends', () => {
    expect(gradeToNative({ exposure: 100, brightness: 100, highlights: 100, shadows: 100, contrast: 100, saturation: 100, warmth: 100 })).toEqual({
      brightness: 1.5,
      exposure: 1,
      highlights: 1,
      shadows: 1,
      contrast: 2,
      saturation: 2,
      temperature: 1,
    });
    expect(gradeToNative({ exposure: -100, brightness: -100, highlights: -100, shadows: -100, contrast: -100, saturation: -100, warmth: -100 })).toEqual({
      brightness: 0.5,
      exposure: -1,
      highlights: -1,
      shadows: -1,
      contrast: 0.05,
      saturation: 0,
      temperature: 0,
    });
  });

  it('maps mid positions proportionally', () => {
    expect(gradeToNative({ exposure: 50, brightness: -50, highlights: -40, shadows: 30, contrast: 25, saturation: -25, warmth: 10 })).toEqual({
      brightness: 0.75,
      exposure: 0.5,
      highlights: -0.4,
      shadows: 0.3,
      contrast: 1.25,
      saturation: 0.75,
      temperature: 0.55,
    });
  });
});

describe('grade lock', () => {
  const look = { ...DEFAULT_GRADE, exposure: 20, highlights: -35, shadows: 45 };

  it('refuses every slider change while locked, returning the current look untouched', () => {
    expect(applyGradeChange(look, { ...look, exposure: -80 }, true)).toBe(look);
    expect(applyGradeChange(look, DEFAULT_GRADE, true)).toBe(look);
  });

  it('applies (sanitized) changes while unlocked', () => {
    expect(applyGradeChange(look, { ...look, shadows: 500 }, false)).toEqual({ ...look, shadows: 100 });
  });

  it('reset is a change too: blocked while locked, neutral while unlocked', () => {
    expect(resetGrade(look, true)).toBe(look);
    expect(resetGrade(look, false)).toEqual(DEFAULT_GRADE);
  });

  it('only a literal true locks — a corrupt flag never locks the operator out', () => {
    expect(sanitizeGradeState({ ...look, locked: true })).toEqual({ grade: look, locked: true });
    expect(sanitizeGradeState({ ...look, locked: 'yes' }).locked).toBe(false);
    expect(sanitizeGradeState({ ...look, locked: 1 }).locked).toBe(false);
    expect(sanitizeGradeState(null)).toEqual({ grade: DEFAULT_GRADE, locked: false });
  });
});

describe('grade persistence', () => {
  it('round-trips the sliders and the lock through storage', async () => {
    disk.clear();
    await saveGradeState({ exposure: 10, brightness: -20, highlights: -35, shadows: 45, contrast: 30, saturation: -40, warmth: 50 }, true);
    await expect(loadGradeState()).resolves.toEqual({
      grade: { exposure: 10, brightness: -20, highlights: -35, shadows: 45, contrast: 30, saturation: -40, warmth: 50 },
      locked: true,
    });
    await saveGradeState(DEFAULT_GRADE, false);
    await expect(loadGradeState()).resolves.toEqual({ grade: DEFAULT_GRADE, locked: false });
  });

  it('reads values saved by an older build (five sliders, no lock) as neutral highlights/shadows, unlocked', async () => {
    disk.clear();
    disk.set('cwm:cameraGrade', JSON.stringify({ exposure: 10, brightness: -20, contrast: 30, saturation: -40, warmth: 50 }));
    await expect(loadGradeState()).resolves.toEqual({
      grade: { exposure: 10, brightness: -20, highlights: 0, shadows: 0, contrast: 30, saturation: -40, warmth: 50 },
      locked: false,
    });
  });

  it('saves the sanitized shape, not the raw input', async () => {
    disk.clear();
    await saveGradeState({ ...DEFAULT_GRADE, exposure: 500, shadows: -500 }, false);
    await expect(loadGradeState()).resolves.toEqual({ grade: { ...DEFAULT_GRADE, exposure: 100, shadows: -100 }, locked: false });
  });

  it('reads a corrupt stored value back as neutral and unlocked', async () => {
    disk.clear();
    disk.set('cwm:cameraGrade', '{not json');
    await expect(loadGradeState()).resolves.toEqual({ grade: DEFAULT_GRADE, locked: false });
    disk.set('cwm:cameraGrade', JSON.stringify({ brightness: 'loud', locked: 'loud' }));
    await expect(loadGradeState()).resolves.toEqual({ grade: DEFAULT_GRADE, locked: false });
  });

  it('defaults to neutral and unlocked when nothing is stored', async () => {
    disk.clear();
    await expect(loadGradeState()).resolves.toEqual({ grade: DEFAULT_GRADE, locked: false });
  });
});

describe('plan fps', () => {
  it('is 60 only when the plan explicitly says 60', () => {
    expect(planFps({ fps: 60 })).toBe(60);
    expect(planFps({ fps: 30 })).toBe(30);
    expect(planFps({})).toBe(30);
    expect(planFps(null)).toBe(30);
    expect(planFps(undefined)).toBe(30);
    expect(planFps({ fps: 45 as never })).toBe(30);
  });
});
