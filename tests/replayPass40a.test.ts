/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 40A (recording/native): NEW leaks/teardown past 39A's
 * codec/socket/surface leaks, rebind surface and surfaceDestroyed
 * gate. This sweep was for owners that never released at all and
 * async callbacks landing after teardown:
 *
 * CameraFeedView returned true from onSurfaceTextureDestroyed —
 * taking ownership of the SurfaceTexture — and nobody released
 * it; the sender kept repeating into the dead texture, and a
 * recreated surface opened a second camera device/session over
 * the first. The sender also had no terminal state: an open or
 * configure callback landing after stop() installed a device/
 * session nobody would close, onDisconnected/onError closed only
 * the device (session/encoder/surface held), onConfigureFailed
 * never closed its session, a startEncoder throw escaped
 * restartSession and killed the camera thread's looper (stop
 * cleanup queued forever), Handler.post returning false on the
 * quit looper silently dropped cleanup, and a send loop retired
 * by stopSending revived when a quick restart flipped `sending`
 * back on — two loops fighting over the socket.
 *
 * The receiver accepted a Surface after stop() (a surfaceReady
 * post landing late) and leaked it, configured a decoder as
 * stop() ran that readLoop's finally only released through
 * markLost — which stop() had disarmed by clearing connected —
 * and an accept() failure while running stranded the bound
 * listener holding the port for the process's life.
 *
 * BallSpeedDetect's track scan/format reads sat outside any
 * finally, leaking the extractor on a throw. LogoBg never
 * recycled its decoded/copy/cleaned bitmaps and left a truncated
 * PNG in cache on a failed compress. ScorePainter decoded logo
 * files at native size into an uncapped cache. LiveService
 * guarded only startForeground, so a notification-build throw
 * escaped before foregrounding. CleanTap/Grade re-init on the
 * same GL context overwrote program/ScreenRender unreleased
 * (Grade's init was also unguarded). ensureFeedFilterInChain
 * overwrote a filter whose addFilter had failed, and
 * attachOverlay left feedFilter pointing at the filter
 * clearFilters had just released. LiveStudioView.release never
 * removed its surface holder callback.
 *
 * Audited clean: CleanRecorder piece/muxer/encoder teardown,
 * Highlights extractor/muxer finallys, FileAudioFeed codec/
 * extractor/AFD finallys, ad/replay player+filter teardown,
 * sender socket/queue finally, receiver bind-retry closes (39A).
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const feedView = read(dir + 'CameraFeedView.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');

describe('pass 40A recording/native', () => {
  it('pass 39A invariants still hold', () => {
    expect(receiver).toContain('try { codec?.release() } catch');
    expect(receiver).toContain('try { candidate.close() } catch');
    expect(sender.match(/try \{ previewSurface\?\.release\(\) \} catch/g)).toHaveLength(2);
    expect(view).toContain('if (wantLive && try { camera.isStreaming } catch (_: Exception) { false }) {');
  });

  it('the destroyed feed texture is owned and released by the sender', () => {
    const destroyed = feedView.slice(feedView.indexOf('onSurfaceTextureDestroyed'));
    expect(destroyed).toContain('sender.detachPreview(texture)');
    expect(destroyed).toContain('return true');
    const detach = sender.slice(sender.indexOf('fun detachPreview'), sender.indexOf('fun startSending'));
    // Session closed and preview surface released before the texture.
    // (Pass 42A: a stale detach releases only its own texture first,
    // so the current texture's release is the last one in the body.)
    expect(detach.indexOf('session?.close()')).toBeLessThan(detach.lastIndexOf('texture.release()'));
    expect(detach.indexOf('surfaceToRelease?.release()')).toBeLessThan(detach.lastIndexOf('texture.release()'));
    expect(detach).toContain('if (previewTexture !== texture)');
  });

  it('a recreated feed surface reuses the device instead of leaking a second one', () => {
    const start = sender.slice(sender.indexOf('fun startPreview'), sender.indexOf('fun detachPreview'));
    expect(start).toContain('if (cameraDevice != null) restartSession(previewOnly = !sending.get())');
    expect(start).toContain('else if (!cameraOpening) openCamera()');
    expect(sender).toContain('cameraOpening = true');
  });

  it('sender callbacks landing after stop close what they brought', () => {
    expect(sender).toContain('if (stopped || previewTexture == null) {');
    expect(sender).toContain('if (stopped || generation != sessionGeneration.get() || previewTexture !== texture) {');
    // Configure failure and repeating-request failure close the session.
    expect(sender.match(/try \{ captureSession\.close\(\) \} catch/g)).toHaveLength(3);
    // Disconnect/error tear down session/encoder/surface, not only the device.
    expect(sender.match(/val wasCurrent = cameraDevice === device/g)).toHaveLength(2);
    expect(sender.match(/try \{ stopEncoder\(\) \} catch/g)!.length).toBeGreaterThanOrEqual(4);
  });

  it('an encoder refusal cannot kill the camera thread, and dead-looper posts run inline', () => {
    const restart = sender.slice(sender.indexOf('private fun restartSession'), sender.indexOf('// ---- encoder'));
    expect(restart).toContain('try {\n        startEncoder()');
    expect(restart).toContain('notifyStatus("failed", "Could not start the Camera 2 encoder")');
    expect(sender).toContain('val posted = try { cameraHandler.post(block) } catch (_: Exception) { false }');
    expect(sender).not.toContain('cameraHandler.post {');
    expect(sender).toContain('postCamera(cleanup)');
  });

  it('a retired send loop cannot revive on a quick restart', () => {
    expect(sender).toContain('val generation = sendGeneration.incrementAndGet()');
    expect(sender).toContain('while (sending.get() && sendGeneration.get() == generation)');
    const stopSending = sender.slice(sender.indexOf('fun stopSending'), sender.indexOf('fun stop()'));
    expect(stopSending).toContain('sendGeneration.incrementAndGet()');
    expect(sender).toContain('private fun streamTo(host: String, port: Int, generation: Int)');
  });

  it('the receiver releases a surface attached after stop and a decoder configured during stop', () => {
    const attach = receiver.slice(receiver.indexOf('fun attachSurface'), receiver.indexOf('fun start(port: Int)'));
    expect(attach.indexOf('if (stopped)')).toBeLessThan(attach.indexOf('this.surface = surface'));
    expect(attach).toContain('try { surface?.release() } catch');
    const configure = receiver.slice(receiver.indexOf('private fun configureDecoder'), receiver.indexOf('private fun markLost'));
    expect(configure).toContain('if (stopped || !running.get()) return false');
    expect(configure.indexOf('if (stopped || !running.get()) {')).toBeGreaterThan(configure.indexOf('created.start()'));
    const readLoop = receiver.slice(receiver.indexOf('private fun readLoop'), receiver.indexOf('private fun queueFrame'));
    expect(readLoop.indexOf('try { releaseDecoder() } catch')).toBeLessThan(readLoop.indexOf('if (connected) markLost'));
  });

  it('an accept failure closes the bound listener instead of holding the port', () => {
    expect(receiver).toContain('if (running.get()) acceptFailed = true');
    const start = receiver.slice(receiver.indexOf('fun start(port: Int)'), receiver.indexOf('fun stop()'));
    const fin = start.slice(start.indexOf('} finally {'));
    expect(fin).toContain('try { server?.close() } catch');
    expect(fin).toContain('server = null');
    expect(fin).toContain('client = null');
    expect(fin).toContain('acceptFailed && wasRunning && !stopped');
  });

  it('ball-speed sampling releases extractor and codec on every path', () => {
    const ball = read(dir + 'BallSpeedDetect.kt');
    const decode = ball.slice(ball.indexOf('private fun decodeFrames'), ball.indexOf('Luminance grid'));
    expect(decode).toContain('var codec: MediaCodec? = null');
    expect(decode.indexOf('extractor.getTrackFormat(i)')).toBeGreaterThan(decode.indexOf('try {'));
    const fin = decode.slice(decode.lastIndexOf('} finally {'));
    expect(fin).toContain('try { codec?.stop() } catch');
    expect(fin).toContain('try { codec?.release() } catch');
    expect(fin).toContain('try { extractor.release() } catch');
  });

  it('logo background removal recycles its bitmaps and deletes a failed PNG', () => {
    const logo = read(dir + 'LogoBg.kt');
    expect(logo).toContain('try { cleaned?.recycle() } catch');
    expect(logo).toContain('try { if (bitmap !== decoded) bitmap?.recycle() } catch');
    expect(logo).toContain('try { decoded?.recycle() } catch');
    expect(logo).toContain('if (!written) {');
    expect(logo).toContain('try { outFile?.delete() } catch');
  });

  it('the painter logo cache is bounded in decode size and count', () => {
    const painter = read(dir + 'ScorePainter.kt');
    const logo = painter.slice(painter.indexOf('private fun logoBitmap'), painter.indexOf('private fun drawLogo'));
    expect(logo).toContain('inJustDecodeBounds = true');
    expect(logo).toContain('inSampleSize = sample');
    expect(logo).not.toContain('else BitmapFactory.decodeFile(file)');
    expect(logo).toContain('while (logoCache.size > 8)');
  });

  it('the live service foregrounds or stops, and removes its notification on destroy', () => {
    const service = read(dir + 'LiveService.kt');
    const start = service.slice(service.indexOf('override fun onStartCommand'), service.indexOf('override fun onDestroy'));
    expect(start.indexOf('try {')).toBeLessThan(start.indexOf('createNotificationChannel'));
    expect(start).toContain('try { stopSelf() } catch (_: Exception) {}');
    expect(service).toContain('stopForeground(Service.STOP_FOREGROUND_REMOVE)');
  });

  it('GL filter re-init releases only same-context resources', () => {
    const tap = read(dir + 'CleanTapFilter.kt');
    expect(tap).toContain('if (initContext != null && initContext === currentContext) {');
    expect(tap).toContain('try { screenRender?.release() } catch');
    const grade = read(dir + 'GradeFilterRender.kt');
    expect(grade).toContain('if (initContext != null && initContext === currentContext && program != -1) {');
    expect(grade).toContain('program = GlUtil.createProgram(VERTEX_SHADER, FRAGMENT_SHADER)');
    expect(grade.indexOf('try {')).toBeLessThan(grade.indexOf('program = GlUtil.createProgram'));
  });

  it('the feed filter is reused after a failed add and dropped after clearFilters', () => {
    const ensure = view.slice(view.indexOf('private fun ensureFeedFilterInChain'), view.indexOf('private fun removeFeedFilterFromChain'));
    expect(ensure).toContain('val existingFilter = feedFilter');
    expect(ensure.indexOf('val existingFilter = feedFilter')).toBeLessThan(ensure.indexOf('filter = SurfaceFilterRender')); // lateinit since pass 42A identity guard
    const attach = view.slice(view.indexOf('private fun attachOverlay'), view.indexOf('private fun graphicInsertIndex'));
    expect(attach.indexOf('gl.clearFilters()')).toBeLessThan(attach.indexOf('feedFilter = null'));
    expect(attach.indexOf('feedFilter = null')).toBeLessThan(attach.indexOf('ensureFeedFilterInChain(1)'));
  });

  it('view release removes its surface holder callback', () => {
    const release = view.slice(view.indexOf('fun release()'));
    expect(release).toContain('try { glView.holder.removeCallback(this) } catch');
  });
});
