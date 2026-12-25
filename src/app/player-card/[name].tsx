import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { PlayerCard, POSTER_H, POSTER_W } from '@/poster/Poster';
import { playerCardData } from '@/poster/posterData';
import { usePlayerLinks } from '@/team/playerLinks';
import { useTeams } from '@/team/teams';
import { stateOf, useMatches } from '@/store/matches';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Button, Empty, Screen } from '@/ui/kit';
import { snapshot } from '@/ui/snapshot';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

/**
 * A player's career stats card (item 58), ready to send: his career-in-app
 * numbers from every match stored on this phone, captured at three times
 * the drawn size (1080×1920, WhatsApp status size). Download and Share work
 * exactly like the other posters.
 */
function PlayerCardScreen() {
  const { name,matchId } = useLocalSearchParams<{ name: string; matchId?:string }>();
  const c = useColors();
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

  const links = usePlayerLinks();
  const rosterTeams = useTeams();
  const data = useMemo(() => {
    if (!name) return null;
    const states = matches.filter(m=>!matchId||m.setup.id===matchId).sort((a, b) => a.createdAt - b.createdAt).map(stateOf);
    let decoded = name; // 51C: '%' in a name threw URIError (see player screen)
    try { decoded = decodeURIComponent(name); } catch { /* keep raw */ }
    return playerCardData(decoded, states, matchId?[]:links, rosterTeams);
  }, [name, matches, links,matchId,rosterTeams]);

  const goBack = () => { if (busyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/stats' as never); };
  if (!data) {
    return (
      <Screen nav="matches">
        <Stack.Screen options={{ headerShown: false }} />
        <Empty emoji="🔎" title="Player not found" text="No recorded match for this player on this phone." />
      </Screen>
    );
  }

  const fileBase = data.name.replace(/[^\w -]+/g, '').trim() || 'player';
  const capture = (): Promise<string> => snapshot(shot.current, { width: POSTER_W, height: POSTER_H }, 3);

  const run = async (job: () => Promise<string | null>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMsg(null);
    try {
      setMsg(await job());
    } catch {
      setMsg('Could not make the card. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);setSharing(false);
    }
  };

  const webDownload = (uri: string) => {
    const a = document.createElement('a');
    a.href = uri;
    a.download = `${fileBase}-stats-card.png`;
    a.click();
  };

  const download = () =>
    run(async () => {
      const uri = await capture();
      if (Platform.OS === 'web') {
        webDownload(uri);
        return 'Card downloaded.';
      }
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) return 'Gallery permission needed to save the card — or use Share.';
      await MediaLibrary.Asset.create(uri);
      return 'Card saved to your gallery.';
    });

  const share = () =>
    run(async () => {
      setSharing(true);
      const uri = await capture();
      if (Platform.OS !== 'web') {
        if (!(await Sharing.isAvailableAsync())) return 'Sharing is not available on this phone.';
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share player stats card' });
        return null;
      }
      const blob = await (await fetch(uri)).blob();
      const file = new File([blob], `${fileBase}-stats-card.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try {await navigator.share({files:[file]});} catch(e){if(e instanceof Error && e.name==='AbortError')return null;return 'Sharing failed. Use Download to save a copy.';}
        return null;
      }
      webDownload(uri);
      return 'Card downloaded.';
    });

  return (
    <Screen nav="matches">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={busy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Stats Card</Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>{data.name} — career in this app</Text>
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
          <PlayerCard data={data} />
        </View>
        <Text style={{ color: c.muted, fontSize: 12, marginTop: space(3) }}>1080 × 1920 · WhatsApp status size</Text>
      </View>

      {msg ? (
        <Text style={{ color: c.text, textAlign: 'center', marginTop: space(3), fontWeight: '600' }}>{msg}</Text>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space(3), marginTop: space(4) }}>
        <View style={{ flex: 1 }}>
          <Button title={busy&&!sharing ? 'Making…' : 'Download'} icon={<Ionicons name="download" size={19} color="#FFFFFF" />} onPress={() => void download()} disabled={busy} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title={sharing?'Sharing…':'Share'} tone="secondary" icon={<Ionicons name="share-social" size={19} color={c.text} />} onPress={() => void share()} disabled={busy} />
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
export default function PlayerCardScreenRoute() {
  const params = useLocalSearchParams<{ name?: string }>();
  return <PlayerCardScreen key={params.name ?? ''} />;
}
