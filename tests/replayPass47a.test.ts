/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 47A (recording/native): fresh permutations in the native lane.
 * Baseline kotlinc over the whole module was clean (0 errors) before
 * this pass and is clean after it — 46A's compile regressions stay
 * fixed; no new compile break was found or introduced.
 *
 * EXIF (the big one): BitmapFactory ignores EXIF orientation, so a
 * camera JPEG logo — upright in the app's own Image — drew sideways
 * in every native path: the logo cleaner (whose cleaned PNG then
 * replaced the original turned), the view's file/stream/bytes logo
 * decoders, and the painter's badge cache. All apply it now.
 * Neighbours: the sponsor bug decoded only file paths (a content:/
 * data: bug vanished from native-painted frames — it uses the team
 * logo decoder now); the sponsor ad video was the one path still
 * stripping file:// raw, so an ad in a folder with a space never
 * opened for player or file-audio; the painter's logo cache keyed
 * unbounded path strings.
 *
 * Feed: the LAN scan accepted a VPN tunnel's site-local address as
 * the LAN address (mobile data + VPN, Camera 2 dialling an address
 * no local phone holds); the receiver claimed connected on SPS/PPS/
 * SEI alone, switching angle 2 to black for a sender that never
 * sent a picture (its parameter-set spam kept the watchdog fed) —
 * picture NALs only now; its feed size/rotation were plain vars
 * read on the GL thread. Sender: a portrait size in the stream
 * configuration list out-area'd every landscape rung and encoded a
 * tall picture the header turned again. Camera 2 view: surface
 * callbacks called setTransform/startPreview unguarded on main.
 *
 * File audio: the first audio track won even when this phone had
 * no decoder for it (TrueHD/DTS ahead of AAC reported no-audio);
 * the first decodable track wins now. Module: NaN/Infinity segment
 * doubles became 0/Long.MAX_VALUE cuts instead of being dropped.
 * Painters: a long moment sub-line ran off both edges and the duck
 * name plate grew wider than the frame; both shrink to fit.
 * CleanRecorder: a non-positive configured size/fps/bitrate built
 * a muxer and failed the whole ladder instead of refusing plainly.
 * Ball speed: a duration near Long.MAX_VALUE seeked past the file
 * and measured nothing.
 *
 * Audited clean this pass: wire split/reader, tap EGL restore,
 * grade blank sampling, highlights cut/join ranking, clean piece
 * timeline/rebase, lens candidate walk, stream watchdog, replay
 * ladder/watchdogs, ad player guards.
 * Native code cannot compile in this repo's tests, so the
 * invariants are pinned here like earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const logo = read(dir + 'LogoBg.kt');
const painter = read(dir + 'ScorePainter.kt');
const moduleKt = read(dir + 'LiveStudioModule.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const feedView = read(dir + 'CameraFeedView.kt');
const fileAudio = read(dir + 'FileAudioFeed.kt');
const moment = read(dir + 'MomentPainter.kt');
const lane = read(dir + 'LanePainter.kt');
const recorder = read(dir + 'CleanRecorder.kt');
const ball = read(dir + 'BallSpeedDetect.kt');

describe('pass 47A recording/native', () => {
  it('EXIF orientation applied in logo cleaner, view decoders and painter badges', () => {
    expect(logo).toContain('ExifInterface(stream)');
    expect(logo).toContain('ORIENTATION_ROTATE_90');
    expect(view).toContain('private fun applyExif(');
    expect(view).toContain('applyExif(decoded, exifOrientationFile(path))');
    expect(view).toContain('applyExif(decoded, orientation)');
    expect(painter).toContain('ExifInterface(file)');
    // The ad video was the last raw file:// strip.
    expect(view).not.toContain('val path = uri.removePrefix("file://")');
    expect(view).toContain('android.net.Uri.parse(uri).path ?: uri.removePrefix("file://") else uri');
  });

  it('sponsor bug decodes every logo kind; painter cache keys bounded', () => {
    const bug = view.slice(view.indexOf('fun setSponsorBug'), view.indexOf('private fun runStinger'));
    expect(bug).toContain('decodeTeamLogo(uri)');
    expect(painter).toContain('path.length > 4096');
  });

  it('LAN scan skips VPN interfaces; module drops non-finite segments', () => {
    expect(moduleKt).toContain('nic.isVirtual || nic.isPointToPoint');
    expect(moduleKt).toContain('it[0].isFinite() && it[1].isFinite()');
    expect(moduleKt).toContain('takeIf { it.isFinite() }');
  });

  it('receiver claims connected on picture NALs only; feed size volatile', () => {
    expect(receiver).toContain('if (!connected && queued && nalType == 5 && sps != null && pps != null)');
    expect(receiver).toContain('@Volatile private var feedWidth');
    expect(receiver).toContain('@Volatile private var feedRotation');
  });

  it('sender prefers landscape sizes; Camera 2 surface callbacks guarded', () => {
    expect(sender).toContain('it.width <= 1280 && it.height <= it.width');
    expect(feedView).toContain('try { textureView.setTransform(sender.previewTransform(width, height)) } catch');
    expect(feedView).toContain('try { sender.startPreview(texture) } catch');
    // No unguarded transform call remains in the surface callbacks.
    expect(feedView.split('textureView.setTransform(sender.previewTransform').length - 1).toBe(3);
    expect(feedView).not.toContain('\n    textureView.setTransform');
  });

  it('file audio picks the first decodable audio track', () => {
    expect(fileAudio).toContain('findDecoderForFormat(opened.getTrackFormat(index))');
    expect(fileAudio).toContain('audioTracks.firstOrNull()');
  });

  it('moment sub-line and duck plate shrink to fit', () => {
    expect(moment).toContain('textWidth > W * 0.94f');
    expect(lane).toContain('min(360f * s, (right - left) * 0.6f)');
    expect(lane).toContain('text(labelSize,');
  });

  it('clean recorder refuses a non-positive config; ball-speed duration bounded', () => {
    expect(recorder).toContain('cfg.width <= 0 || cfg.height <= 0 || cfg.fps <= 0 || cfg.bitrate <= 0');
    expect(ball).toContain('durationUs.coerceIn(0L, 7L * 24 * 60 * 60 * 1000 * 1000)');
  });
});
