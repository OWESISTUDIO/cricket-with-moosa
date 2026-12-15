import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { POSTER_H, POSTER_W, TournamentPoster } from '@/poster/Poster';
import { tournamentPosterData } from '@/poster/posterData';
import { stateOf, useMatches } from '@/store/matches';
import { useTournament } from '@/store/tournaments';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Button, Empty, Screen } from '@/ui/kit';
import { snapshot } from '@/ui/snapshot';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

/**
 * A tournament poster, ready to send: the teams, what comes next (or the top of
 * the table), and the champion when there is one — captured at three times the
 * drawn size, so the PNG that leaves is 1080×1920, the WhatsApp status size.
 * Download and Share work exactly like the match poster's.
 */
function TournamentPosterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const t = useTournament(id);
  const matches = useMatches();
  const [sharing,setSharing]=useState(false);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: Download and Share are separate Buttons,
  // so tapping one then the other fast ran both captures/share sheets
  // before the busy state disabled either.
  const busyRef = useRef(false);
  useBackLayer(() => busyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [msg, setMsg] = useState<string | null>(null);
  const shot = useRef<ComponentRef<typeof View> | null>(null);

  const data = useMemo(() => {
    if (!t) return null;
    const byId = new Map(matches.map((m) => [m.setup.id, m]));
    return tournamentPosterData(t, (mid) => {
      const m = byId.get(mid);
      return m ? stateOf(m) : undefined;
    });
  }, [t, matches]);

  const goBack = () => { if (busyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/tournaments' as never); };
  if (!t || !data) {
    return (
      <Screen nav="tournaments">
        <Empty emoji="🔎" action={<Button title="My tournaments" onPress={()=>router.replace('/tournaments')}/>} title="Tournament not found"  text="It may have been deleted." />
      </Screen>
    );
  }

  const fileBase = (t.name || 'tournament').replace(/[^\w -]+/g, '').trim() || 'tournament';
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
      await MediaLibrary.Asset.create(uri);
      return 'Poster saved to your gallery.';
    });

  const share = () =>
    run(async () => {
      setSharing(true);
      const uri = await capture();
      if (Platform.OS !== 'web') {
        if (!(await Sharing.isAvailableAsync())) return 'Sharing is not available on this phone.';
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share tournament poster' });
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
    <Screen nav="tournaments">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={busy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Tournament Poster</Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>The tournament, ready to announce</Text>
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
          <TournamentPoster data={data} />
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
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function TournamentPosterScreenRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <TournamentPosterScreen key={params.id ?? ''} />;
}
