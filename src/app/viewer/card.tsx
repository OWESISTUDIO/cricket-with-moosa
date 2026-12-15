import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { router, Stack } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { PlayerCard, POSTER_H, POSTER_W } from '@/poster/Poster';
import type { PlayerCardData } from '@/poster/posterData';
import { watchTeamPage, type TeamPage } from '@/live/teamPage';
import { useViewerPrefs } from '@/store/role';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Button, Empty, Screen } from '@/ui/kit';
import { snapshot } from '@/ui/snapshot';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

/**
 * The viewer's own stats card (item 91): the same PlayerCard the organizer
 * side makes (item 58), fed from the followed team's PUBLISHED page — the
 * only career data a viewer's phone honestly has. The numbers are the
 * organizer's aggregation for that team (the page's per-player rows), so
 * the card says so; a player who also played for another team sees that
 * team's numbers on that team's page, not merged here — merging across
 * teams needs the organizer's phone, which holds all the matches.
 */
export default function ViewerPlayerCard() {
  const c = useColors();
  const prefs = useViewerPrefs();
  const [page, setPage] = useState<TeamPage | null>(null);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: Download and Share are separate Buttons,
  // so tapping one then the other fast ran both captures/share sheets
  // before the busy state disabled either.
  const busyRef = useRef(false);
  useBackLayer(() => busyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [msg, setMsg] = useState<string | null>(null);
  const shot = useRef<ComponentRef<typeof View> | null>(null);

  useEffect(() => {
    if (!prefs.followCode) return;
    return watchTeamPage(prefs.followCode, setPage);
  }, [prefs.followCode]);

  const data: PlayerCardData | null = useMemo(() => {
    if (!page || !prefs.myName) return null;
    const p = page.players.find((x) => x.name.trim().toLowerCase() === prefs.myName.trim().toLowerCase());
    if (!p) return null;
    return {
      name: p.name,
      teams: [page.name],
      matches: p.matches,
      runs: p.runs,
      wickets: p.wickets,
      fours: p.fours ?? 0,
      sixes: p.sixes ?? 0,
      highest: p.highest,
      bestBowling: p.bestBowling,
      note: `For ${page.name} — from the team's published page.`,
    };
  }, [page, prefs.myName]);

  const goBack = () => { if (busyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/viewer/team' as never); };
  const header = (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={busy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>My Stats Card</Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>{data ? `${data.name} · ${page?.name ?? ''}` : 'Your career card'}</Text>
        </View>
      </View>
    </>
  );

  if (!data) {
    return (
      <Screen nav="myteam">
        {header}
        <Empty
          emoji="📇"
          title="No card yet"
          text={
            !prefs.followCode
              ? 'Follow your team first (My Team tab), then pick your name with "Ye main hoon".'
              : !prefs.myName
                ? 'Pick your name on the My Team page first — tap "Ye main hoon" next to it in the squad.'
                : page && !page.players.some(x=>x.name.trim().toLowerCase()===prefs.myName.trim().toLowerCase()) ? 'Name not found. Check spelling or pick your name again in My Team.' : 'Your numbers are not on the published page yet — they appear once the organizer publishes a page with your matches in it.'
          }
          action={<Button title="Go to My Team" onPress={() => { if (claimBack()) router.replace('/viewer/team' as never); }} />}
        />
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
      setBusy(false);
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
      const uri = await capture();
      if (Platform.OS !== 'web') {
        if (!(await Sharing.isAvailableAsync())) return 'Sharing is not available on this phone.';
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share player stats card' });
        return null;
      }
      const blob = await (await fetch(uri)).blob();
      const file = new File([blob], `${fileBase}-stats-card.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] }).catch(() => undefined);
        return null;
      }
      webDownload(uri);
      return 'Card downloaded.';
    });

  return (
    <Screen nav="myteam">
      {header}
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
          <Button title={busy ? 'Making…' : 'Download'} icon={<Ionicons name="download" size={19} color="#FFFFFF" />} onPress={() => void download()} disabled={busy} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="Share" tone="secondary" icon={<Ionicons name="share-social" size={19} color={c.text} />} onPress={() => void share()} disabled={busy} />
        </View>
      </View>
    </Screen>
  );
}
