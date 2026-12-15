/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 28B (cut/player): pass 27B bounded the file-audio decode loop
 * by input/output progress, but two shapes still reset that bound
 * forever. A wedged codec handing back EMPTY output buffers (no EOS,
 * no sound) counted as progress on every buffer, so the 10 s stall
 * bound never fired: isActive stayed true, the mic stayed replaced
 * by silence, every whoosh/horn was skipped as "feed busy" and the
 * clean recorder dropped ALL its audio (dropAudio reads isActive) —
 * every replay cut afterwards was silent. And the extractor's
 * advance() result was ignored: a corrupt file whose extractor stays
 * on one sample re-queued that sample forever, genuine input/output
 * progress the stall bound can never catch, looping the same clip
 * into the stream with the mic never handed back. Empty buffers no
 * longer count as progress (real sound or the EOS does; the odd
 * empty codec-config buffer rides on the input progress around it),
 * and advance() saying "no next sample" queues EOS next instead of
 * trusting readSampleData to start returning -1.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const feed = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt');
const highlights = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');

describe('pass 28B cut/player', () => {
  it('pass 27B invariants still hold', () => {
    const loop = feed.slice(
      feed.indexOf('var lastDecodeProgressAt'),
      feed.indexOf('val tail = if (decodeStalled)'),
    );
    expect(loop.match(/progressed = true/g)).toHaveLength(3);
    expect(loop).toContain('System.currentTimeMillis() - lastDecodeProgressAt > 10_000L');
    expect(feed).toContain('val tail = if (decodeStalled) ByteArray(0) else converter.flush()');
    const arm = view.slice(
      view.indexOf('private fun armAdWatchdog'),
      view.indexOf('private fun startAdVideo'),
    );
    expect(arm).toContain('if (generation != adVideoGeneration || released) return@Runnable');
    const end = view.slice(
      view.indexOf('private fun endAdVideo'),
      view.indexOf('fun setBrightness'),
    );
    expect(end).toContain('adWatchdog = null');
    expect(end.indexOf('adWatchdog = null')).toBeLessThan(end.indexOf('adVideoPlayer?.release()'));
  });

  it('an empty output buffer is not decode progress', () => {
    const out = feed.slice(
      feed.indexOf('val outIndex = decoder.dequeueOutputBuffer'),
      feed.indexOf('outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED'),
    );
    // Real sound or the EOS counts; the empty-buffer wedge now hits
    // the same 10 s stall bound as a silent codec.
    expect(out).toContain('if (producedPcm || outputEos) progressed = true');
    expect(out).not.toContain('\n            progressed = true\n');
    // The buffer is still released either way — holding empty buffers
    // would starve the decoder the bound is waiting on.
    expect(out.indexOf('decoder.releaseOutputBuffer(outIndex, false)')).toBeLessThan(
      out.indexOf('if (producedPcm || outputEos) progressed = true'),
    );
  });

  it('advance() saying no next sample queues EOS instead of re-reading the sample', () => {
    const input = feed.slice(
      feed.indexOf('var inputExhausted = false'),
      feed.indexOf('val outIndex = decoder.dequeueOutputBuffer'),
    );
    expect(input).toContain('if (!extractor.advance()) inputExhausted = true');
    // 46B pin disposition: the oversize-sample branch (a later pass)
    // reshaped sampleSize into a multi-line when; the invariant is
    // unchanged — exhausted reads -1, and BOTH advance() calls (the
    // oversize skip and the queued sample) honour a false.
    expect(input).toContain('val sampleSize = if (inputExhausted) -1');
    expect(input).toContain('else if (extractor.sampleSize > inBuf.capacity())');
    expect(input.match(/if \(!extractor\.advance\(\)\) inputExhausted = true/g)).toHaveLength(3); // 51A: + lying-size overflow skip
    // The exhausted sample still goes in first; EOS is queued on the
    // next input buffer, through the existing EOS branch. (The last
    // advance is the queued sample's; the first is the oversize skip.)
    expect(input.indexOf('decoder.queueInputBuffer(inIndex, 0, sampleSize, extractor.sampleTime, 0)')).toBeLessThan(
      input.lastIndexOf('if (!extractor.advance()) inputExhausted = true'),
    );
    expect(feed).not.toContain('\n              extractor.advance()\n');
    // Highlights.kt twin: every extractor advance is guarded — a
    // false breaks the copy loop instead of re-reading one sample.
    const advances = highlights.match(/ex\.advance\(\)/g) ?? [];
    const guarded = highlights.match(/if \(!ex\.advance\(\)\) break/g) ?? [];
    expect(advances.length).toBeGreaterThan(0);
    expect(guarded).toHaveLength(advances.length);
  });
});
