/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 19C (JS UI): the double-tap stamp lesson Pass 18 applied to
 * askReplay/goLive, swept over the remaining replay/highlights UI.
 * The no-Pro branch of a highlights cut returns before busyRef is
 * claimed, and the Videos screen guarded its actions with state
 * alone — both let a fast double tap through twice.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const videos = read('src/app/videos.tsx');
const panel = read('src/team/OwnerLivePanel.tsx');

describe('pass 19C double-tap guards', () => {
  it.each([
    ['VideoHighlights', highlights],
    ['PlayerVideos', playerVideos],
  ])('%s: busy is claimed before the Pro gate, and the Pro push is stamped', (_name, src) => {
    const busyAt = src.indexOf('if (busyRef.current) return;');
    const proAt = src.indexOf('if (!pro.active)');
    expect(busyAt).toBeGreaterThan(-1);
    expect(proAt).toBeGreaterThan(busyAt);
    expect(src).toContain('if (now - lastProPush.current < 1000) return;');
    expect(src).toContain('lastProPush.current = now;');
  });

  it('Videos actions claim a synchronous busy token, released only by its owner', () => {
    expect(videos).toContain('const busyRef = useRef<string | null>(null);');
    expect(videos).toContain('if (!claimBusy(token)) return;');
    expect(videos).toContain("if (!claimBusy('all:delete')) return;");
    expect(videos).toContain('if (busyRef.current === token) busyRef.current = null;');
    // The state-only guard that let the double tap through is gone.
    expect(videos).not.toContain('if (busy) return;');
    expect(videos).not.toContain('setBusy(null);');
  });

  it('owner panel start buttons share one stamped Pro push', () => {
    expect(panel).toContain('const tapStart = (startNew = false) => {');
    expect(panel).toContain('if (Date.now() - lastProPush.current < 1000) return;');
    expect(panel.match(/onPress=\{\(\) => tapStart\(/g)).toHaveLength(3);
    // No start button pushes Pro (or starts) inline any more.
    expect(panel).not.toContain('pro.active ? void startCameraLive');
  });
});
