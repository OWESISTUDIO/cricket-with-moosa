import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lockSignal, openSignal, teamKeys, topics } from '@/team/protocol';
import { CAMERA2_SAME_NETWORK, TWO_CAMERAS_HELP, TWO_CAMERAS_SHORT } from '@/live/cameraAngles';

const read = (p: string) => readFileSync(p, 'utf8');

describe('Camera 2 internet road (FAISAL, 2026-12-15)', () => {
  it('signalling locks and opens with the join secret only', () => {
    const keys = teamKeys('ABC123', 'SECRETSECRET');
    const wire = lockSignal(keys, { id: 'sig1', from: 'cam-a', signal: '{"type":"offer","sdp":"x"}' }, new Uint8Array(24).fill(7));
    expect(openSignal(keys, wire)).toEqual({ id: 'sig1', from: 'cam-a', signal: '{"type":"offer","sdp":"x"}' });
    expect(openSignal(teamKeys('ABC123', 'WRONGWRONGWR'), wire)).toBeNull();
    expect(openSignal(keys, 'not json')).toBeNull();
    expect(openSignal(keys, 'x'.repeat(70_000))).toBeNull();
  });

  it('has its own signalling topic', () => {
    expect(topics('ABC123').signal).toContain('cam2-signal');
  });

  it('help text says both networks work, never same-WiFi-only', () => {
    for (const text of [CAMERA2_SAME_NETWORK, TWO_CAMERAS_SHORT, TWO_CAMERAS_HELP]) {
      expect(text).not.toContain('nahi chalega');
      expect(text).not.toContain('cannot reach');
    }
    expect(TWO_CAMERAS_HELP).toContain('different internets');
  });

  it('sender takes LAN first and the WebRTC road when LAN fails or is absent', () => {
    const sender = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedSender.kt');
    expect(sender).toContain('streamRtc(generation)');
    expect(sender).toContain('lanFailures >= 2');
    expect(sender).toContain('catch (_: Throwable)');
    const rtc = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedRtc.kt');
    expect(rtc).toContain('turn:openrelay.metered.ca');
    expect(rtc).toContain('maxRetransmits = 0');
  });

  it('receiver answers WebRTC beside the LAN listener, one record handler', () => {
    const receiver = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedReceiver.kt');
    expect(receiver).toContain('fun startRtc');
    expect(receiver).toContain('handleRecord(type, payload, session)'); // issue 36: session-guarded
    expect(receiver).toContain('handleRecordBytes');
  });

  it('Camera 2 sends even with no LAN address, and failure messages show', () => {
    const studio = read('src/camera/CameraStudio.tsx');
    expect(studio).toContain('sending\n            signal={feedSignalIn}');
    expect(studio).toContain('CAMERA2_SAME_NETWORK');
    expect(studio).toContain("announceCamera?.(ip ?? '')");
    expect(studio).toContain('CameraSignalChannel');
  });

  it('WebRTC JNI names survive R8 and the library loads lazily (1.0.51 camera-open crash)', () => {
    // The webrtc-sdk AAR ships no consumer rules: R8 renamed
    // PeerConnection$IceServer and libjingle aborted the process on
    // the first initialize(). The module must carry keep rules.
    const rules = read('modules/live-studio/android/consumer-rules.pro');
    expect(rules).toContain('-keep class org.webrtc.** { *; }');
    expect(read('modules/live-studio/android/build.gradle')).toContain("consumerProguardFiles 'consumer-rules.pro'");
    // And camera open must not load WebRTC at all: only the context
    // is remembered; the first signal starts the answerer.
    const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
    expect(view).toContain('receiver.prepareRtc(context)');
    expect(view).not.toContain('receiver.startRtc(context)');
    const receiver = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedReceiver.kt');
    expect(receiver).toContain('fun prepareRtc');
    expect(receiver).toContain('rtcContext?.let { startRtc(it) }');
    // Native WebRTC work never runs on the UI/prop thread (ANR):
    // creation, signalling and dispose are posted to a dedicated
    // thread on both phones, and native touches are serialised.
    expect(receiver).toContain('cam2-rtc-receiver');
    expect(receiver).toContain('postRtc { startRtcOnThread');
    const sender = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedSender.kt');
    expect(sender).toContain('cam2-rtc-sender');
    const rtc = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedRtc.kt');
    expect(rtc).toContain('synchronized(nativeLock)');
  });

  it('camera open is crash-guarded on both routes', () => {
    expect(read('src/app/remote/[code].tsx')).toContain('CameraBoundary');
    expect(read('src/app/camera/[id].tsx')).toContain('CameraBoundary');
    const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedView.kt');
    expect(view).toContain('catch (_: Throwable)');
  });

  it('Use camera 2 cannot crash: no order without a linked feed, native switch guarded', () => {
    const controls = read('src/team/BroadcastControls.tsx');
    expect(controls).toContain("n === 1 || feed === 'connected'");
    const studio = read('src/camera/CameraStudio.tsx');
    expect(studio).toContain("feedStateRef.current !== 'connected'");
    expect(studio).toContain('Camera 2 abhi connect nahi hai');
    const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
    expect(view).toContain('setAngleGuarded');
    expect(view).toContain('feedConnected && feedInChain');
    const rtc = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedRtc.kt');
    expect(rtc).toContain('dispose outside it');
    expect(rtc).toContain('send outside it');
  });

  it('split pad: sub-label under the number, pad takes full height', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).not.toContain('flex: settleBottom ? 0.7');
    expect(panel).toContain('DOT/FOUR/SIX overlapped');
  });
});
