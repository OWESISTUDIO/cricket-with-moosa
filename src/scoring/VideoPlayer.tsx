import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, View } from 'react-native';
import { fileUri } from '@/store/videoFiles';
import { markBack } from '@/ui/backClaim';
import { OpenAbsorb } from '@/ui/Sheet';
import { Text } from '@/ui/Text';
import { space } from '@/ui/tokens';

/**
 * The app's video player: a full-screen modal with the system's own controls
 * (expo-video). Until the Videos screen, recorded videos were only ever cut,
 * saved to the gallery and shared — nothing played inside the app. The player
 * is made only while a video is open, so the hook always has a real source.
 */
export function VideoPlayerModal({ path, title, onClose }: { path: string | null; title: string; onClose: () => void }) {
  return (
    <Modal visible={!!path} animationType="slide" supportedOrientations={['portrait', 'landscape']} onRequestClose={() => { markBack(); onClose(); }}>
      <View pointerEvents={path ? 'auto' : 'none'} style={{ flex: 1, backgroundColor: '#000' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: space(4), paddingVertical: 12, backgroundColor: '#101B3A' }}>
          <Text style={{ flex: 1, color: '#FFF', fontWeight: '800', fontSize: 16 }} numberOfLines={1}>
            {title}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={() => { markBack(); onClose(); }} style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.16)' }}>
            <Ionicons name="close" size={20} color="#FFF" />
          </Pressable>
        </View>
        {/* Keyed by path: a different video gets a fresh player and a
            fresh status — the old video's error/spinner must not sit
            over the new one. */}
        {path ? <Player key={path} path={path} /> : null}
        <OpenAbsorb open={!!path} />
      </View>
    </Modal>
  );
}

function Player({ path }: { path: string }) {
  const player = useVideoPlayer(fileUri(path), (p) => {
    p.play();
  });
  // A file the player cannot open (deleted under us, a join that never
  // finished) used to sit as a silent black screen with dead controls:
  // say so plainly and offer one retry, which reloads the same file.
  const [status, setStatus] = useState(player.status);
  useEffect(() => {
    const sub = player.addListener('statusChange', ({ status: next }) => setStatus(next));
    // Sync AFTER subscribing: a status change between the first render
    // (where the initial status was read) and this effect — a file that
    // fails to open at once — was emitted to nobody, and the spinner
    // sat over a dead player forever with no error and no retry.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing from the native player, the external system this effect subscribes to.
    setStatus(player.status);
    return () => sub.remove();
  }, [player]);
  const retrying = useRef(false);
  // A retry still loading when the modal closes must not play (or set
  // state) after unmount: the player is released with the component, and
  // play() on it threw into the catch below.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const retry = () => {
    // One reload at a time: a double tap raced two replaceAsync calls,
    // and the loser's rejection painted the error back over a video
    // that had just loaded.
    if (retrying.current) return;
    retrying.current = true;
    setStatus('loading');
    void player
      .replaceAsync(fileUri(path))
      .then(() => {
        if (!mounted.current) return;
        player.play();
        setStatus(player.status);
      })
      .catch(() => {
        if (mounted.current) setStatus('error');
      })
      .finally(() => {
        retrying.current = false;
      });
  };
  return (
    <View style={{ flex: 1 }}>
      <VideoView player={player} nativeControls contentFit="contain" fullscreenOptions={{ enable: true }} style={{ flex: 1 }} />
      {status === 'loading' || status === 'idle' ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color="#FFF" size="large" />
        </View>
      ) : null}
      {status === 'error' ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: space(6), backgroundColor: '#000' }}>
          <Ionicons name="videocam-off-outline" size={40} color="#FFF" />
          <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15, textAlign: 'center' }}>
            This video could not be played. The file may not have finished saving.
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={retry} style={({ pressed }) => ({ paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, backgroundColor: '#FFF', opacity: pressed ? 0.85 : 1 })}>
            <Text style={{ color: '#101B3A', fontWeight: '800' }}>Try again</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
