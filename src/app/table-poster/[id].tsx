import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { PointsTablePoster, POSTER_H, POSTER_W } from '@/poster/Poster';
import { pointsTablePosterPages } from '@/poster/posterData';
import { stateOf, useMatches } from '@/store/matches';
import { useTournament } from '@/store/tournaments';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Button, Empty, Screen } from '@/ui/kit';
import { snapshot } from '@/ui/snapshot';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

/**
 * The points table as a picture (2026-12-21 — FAISAL: "picture bhi banni
 * chahye Whatsapp per send Karne kelye"): the full table, every team with
 * its full name, captured at three times the drawn size — a 1080×1920 PNG,
 * the WhatsApp status size. Share opens the system sheet, so WhatsApp is
 * one tap. A big league or a second group paginates; the arrows switch the
 * page being shown and shared. Download and Share work exactly like the
 * other posters.
 */
function TablePosterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const t = useTournament(id ?? '');
  const matches = useMatches();
  const [pageIdx, setPageIdx] = useState(0);
  const [sharing,setSharing]=useState(false);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: Download and Share are separate Buttons,
  // so tapping one then the other fast ran both captures/share sheets
  // before the busy state disabled either.
  const busyRef = useRef(false);
  useBackLayer(() => busyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [msg, setMsg] = useState<string | null>(null);
  const shot = useRef<ComponentRef<typeof View> | null>(null);

  const pages = useMemo(() => {
    if (!t) return [];
    const byId = new Map(matches.map((m) => [m.setup.id, m]));
    return pointsTablePosterPages(t, (mid) => {
      const m = byId.get(mid);
      return m ? stateOf(m) : undefined;
    });
  }, [t, matches]);
  const data = pages[Math.min(pageIdx, pages.length - 1)] ?? pages[0];

  const goBack = () => { if (busyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/tournaments' as never); };
  if (!data) {
    return (
      <Screen nav="tournaments">
        <Stack.Screen options={{ headerShown: false }} />
        <Empty emoji="🔎" action={<Button title="My tournaments" onPress={() => router.replace('/tournaments')} />} title="Tournament not found" text="It may have been deleted." />
      </Screen>
    );
  }

  const fileBase = (data.title || 'points-table').replace(/[^\w -]+/g, '').trim() || 'fixtures';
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
    a.download = `${fileBase}-points-table-p${String(data.page)}.png`;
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
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share points table' });
        return null;
      }
      const blob = await (await fetch(uri)).blob();
      const file = new File([blob], `${fileBase}-points-table-p${String(data.page)}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try {await navigator.share({files:[file]});} catch(e){if(e instanceof Error && e.name==='AbortError')return null;return 'Sharing failed. Use Download to save a copy.';}
        return null;
      }
      webDownload(uri);
      return 'Poster downloaded.';
    });

  return (
    <Screen nav="tournaments">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={busy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Points Table Picture</Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>The full table, ready to send on WhatsApp</Text>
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
          <PointsTablePoster data={data} />
        </View>
        <Text style={{ color: c.muted, fontSize: 12, marginTop: space(3) }}>1080 × 1920 · WhatsApp status size</Text>
      </View>

      {pages.length > 1 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space(4), marginTop: space(3) }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous page" hitSlop={8} onPress={() => setPageIdx((p) => Math.max(0, p - 1))} style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="chevron-back" size={19} color={c.text} />
          </Pressable>
          <Text style={{ color: c.text, fontWeight: '700' }}>
            Page {String(data.page)} of {String(data.pages)}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Next page" hitSlop={8} onPress={() => setPageIdx((p) => Math.min(pages.length - 1, p + 1))} style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="chevron-forward" size={19} color={c.text} />
          </Pressable>
        </View>
      ) : null}

      {msg ? (
        <Text style={{ color: c.text, textAlign: 'center', marginTop: space(3), fontWeight: '600' }}>{msg}</Text>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space(3), marginTop: space(4) }}>
        <View style={{ flex: 1 }}>
          <Button title={busy&&!sharing ? 'Making…' : 'Download'} icon={<Ionicons name="download" size={19} color="#FFFFFF" />} onPress={() => void download()} disabled={busy} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title={sharing?'Sharing…':'Share page '+data.page} tone="secondary" icon={<Ionicons name="share-social" size={19} color={c.text} />} onPress={() => void share()} disabled={busy} />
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
export default function TablePosterScreenRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <TablePosterScreen key={params.id ?? ''} />;
}
