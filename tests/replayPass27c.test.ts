/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 27C (JS UI): Pass 26 locked the LiveSetup sheet while Save was
 * in flight. The same shape was still live on the other save/create
 * screens: Players (Back mid-save popped the screen, then the
 * finishing save's router.back() popped the screen underneath; name
 * edits / + Player mid-save were lost on the pop), the team wizard
 * (Back and captain picks live during Save Team), New tournament
 * (Back, fields, mode/format and team chips live during Create, so
 * the finishing router.replace hijacked wherever Back had gone and
 * post-snapshot edits vanished), Create Match (Back and the schedule
 * rows live during Create Match), and the edit-ball sheet (runs /
 * extra / out choices live during Save, then the sheet closed on the
 * old values). Segmented/Choice/RecordButton gained the disabled
 * prop Toggle got in pass 26.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 27C JS UI', () => {
  it('kit Segmented/Choice and RecordButton honour disabled', () => {
    const k = read('src/ui/kit.tsx');
    expect(k.match(/disabled\?: boolean/g)?.length).toBeGreaterThanOrEqual(3);
    expect(k).toContain('accessibilityState={{ selected: on, disabled: !!disabled }}');
    const r = read('src/scoring/RecordButton.tsx');
    expect(r).toContain('if (busyRef.current || disabled) return;');
    expect(r).toContain('accessibilityState={{ disabled: !!disabled }}');
  });

  it('Players locks while Save is in flight', () => {
    const p = read('src/app/players/[id].tsx');
    expect(p).toContain('const [saving, setSaving] = useState(false);');
    expect(p).toContain('const goBack = () => { if (savingRef.current) return;');
    expect(p).toContain('accessibilityLabel="Back" hitSlop={10} disabled={saving}');
    expect(p).toContain('<Segmented\n        disabled={saving}');
    expect(p).toContain('editable={!saving}');
    expect(p).toContain('<Button title="+ Player" tone="ghost" disabled={saving}');
    expect(p).toContain('<RecordButton small label="Name" disabled={saving}');
  });

  it('team wizard locks Back and captain while saving', () => {
    const t = read('src/app/teams/new.tsx');
    expect(t).toContain('accessibilityLabel="Back" hitSlop={10} disabled={saving} onPress={() => { if (savingRef.current || !claimBack()) return; if (step > 0) setStep(step - 1);');
    expect(t).toContain('<WizardButton title="Back" disabled={saving}');
    expect(t).toContain('captain={captain} disabled={saving} onCaptain={setCaptain}');
    expect(t).toContain('accessibilityState={{ selected: on, disabled: !!disabled }}');
  });

  it('new tournament locks while Create is in flight', () => {
    const t = read('src/app/tournaments/new.tsx');
    expect(t).toContain('const goBack = () => { if (busyRef.current) return;');
    expect(t).toContain('accessibilityLabel="Back" hitSlop={10} disabled={busy}');
    expect(t.match(/<Segmented\n\s+disabled=\{busy\}/g)).toHaveLength(2);
    expect(t.match(/<Field editable=\{!busy\}/g)).toHaveLength(4);
    expect(t).toContain('accessibilityState={{ checked: on, disabled: busy }}');
  });

  it('create match locks Back and schedule rows while creating', () => {
    const n = read('src/app/new.tsx');
    expect(n).toContain('accessibilityLabel="Back" hitSlop={10} disabled={creating} onPress={() => { if (creatingRef.current || !claimBack()) return;');
    expect(n).toContain('<WizardButton title="Back" disabled={creating}');
    expect(n).toContain('<StepSchedule\n                  disabled={creating}');
    expect(n).toContain('accessibilityState={{ disabled: !!disabled }}\n      disabled={disabled}\n      onPress={onPress}');
  });

  it('edit-ball choices lock while Save/Delete is in flight', () => {
    const e = read('src/app/edit/[id].tsx');
    expect(e.match(/disabled=\{saving\}/g)?.length).toBeGreaterThanOrEqual(6);
    expect(e).toContain('<Choice disabled={saving} value={runs}');
    expect(e).toContain('<Choice<ExtraChoice>\n              disabled={saving}');
    expect(e).toContain('<Choice<OutChoice>\n              disabled={saving}');
  });
});
