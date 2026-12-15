/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 25C (JS UI): Pass 24 gave the scheduled card a one-open claim, but
 * its sibling cards still pushed unguarded — LiveCard (compact, full,
 * nested Score/Live camera), ResultCard (nested Delete) and MatchListCard
 * (View Details/poster nested in the card) double-pushed on a fast double
 * tap or a nested click bubbling to the card on web. Also: a failed
 * setRole left the role screen's claim held forever (both cards dead),
 * and the Pro code stayed editable mid-activation so the result note
 * could describe a code no longer on screen.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 25C JS UI', () => {
  it('every match card shares one open claim across card and nested buttons', () => {
    const m = read('src/ui/MatchCards.tsx');
    expect(m).toContain('function useOpenClaim() {');
    // Live + Scheduled + Result + List
    expect(m.match(/const claimOpen = useOpenClaim\(\);/g)).toHaveLength(4);
    expect(m).toContain('const openMatch = () => { if (claimOpen()) router.push(`/match/${m.setup.id}`); };');
    expect(m).toContain('accessibilityLabel="Live camera" onPress={() => { if (claimOpen()) router.push(`/camera/${m.setup.id}`); }}');
    expect(m).toContain('onPress={() => { if (claimOpen()) askDelete(m.setup.id, m.setup.title); }}');
    expect(m).toContain('const go = () => { if (claimOpen()) router.push(`/match/${m.setup.id}`); };');
    // No unguarded card push remains.
    expect(m).not.toContain('onPress={() => router.push(');
  });

  it('a failed role save releases the pick claim', () => {
    const r = read('src/app/role.tsx');
    expect(r).toContain('try {\n      await setRole(r);\n    } catch {');
    expect(r).toContain('pickingRef.current = false;\n      return;');
  });

  it('pro code is locked while activation checks it', () => {
    const p = read('src/app/pro.tsx');
    expect(p).toContain('onChangeText={setCode} editable={!busy}');
  });
});
