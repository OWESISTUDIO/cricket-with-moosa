/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 23C (JS UI): Pass 22 guarded kit/edit/update/backup/role/players.
 * Sweeping the neighbouring surfaces found the same first-tap shape in
 * places state-only or unguarded: a fixture card CREATING its match on
 * tap (double tap / cross with schedule-all = duplicate orphan match),
 * poll voting guarded only by state (two options cast, and the
 * remembered-vote load could wipe a vote cast mid-load), the team logo
 * gallery picker on a plain Pressable (two pickers), and Start Now on
 * the match-created screen (double start, and Create Another / Poster
 * hijacked by its late router.replace).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 23C JS UI', () => {
  it('fixture open shares the tournament busy claim and surfaces failures', () => {
    const t = read('src/app/tournaments/[id].tsx');
    expect(t).toContain('const openFixtureClaimed = async (f: Fixture, matchId: string | undefined) => {');
    expect(t).toContain('if (busyRef.current) return;\n    busyRef.current = true;\n    setBusy(true);\n    try {\n      await openFixture(t, f, matchId);');
    expect(t).toContain("setNote('Could not open this fixture. Try again.');");
    expect(t).toContain('onPress={() => void openFixtureClaimed(f, m?.setup.id)}');
    expect(t).not.toContain('onPress={() => void openFixture(t, f, m?.setup.id)}');
  });

  it('poll vote is first-tap-wins synchronously and load cannot wipe a fresh vote', () => {
    const live = read('src/app/live/[code].tsx');
    expect(live).toContain('const votedPollRef = useRef<string | null>(null);');
    expect(live).toContain('votedPollRef.current === pollId) return;\n    votedPollRef.current = pollId;\n    setMyVote(option);');
    expect(live).toContain('if (!alive || votedPollRef.current === pollId) return;');
    expect(live).toContain('if (v !== null) votedPollRef.current = pollId;');
  });

  it('team logo picker cannot launch twice', () => {
    const team = read('src/app/teams/new.tsx');
    expect(team).toContain('const pickingLogoRef = useRef(false);');
    expect(team).toContain('if (pickingLogoRef.current) return;\n    pickingLogoRef.current = true;');
    expect(team).toContain('pickingLogoRef.current = false;');
  });

  it('Start Now claims once and blocks Create Another / Poster mid-start', () => {
    const created = read('src/app/new.tsx');
    expect(created).toContain('if (!done || startingRef.current) return;\n    startingRef.current = true;');
    expect(created).toContain('const createAnother = () => {\n    if (startingRef.current) return;');
    // 33C disposition: Poster also takes the nav claim, so a double
    // tap cannot push the poster twice; starting lock unchanged.
    expect(created).toContain('if (!startingRef.current && claimNav()) router.push(`/poster/${done.setup.id}?kind=upcoming`)');
    expect(created).toContain("title={starting ? 'Starting…' : 'Start Now'} disabled={starting}");
  });
});
