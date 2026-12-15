import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { POSTER_H, POSTER_W, ResultPoster, UpcomingPoster } from '@/poster/Poster';
import { resultPosterData, upcomingPosterData } from '@/poster/posterData';
import { stateOf, useMatch } from '@/store/matches';
import { useTournament } from '@/store/tournaments';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Button, Empty, Screen } from '@/ui/kit';
import { snapshot } from '@/ui/snapshot';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

/**
 * A match poster, ready to send: the poster itself at its true size, with
 * Download (into the gallery on a phone, a file in a browser) and Share (the
 * share sheet) under it. The picture is captured at three times the drawn
 * size, so the PNG that leaves is 1080×1920 — the WhatsApp status size.
 */
function MatchPoster() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  const c = useColors();
  const match = useMatch(id);
  const tournament = useTournament(match?.tournament?.id ?? '');
  const state = useMemo(() => (match ? stateOf(match) : null), [match]);
  const [sharing,setSharing]=useState(false);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: Download and Share are separate Buttons,
  // so tapping one then the other fast ran both captures/share sheets
  // before the busy state disabled either.
  const busyRef = useRef(false);
  useBackLayer(() => busyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [msg, setMsg] = useState<string | null>(null);
  const shot = useRef<ComponentRef<typeof View> | null>(null);

  const goBack = () => { if (busyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  if (!match || !state) {
    return (
      <Screen>
        <Empty emoji="🔎" title="Match not found" text="It may have been deleted." />
      </Screen>
    );
  }

  const result = resultPosterData(match, state, tournament?.logoUrl, tournament?.name);
  const showResult = kind === 'result' && result !== null;
  const upcoming = upcomingPosterData(match, tournament?.logoUrl, tournament?.name);
  const fileBase = (match.setup.title || 'match').replace(/[^\w -]+/g, '').trim() || 'match';

  const capture = (): Promise<string> => snapshot(shot.current, { width: POSTER_W, height: POSTER_H }, 3);

  const run = async (job: () => Promise<string | null>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMsg(null);
    try {
      setMsg(await job());
    } catch {
      setMsg('Could not make the poster. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);setSharing(false);
    }
  };

  const webDownload = (uri: string) => {
    const a = document.createElement('a');
    a.href = uri;
    a.download = `${fileBase}-poster.png`;
    a.click();
  };

  const download = () =>
    run(async () => {
      const uri = await capture();
      if (Platform.OS === 'web') {
        webDownload(uri);
        return 'Poster downloaded.';
      }
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) return 'Gallery permission needed to save the poster — or use Share.';
      // saveToLibraryAsync was removed from the main entry in expo-media-library 58 (it throws);
      // Asset.create is the replacement (same as the scorecard images).
      await MediaLibrary.Asset.create(uri);
      return 'Poster saved to your gallery.';
    });

  const share = () =>
    run(async () => {
      setSharing(true);
      const uri = await capture();
      if (Platform.OS !== 'web') {
        if (!(await Sharing.isAvailableAsync())) return 'Sharing is not available on this phone.';
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share match poster' });
        return null;
      }
      const blob = await (await fetch(uri)).blob();
      const file = new File([blob], `${fileBase}-poster.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try {await navigator.share({files:[file]});} catch(e){if(e instanceof Error && e.name==='AbortError')return null;return 'Sharing failed. Use Download to save a copy.';}
        return null;
      }
      webDownload(uri);
      return 'Poster downloaded.';
    });

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={busy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Match Poster</Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>{showResult ? 'The result, ready to announce' : 'The match, ready to announce'}</Text>
        </View>
      </View>

      <View style={{ alignItems: 'center' }}>
        <View
          testID="poster-canvas"
          ref={(v) => {
            shot.current = v;
          }}
          collapsable={false}
          style={{ shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 8 }}
        >
          {showResult && result ? <ResultPoster data={result} /> : <UpcomingPoster data={upcoming} />}
        </View>
        <Text style={{ color: c.muted, fontSize: 12, marginTop: space(3) }}>1080 × 1920 · WhatsApp status size</Text>
      </View>

      {msg ? (
        <Text style={{ color: c.text, textAlign: 'center', marginTop: space(3), fontWeight: '600' }}>{msg}</Text>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space(3), marginTop: space(4) }}>
        <View style={{ flex: 1 }}>
          <Button title={busy&&!sharing ? 'Making…' : 'Download'} icon={<Ionicons name="download" size={19} color="#FFFFFF" />} disabled={busy} onPress={() => void download()} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title={sharing?'Sharing…':'Share'} tone="secondary" icon={<Ionicons name="share-social" size={19} color={c.text} />} disabled={busy} onPress={() => void share()} />
        </View>
      </View>
    </Screen>
  );
}

/**
 * 44C: identity keying (see the other param screens): a param swap
 * reuses this component, carrying the previous identity's state in.
 */
export default function MatchPosterRoute() {
  const params = useLocalSearchParams<{ id?: string; kind?: string }>();
  return <MatchPoster key={`${params.id ?? ''}|${params.kind ?? ''}`} />;
}
