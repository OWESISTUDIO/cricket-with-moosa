/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 35A (recording/native): remainder of the claim/callback/
 * animator sweep after 34A.
 *
 * 1. Every remaining bare EventDispatcher emit sat after a claim or
 *    before an owed tail. Worst: the replay/ad "playing"/"noaudio"
 *    emits inside the prepared-listener try — a dispatcher throw was
 *    caught as a player failure and failReplay/endAdVideo tore down
 *    a showing that was already playing. The feed emits sat after
 *    feedAngleAsk/feedAngle/feedConnected claims (onFeedLost's angle
 *    emit skipped removing the feed filter from the chain), the
 *    status emit after connected/authFailed claims inside its posted
 *    block, endAdVideo's "ended" after its generation claim (escaping
 *    into a replay ask that then never claimed replayBusy), the
 *    replay "failed" emits after the replayAsk dedupe claim (a retry
 *    of the same ask no-opped, so the failure was never delivered),
 *    and CameraFeedView's status emit inside its guarded post (the
 *    posted block itself runs on main) plus its missing-address
 *    failure after wantSending was claimed. All emits are guarded
 *    individually now; no bare dispatcher emit remains.
 * 2. Animator listener callbacks: covered was claimed before
 *    atCover() in the update/end listeners, and in onAnimationEnd a
 *    cover throw skipped atEnd — the replay never ended until its
 *    watchdog — while either throw escaped the frame callback. The
 *    34A start-failure path already guarded them; the listeners now
 *    do too, so cover and end are both still owed and both run.
 * 3. Animator cancels outside runStinger/runMoment were bare after
 *    claims: Hide (generation bumped, endReplay owed), the replay
 *    watchdog (restart/endReplay owed), failReplay's retry and
 *    re-cut (attempt/recut claimed, teardown + watchdog + spawn
 *    owed) and release() (released claimed, so a cancel throw lost
 *    the whole teardown and a second release() no-opped). Every
 *    cancel is guarded like the ones in runStinger/runMoment.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const feedView = read(dir + 'CameraFeedView.kt');

describe('pass 35A recording/native', () => {
  it('pass 34A invariants still hold', () => {
    expect(view.match(/try \{ onReplay\(mapOf\("state" to "preparing"\)\) \} catch/g)).toHaveLength(3);
    expect(feedView).toContain('private fun postMainOrInline(block: () -> Unit)');
    expect(view).toContain('if (stingerAnim === anim) stingerAnim = null');
    expect(view).toContain('if (momentAnim === anim) momentAnim = null');
  });

  it('no bare dispatcher emit remains in the studio view', () => {
    expect(view).not.toMatch(/^\s+(onReplay|onFeed|onAdVideo|onFocusTap|onStatus)\(/m);
    expect(view.match(/try \{ onReplay\(/g)).toHaveLength(11); // + mirror refusal, + measure-clip/measure-failed (2026-12-18 background speed)
    expect(view.match(/try \{ onFeed\(/g)).toHaveLength(8); // + signal emit, + setAngle crash guard (2026-12-18)
    expect(view.match(/try \{ onAdVideo\(/g)).toHaveLength(11); // + mirror refusal
    expect(view.match(/try \{ onStatus\(/g)).toHaveLength(2); // + warning emit (2026-12-18 Batch 3 issue 28)
    expect(view.match(/try \{ onFocusTap\(/g)).toHaveLength(1);
    // The playing emits that used to fail a playing showing.
    expect(view).toContain('try { onReplay(mapOf("state" to "playing", "path" to path)) } catch');
    expect(view).toContain('try { onAdVideo(mapOf("state" to "playing")) } catch');
    // endAdVideo's notify, after its generation claim.
    expect(view).toContain('if (notify) try { onAdVideo(mapOf("state" to "ended")) } catch');
  });

  it('the second-camera view guards its status emits, posted or not', () => {
    expect(feedView).not.toMatch(/^\s+onFeedStatus\(/m);
    expect(feedView.match(/try \{ onFeedStatus\(/g)).toHaveLength(3); // + signal emit
    expect(feedView).toContain('postMainOrInline { try { onFeedStatus(');
  });

  it('animator listener cover/end callbacks cannot skip each other', () => {
    // Update + end listeners and the start-failure path, both wipes.
    expect(view.match(/try \{ atCover\(\) \} catch/g)).toHaveLength(6);
    expect(view.match(/try \{ atEnd\(\) \} catch/g)).toHaveLength(2);
    expect(view).not.toMatch(/^\s+(atCover|atEnd)\(\)$/m);
    const stinger = view.slice(view.indexOf('private fun runStinger'), view.indexOf('private fun runMoment'));
    // In onAnimationEnd the cover runs before, and cannot skip, the end.
    expect(stinger.indexOf('try { atCover() }')).toBeLessThan(stinger.indexOf('try { atEnd() }'));
  });

  it('every animator cancel is guarded after its claim', () => {
    expect(view).not.toMatch(/^\s+(animator|momentAnim|stingerAnim)\?\.cancel\(\)$/m);
    expect(view.match(/try \{ (animator|momentAnim|stingerAnim)\?\.cancel\(\) \} catch/g)).toHaveLength(13);
    const release = view.slice(view.indexOf('fun release()'));
    expect(release.indexOf('released = true')).toBeLessThan(release.indexOf('try { animator?.cancel() }'));
    expect(release.indexOf('try { stingerAnim?.cancel() }')).toBeLessThan(release.indexOf('try { endReplay() }'));
  });
});
