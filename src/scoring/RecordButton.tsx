import { Ionicons } from '@expo/vector-icons';
import { createAudioPlayer, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@/ui/Text';
import { radius, useColors } from '@/ui/tokens';

// The same clip tapped twice (Play on the voice/players screens) played
// twice over itself; a second request for a clip already playing joins
// the first instead. Different clips may still layer (crowd + name).
const playingClips = new Map<string | number, Promise<void>>();

/** Plays one recorded clip and resolves when it ends (or after a safety timeout). */
export function playClip(uri: string | number): Promise<void> {
  const already = playingClips.get(uri);
  if (already) return already;
  const played = playClipOnce(uri).finally(() => {
    if (playingClips.get(uri) === played) playingClips.delete(uri);
  });
  playingClips.set(uri, played);
  return played;
}

function playClipOnce(uri: string | number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const player = createAudioPlayer(uri);
    const finish = () => {
      if (done) return;
      done = true;
      try {
        player.remove();
      } catch {
        // already gone
      }
      resolve();
    };
    const sub = player.addListener('playbackStatusUpdate', (s) => {
      if (s.didJustFinish) {
        sub.remove();
        finish();
      }
    });
    setTimeout(finish, 12_000);
    try {
      player.play();
    } catch {
      finish();
    }
  });
}

let activeRecorder: object | null = null;

/**
 * Tap to record, tap again to keep it. Asks for the microphone the first time; a short message
 * says why if it is refused.
 */
export function RecordButton({ onDone, label = 'Record', small, disabled }: { onDone: (uri: string) => Promise<void>; label?: string; small?: boolean; disabled?: boolean }) {
  const c = useColors();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: a fast double tap both saw busy=false
  // and recording=false, so prepare/record ran twice (and stop twice).
  const busyRef = useRef(false);
  // Start→Stop swap (36C): the button flips to Stop in the same spot
  // and the busy claim releases while recording, so a start double
  // tap stopped at once and kept an empty clip.
  const startedAt = useRef(0);
  // Reverse swap (37C): Stop flips back to Record in the same spot —
  // a fast stop released the busy claim inside the double tap, whose
  // second tap started recording again.
  const stoppedAt = useRef(0);
  const [note, setNote] = useState<string | null>(null);
  // One recording at a time across EVERY RecordButton: the voice screen
  // mounts one per moment and Players one per player, each with its own
  // recorder — starting a second while the first ran made them fight
  // over the shared audio mode (stopping either set allowsRecording
  // false under the other) and both clips captured the same speech.
  const tokenRef = useRef<object>({});
  useEffect(
    () => () => {
      // Leaving mid-recording (Back) used to abandon the recorder with
      // allowsRecording still on for the rest of the app session.
      if (activeRecorder === tokenRef.current) {
        activeRecorder = null;
        void recorder.stop().catch(() => undefined);
        void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
      }
    },
    [recorder],
  );

  const toggle = async () => {
    if (busyRef.current || disabled) return;
    if (recording && Date.now() - startedAt.current < 1000) return;
    if (!recording && Date.now() - stoppedAt.current < 1000) return;
    const token = tokenRef.current;
    if (!recording && activeRecorder && activeRecorder !== token) {
      setNote('Stop the other recording first');
      return;
    }
    if (!recording) activeRecorder = token;
    const wasRecording = recording;
    let started = false;
    busyRef.current = true;
    setBusy(true);
    setNote(null);
    try {
      if (!recording) {
        const p = await requestRecordingPermissionsAsync();
        if (!p.granted) {
          setNote('Microphone permission needed');
          return;
        }
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        recorder.record();
        startedAt.current = Date.now();
        started = true;
        setRecording(true);
      } else {
        await recorder.stop();
        stoppedAt.current = Date.now();
        setRecording(false);
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        if (recorder.uri) await onDone(recorder.uri);
      }
    } catch {
      // 38C: a failed stop flips Stop back to Record with no stamp —
      // the stop double tap restarted recording over the kept clip's
      // moment. Stamp the reverse swap on the failure path too.
      if (wasRecording) stoppedAt.current = Date.now();
      setRecording(false);
      setNote('Could not record');
    } finally {
      // Keep the claim while actually recording; release it on stop, on
      // a refused/failed start, and never steal another button's claim.
      if ((wasRecording || !started) && activeRecorder === token) activeRecorder = null;
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={{ alignItems: 'flex-start', gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={recording ? 'Stop recording' : label}
        accessibilityState={{ disabled: !!disabled }}
        disabled={disabled}
        onPress={() => void toggle()}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: small ? 6 : 9,
          paddingHorizontal: small ? 10 : 14,
          borderRadius: radius.pill,
          backgroundColor: recording ? c.live : c.primarySoft,
          opacity: busy || disabled ? 0.6 : 1,
          transform: [{ scale: pressed ? 0.96 : 1 }],
        })}
      >
        <Ionicons name={recording ? 'stop' : 'mic'} size={small ? 15 : 18} color={recording ? '#FFFFFF' : c.primary} />
        <Text style={{ color: recording ? '#FFFFFF' : c.primary, fontWeight: '700', fontSize: small ? 12 : 14 }}>{recording ? 'Stop' : label}</Text>
      </Pressable>
      {note ? <Text style={{ color: c.danger, fontSize: 12 }}>{note}</Text> : null}
    </View>
  );
}
