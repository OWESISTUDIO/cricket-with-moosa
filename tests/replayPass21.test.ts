/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 21C (JS UI): Pass 20 fixed individual screens, but the shared
 * kit Button itself claimed busy only in state, after running onPress —
 * a fast double tap ran the handler twice. The same state-only guard
 * remained on toss Proceed, the six poster/card screens (Download then
 * Share are separate Buttons), Accounts connect/remove, voice
 * RecordButton, and the create match/team/tournament flows, where a
 * double tap created duplicates. Tournament playoff/final and Pro
 * activate also left busy stuck on if the write threw.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

const claimBefore = (src: string, claim: string, action: string) => {
  const claimAt = src.indexOf(claim);
  const actionAt = src.indexOf(action, claimAt);
  expect(claimAt).toBeGreaterThan(-1);
  expect(actionAt).toBeGreaterThan(claimAt);
};

describe('pass 21C synchronous busy guards', () => {
  it('kit Button claims its token before onPress and releases it', () => {
    const kit = read('src/ui/kit.tsx');
    expect(kit).toContain('const busyRef = useRef(false);');
    expect(kit).toContain('if (busyRef.current) return;');
    claimBefore(kit, 'busyRef.current = true;', 'r = onPress();');
    // Sync handlers and sync throws release too, not just promises.
    expect(kit.match(/busyRef\.current = false;/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('toss Proceed claims before running', () => {
    const toss = read('src/app/toss/[id].tsx');
    expect(toss).toContain('if (busyRef.current) return;');
    claimBefore(toss, 'busyRef.current = true;', 'void onPress()');
    expect(toss).toContain('busyRef.current = false;');
  });

  it('poster/card screens guard Download-vs-Share in run()', () => {
    for (const f of [
      'src/app/fixtures-poster/[id].tsx',
      'src/app/player-card/[name].tsx',
      'src/app/poster/[id].tsx',
      'src/app/team-sheet/[id].tsx',
      'src/app/tournament-poster/[id].tsx',
      'src/app/viewer/card.tsx',
    ]) {
      const src = read(f);
      expect(src, f).toContain('const busyRef = useRef(false);');
      const runAt = src.indexOf('const run = async');
      expect(src.indexOf('if (busyRef.current) return;', runAt), f).toBeGreaterThan(runAt);
      expect(src.indexOf('busyRef.current = true;', runAt), f).toBeGreaterThan(runAt);
      expect(src, f).toContain('busyRef.current = false;');
    }
  });

  it('accounts connect/remove and voice record claim synchronously', () => {
    const accounts = read('src/team/AccountsCard.tsx');
    expect(accounts).toContain('if (busyRef.current) return;');
    claimBefore(accounts, 'busyRef.current = true;', 'await job();');
    expect(accounts).toContain('busyRef.current = false;');

    const record = read('src/scoring/RecordButton.tsx');
    expect(record).toContain('if (busyRef.current || disabled) return;'); // pass 27C: disabled lock
    claimBefore(record, 'busyRef.current = true;', 'requestRecordingPermissionsAsync()');
    expect(record).toContain('busyRef.current = false;');
  });

  it('create match/team/tournament cannot double-create', () => {
    const match = read('src/app/new.tsx');
    expect(match).toContain('if (creatingRef.current || !claimBack()) return;'); // 32C shared claim
    claimBefore(match, 'creatingRef.current = true;', 'await createMatch(');
    expect(match).toContain('creatingRef.current = false;');

    const team = read('src/app/teams/new.tsx');
    expect(team).toContain('if (savingRef.current || !claimBack()) return;'); // 32C shared claim
    claimBefore(team, 'savingRef.current = true;', 'await createTeam(');
    // Released on error only: success leaves via router.back().
    expect(team.match(/savingRef\.current = false;/g)).toHaveLength(1);

    const tournament = read('src/app/tournaments/new.tsx');
    expect(tournament).toContain('if (busyRef.current) return;');
    claimBefore(tournament, 'busyRef.current = true;', 'await createTournament(');
    expect(tournament.match(/busyRef\.current = false;/g)).toHaveLength(1);
  });

  it('tournament actions claim synchronously and never stick busy', () => {
    const src = read('src/app/tournaments/[id].tsx');
    // 4 claims since pass 28C verified the fourth: openFixtureClaimed
    // shares busyRef so opening a fixture cannot race scheduleAll/
    // playoffs/final into creating two matches for one fixture. Legit
    // guard, stale pin. The 5th `if` is pass 28C's goBack lock.
    expect(src.match(/if \(busyRef\.current/g)).toHaveLength(5);
    expect(src.match(/busyRef\.current = true;/g)).toHaveLength(4);
    expect(src.match(/busyRef\.current = false;/g)).toHaveLength(4);
    expect(src).toContain("setNote('Could not create the semi-finals. Try again.');");
    expect(src).toContain("setNote('Could not create the final. Try again.');");
  });

  it('Pro activate frees busy when activate throws', () => {
    const pro = read('src/app/pro.tsx');
    expect(pro).toContain("setNote({ text: 'Could not check the code. Try again.', ok: false });");
    const tryAt = pro.indexOf('try {', pro.indexOf('onPress={async'));
    const finallyAt = pro.indexOf('} finally {', tryAt);
    expect(pro.indexOf('setBusy(false);', finallyAt)).toBeGreaterThan(finallyAt);
  });
});
