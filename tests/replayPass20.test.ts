/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 20C (JS UI): the state-only busy guard Pass 19 removed from the
 * Videos screen, swept over the neighbouring replay/broadcast UI. Poll
 * start, scorecard-image share/save, and the live-setup save/connect
 * all guarded with state alone, and Videos claimed busy only after the
 * delete confirm — every one let a fast double tap through twice.
 *
 * Pins refreshed 49C (48A flag), pin-only: later passes strengthened
 * two guards past the exact strings pinned here — poll start gained
 * mount/ended cooldowns beside busyRef, and the live-setup link
 * guards gained a removed-account cooldown beside busy/saving. The
 * invariants (synchronous token claimed before the await, four
 * connect/remove guards) are unchanged; only the spellings moved.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const poll = read('src/live/PollControls.tsx');
const shareImage = read('src/scoring/ShareImage.tsx');
const liveSetup = read('src/camera/LiveSetup.tsx');
const videos = read('src/app/videos.tsx');

describe('pass 20C double-tap guards', () => {
  it('poll start claims a synchronous busy token before onStart', () => {
    expect(poll).toContain('const busyRef = useRef(false);');
    const claimAt = poll.indexOf('busyRef.current = true;');
    const startAt = poll.indexOf('await onStart(');
    expect(claimAt).toBeGreaterThan(-1);
    expect(startAt).toBeGreaterThan(claimAt);
    expect(poll).toContain('if (busyRef.current || (mountedAt.current && Date.now() - mountedAt.current < 400) || Date.now() - endedAt.current < 1000) return;');
    expect(poll).toContain('busyRef.current = false;');
  });

  it('scorecard image share/save claims a synchronous busy token in run()', () => {
    expect(shareImage).toContain('const busyRef = useRef(false);');
    const runAt = shareImage.indexOf('const run = async');
    const guardAt = shareImage.indexOf('if (busyRef.current) return;', runAt);
    const busyAt = shareImage.indexOf('setBusy(true);', runAt);
    expect(guardAt).toBeGreaterThan(runAt);
    expect(busyAt).toBeGreaterThan(guardAt);
    expect(shareImage).toContain('busyRef.current = false;');
  });

  it('live-setup save and account connects claim synchronous tokens', () => {
    expect(liveSetup).toContain('const savingRef = useRef(false);');
    expect(liveSetup).toContain('if (savingRef.current) return;');
    expect(liveSetup).toContain('savingRef.current = true;');
    expect(liveSetup).toContain('savingRef.current = false;');
    // Two plain (remove) + two with the removed-account cooldown (link).
    expect(liveSetup.match(/if \(busyRef\.current \|\| savingRef\.current\) return;/g)).toHaveLength(2);
    expect(liveSetup.match(/if \(busyRef\.current \|\| savingRef\.current \|\| Date\.now\(\) - removedAt\.current\.(yt|fb) < 1000\) return;/g)).toHaveLength(2);
    expect(liveSetup).toContain("busyRef.current = 'yt';");
    expect(liveSetup).toContain("busyRef.current = 'fb';");
    expect(liveSetup.match(/busyRef\.current = null;/g)).toHaveLength(4);
  });

  it('Videos delete claims busy before the confirm and releases on cancel', () => {
    const removeAt = videos.indexOf('const remove = ');
    const claimAt = videos.indexOf('if (!claimBusy(token)) return;', removeAt);
    const confirmAt = videos.indexOf('confirmAction(', removeAt);
    expect(claimAt).toBeGreaterThan(removeAt);
    expect(confirmAt).toBeGreaterThan(claimAt);
    expect(videos).toContain('() => releaseBusy(token),');
    const allAt = videos.indexOf('const removeAll = ');
    expect(videos.indexOf("if (!claimBusy('all:delete')) return;", allAt)).toBeLessThan(
      videos.indexOf('confirmAction(', allAt),
    );
    expect(videos).toContain("() => releaseBusy('all:delete')");
    // Android onDismiss also fires after a button tap: settle once so
    // confirming never releases the claim mid-delete.
    expect(videos).toContain('let settled = false;');
    expect(videos).toContain('{ onDismiss: cancelOnce }');
  });
});
