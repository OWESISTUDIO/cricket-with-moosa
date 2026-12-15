/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 26C (JS UI): Pass 25 gave the match cards a shared open claim,
 * released the role claim on failure, and locked the Pro code while it
 * was checked. Sweeping those neighbours found the same shapes still
 * live: the team row (nested View/Edit/Delete bubbling to the row on
 * web — Edit pushed both screens, Delete opened the team being
 * deleted), the directory card (its follow star also opened the
 * tournament), the custom-poll inputs (editable mid-start, then wiped
 * by the success clear), and the LiveSetup sheet (editable, toggleable
 * and connect/remove-able while Save was in flight, so the snapshot it
 * saved and closed on silently lost the edit — or pointed at an
 * account just removed).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 26C JS UI', () => {
  it('team row shares one open claim across row and nested actions', () => {
    const t = read('src/app/teams.tsx');
    expect(read('src/ui/MatchCards.tsx')).toContain('export function useOpenClaim() {');
    expect(t).toContain('const claimOpen = useOpenClaim();');
    // 33C disposition: remove expanded to a block with a deletingRef
    // guard before the open claim (31C single-delete claim).
    expect(t).toContain('if (deletingRef.current || !claimOpen()) return;');
    expect(t).toContain('onPress={() => { if (!deletingRef.current && claimOpen()) router.push(`/teams/${team.id}` as never); }}');
    expect(t).toContain("action('Edit', 'pencil-outline', c.text, () => { if (claimOpen()) router.push(`/teams/new?id=${team.id}` as never); })");
    expect(t).not.toContain('onPress={() => router.push(`/teams/${team.id}`');
  });

  it('directory follow star cannot also open the tournament', () => {
    const d = read('src/app/directory/index.tsx');
    expect(d).toContain('function useOpenClaims() {');
    expect(d).toContain('const claimOpen = useOpenClaims();');
    expect(d).toContain('onPress={() => { if (claimOpen(p.code)) router.push(`/directory/${p.code}` as never); }}');
    expect(d).toContain('onPress={() => { if (claimOpen(p.code)) void setFollowTournament(p.code, !followed); }}');
  });

  it('custom poll inputs lock while a start is in flight', () => {
    const p = read('src/live/PollControls.tsx');
    expect(p.match(/editable=\{!busy\}/g)).toHaveLength(2);
    expect(p).toContain('accessibilityLabel="Custom poll"\n              disabled={busy}');
    expect(p).toContain('accessibilityLabel={`Option ${String(i + 1)} hatao`} disabled={busy}');
    expect(p).toContain('accessibilityLabel="Ek aur option" disabled={busy}');
  });

  it('LiveSetup locks while Save is in flight', () => {
    const s = read('src/camera/LiveSetup.tsx');
    // Connect/remove share the saving claim, not just the busy claim.
    // 42C superseded: the two connect guards also carry the removedAt stamp.
    expect(s.match(/if \(busyRef\.current \|\| savingRef\.current/g)).toHaveLength(4);
    expect(s).toContain('onChangeText={setName} editable={!saving}');
    expect(s.match(/<KeyField editable=\{!saving\}/g)).toHaveLength(2);
    expect(s).toContain('<Toggle value={ytOn} disabled={saving}');
    expect(s).toContain('<Toggle value={fbOn} disabled={saving}');
    expect(s.match(/<Choices disabled=\{saving\}/g)).toHaveLength(3);
    expect(s).toContain('if (!savingRef.current) setP({ ...p, fbTargetId: t.id });');
    expect(s).toContain('accessibilityLabel="Close" disabled={saving || !!busy}'); // widened in Pass 29C to connect/remove too
    // Toggle actually honours disabled.
    const k = read('src/ui/SettingsKit.tsx');
    expect(k).toContain('disabled?: boolean');
    expect(k).toContain('accessibilityState={{ checked: value, disabled: !!disabled }}');
  });
});
