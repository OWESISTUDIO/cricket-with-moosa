/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 28C (JS UI): Pass 27 locked the save/create screens. Sweeping the
 * neighbours found the same shapes still live: the toss (Proceed's busy
 * was private to its button — Back/Team sheets/Bat-Bowl/Flip again live
 * during recordToss, then the finishing replace hijacked), team detail
 * Delete (no claim: two confirm dialogs, Back/Edit/rows live during the
 * delete), tournament detail (Back/posters/player rows live during a
 * create whose finishing push hijacked), My Matches bulk delete (two
 * dialogs; selection cleared at once so a deleting card could open) and
 * its Everyone rows double-pushing, RecordButton (one recorder per
 * button — voice mounts 14, Players one per player — so two recordings
 * fought over the shared audio mode; leaving mid-recording abandoned
 * allowsRecording on; the same clip tapped twice played over itself),
 * and the viewer live-alerts switch (stale-pref double tap requested
 * permission twice). Also dispositioned the replayPass21 failure: the
 * 4th busyRef guard in tournaments/[id] is openFixtureClaimed, a legit
 * shared claim — the pin was stale, updated 3 → 4 there.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 28C JS UI', () => {
  it('toss locks the whole screen while Proceed saves', () => {
    const t = read('src/app/toss/[id].tsx');
    expect(t).toContain('const proceedingRef = useRef(false);');
    expect(t).toContain('if (winner === null || chose === null || proceedingRef.current) return;');
    expect(t).toContain("setNote('Could not save the toss. Try again.');");
    // 33C disposition: Back also disables while the coin flies
    // (31C toss lock) — stronger than proceeding alone.
    expect(t).toContain('accessibilityLabel="Back" hitSlop={10} disabled={proceeding || flying}');
    expect(t).toContain('disabled={proceeding || flying}\n          onPress={() => { if (claimOpen()) router.push(`/team-sheet/${setup.id}` as never); }}'); // claim added 34C
    expect(t).toContain('selected={chose === k} disabled={proceeding}');
    expect(t).toContain('accessibilityLabel="Toss again" disabled={proceeding}');
    expect(t).toContain('if (flyingRef.current || proceedingRef.current) return;');
    expect(t).toContain('<ProceedButton disabled={proceeding} onPress={proceed} />');
    expect(t).toContain('accessibilityState={{ selected, disabled: !!disabled }}');
  });

  it('team detail delete claims before the confirm and locks the screen', () => {
    const t = read('src/app/teams/[id].tsx');
    expect(t).toContain('const deletingRef = useRef(false);');
    const removeAt = t.indexOf('const remove = () => {');
    expect(t.indexOf('if (deletingRef.current) return;', removeAt)).toBeGreaterThan(removeAt);
    expect(t.indexOf('deletingRef.current = true;', removeAt)).toBeLessThan(t.indexOf('Alert.alert', removeAt));
    // 33C disposition: Cancel is the settled-once cancel (31C), and
    // Android-back dismiss settles the same way via onDismiss.
    expect(t).toContain("{ text: 'Cancel', style: 'cancel', onPress: cancel },");
    expect(t).toContain('], { onDismiss: cancel });');
    expect(t).toContain("setNote('Could not delete this team. Try again.');");
    expect(t).toContain('accessibilityLabel="Back" hitSlop={10} disabled={deleting}');
    expect(t).toContain('title="Edit team" tone="secondary" disabled={deleting}');
    expect(t).toContain('disabled={deleting} onPress={() => { if (claimOpen()) router.push(`/player/'); // claim added 34C
    expect(t).toContain('<TeamPageSection team={team} matches={matches} disabled={deleting} />');
    expect(t).toContain("title={deleting ? 'Deleting…' : 'Delete team'} tone=\"danger\" disabled={deleting}");
  });

  it('tournament detail locks navigation while a create is in flight', () => {
    const t = read('src/app/tournaments/[id].tsx');
    expect(t).toContain('const goBack = () => { if (busyRef.current) return;');
    expect(t).toContain('accessibilityLabel="Back" hitSlop={10} disabled={busy}');
    expect(t).toContain('key={f.id} disabled={busy} onPress={() => void openFixtureClaimed');
    expect(t.match(/disabled=\{busy\}\n\s+onPress=\{\(\) => \{ if \(claimOpen\(\)\) router\.push\(\`\/(tournament|fixtures)-poster/g)).toHaveLength(2); // claim added 34C
    expect(t).toContain('key={`${row.name}-${row.team}`} disabled={busy}');
    expect(t).toContain('<TournamentPublicSection t={t} disabled={busy}');
    expect(t).toContain('<Toggle value={isPublic} disabled={disabled || updating} onChange={flip} />');
    expect(t).toContain('<Button title="Publish now" tone="secondary" disabled={disabled}');
    // The legit fourth guard behind the stale replayPass21 pin.
    expect(t).toContain('const openFixtureClaimed = async');
  });

  it('matches bulk delete claims once; Everyone rows share an open claim', () => {
    const m = read('src/app/matches.tsx');
    expect(m).toContain('const deletingRef = useRef(false);');
    const at = m.indexOf('const removePicked = () => {');
    expect(m.indexOf('deletingRef.current = true;', at)).toBeLessThan(m.indexOf('Alert.alert', at));
    // 33C disposition: settled-once cancel + onDismiss (31C), as above.
    expect(m).toContain("{ text: 'Cancel', style: 'cancel', onPress: cancel }, { text: 'Delete', style: 'destructive', onPress: go }], { onDismiss: cancel }");
    expect(m).toContain('void Promise.all(ids.map((id) => deleteMatch(id)))');
    expect(m).toContain('const onTap = deleting ? () => undefined : picking ? () => onToggle(id) : undefined;');
    expect(m).toContain('accessibilityLabel="Delete selected" hitSlop={8} disabled={deleting}');
    expect(m).toContain('const claimOpen = useOpenClaim();');
    expect(m).toContain('if (claimRef.current()) router.push(`/live/${code}`);');
    expect(m).not.toContain('onPress={() => router.push(`/live/${x.code}`)}');
  });

  it('one recording at a time across every RecordButton; same clip joins itself', () => {
    const r = read('src/scoring/RecordButton.tsx');
    expect(r).toContain('let activeRecorder: object | null = null;');
    expect(r).toContain("setNote('Stop the other recording first');");
    expect(r).toContain('if (!recording) activeRecorder = token;');
    expect(r).toContain('if ((wasRecording || !started) && activeRecorder === token) activeRecorder = null;');
    // Leaving mid-recording stops the recorder and restores the audio mode.
    expect(r).toContain('if (activeRecorder === tokenRef.current) {');
    expect(r).toContain('void recorder.stop().catch(() => undefined);');
    expect(r).toContain('const playingClips = new Map<string | number, Promise<void>>();');
    expect(r).toContain('if (already) return already;');
  });

  it('viewer live-alerts switch claims synchronously', () => {
    const v = read('src/app/viewer/team.tsx');
    expect(v).toContain('const alertsBusyRef = useRef(false);');
    const at = v.indexOf('const onToggleAlerts = async () => {');
    expect(v.indexOf('if (alertsBusyRef.current) return;', at)).toBeGreaterThan(at);
    expect(v.indexOf('alertsBusyRef.current = true;', at)).toBeLessThan(v.indexOf('await setLiveAlerts', at));
    expect(v).toContain('accessibilityState={{ checked: prefs.liveAlerts, disabled: alertsBusy }}');
    expect(v).toContain('disabled={alertsBusy}');
  });
});
