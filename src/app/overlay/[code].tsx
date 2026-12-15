import { useEffect } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Platform, View } from 'react-native';
import { Text } from '@/ui/Text';
import { ScoreBar } from '@/design/ScoreBar';
import { useLive } from '@/live/useLive';

/**
 * For OBS / Streamlabs "browser source": a transparent page with only the scoreboard, so the
 * camera shows through. `?design=<id>` overrides the match's design for this stream only and
 * `?pos=top` puts the scoreboard at the top instead of the bottom.
 */
export default function Overlay() {
  const { code, design, pos } = useLocalSearchParams<{ code: string; design?: string; pos?: string }>();
  const live = useLive(code);

  // The OBS browser source sits over the camera picture: keep the page transparent.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
    const before = document.body.style.background;
    document.body.style.background = 'transparent';
    // 51C: restore on leave — in the web app this page is one route of
    // the SPA, and the transparent body stayed under every later screen.
    return () => { document.body.style.background = before; };
  }, []);

  return (
    <View style={{ flex: 1, justifyContent: pos === 'top' ? 'flex-start' : 'flex-end', padding: 24, paddingTop: pos === 'top' ? 140 : 24, backgroundColor: 'transparent' }}>
      {live.status === 'live' ? (
        <ScoreBar
          state={live.state}
          designId={design ?? live.snapshot.designId}
          teamColours={live.snapshot.teamColours}
          venue={live.snapshot.venue ?? null}
        />
      ) : (
        <Text style={{ color: '#FFFFFF', opacity: 0.6, textAlign: 'center' }}>
          {live.status === 'waiting' ? `Waiting for ${code ?? ''}…` : 'Connecting…'}
        </Text>
      )}
    </View>
  );
}
