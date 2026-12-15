import { readableOn } from '@/design/themes';
import { usePersistError } from '@/store/matches';
import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { POSTER_H, POSTER_W, TeamSheetPoster } from '@/poster/Poster';
import { teamSheetData } from '@/poster/posterData';
import { setSquad, useMatch, type StoredMatch } from '@/store/matches';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Button, Empty, Screen } from '@/ui/kit';
import { snapshot } from '@/ui/snapshot';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * The team sheet: before the match, each side picks its playing squad for the
 * day from its roster — as many players as the captain wants. FAISAL's ruling
 * is printed on the screen: there is NO eleven rule here, no count check, no
 * blocking. The pick is saved on the match and the sheet below is shareable
 * through the same capture plumbing as the posters.
 */
function TeamSheetScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const match = useMatch(id);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: Download and Share are separate Buttons,
  // so tapping one then the other fast ran both captures/share sheets
  // before the busy state disabled either.
  const busyRef = useRef(false);
  useBackLayer(() => busyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [msg, setMsg] = useState<string | null>(null);
  const shot = useRef<ComponentRef<typeof View> | null>(null);

  if (!match) {
    return (
      <Screen>
        <Empty emoji="🔎" title="Match not found" text="It may have been deleted." />
      </Screen>
    );
  }
  const goBack = () => { if (busyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  const data = teamSheetData(match);
  const fileBase = (match.setup.title || 'team-sheet').replace(/[^\w -]+/g, '').trim() || 'team-sheet';
  const capture = (): Promise<string> => snapshot(shot.current, { width: POSTER_W, height: POSTER_H }, 3);

  const run = async (job: () => Promise<string | null>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMsg(null);
    try {
      setMsg(await job());
    } catch {
      setMsg('Could not make the team sheet. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const webDownload = (uri: string) => {
    const a = document.createElement('a');
    a.href = uri;
    a.download = `${fileBase}-team-sheet.png`;
    a.click();
  };
  const download = () =>
    run(async () => {
      const uri = await capture();
      if (Platform.OS === 'web') {
        webDownload(uri);
        return 'Team sheet downloaded.';
      }
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) return 'Gallery permission needed to save — or use Share.';
      await MediaLibrary.Asset.create(uri);
      return 'Team sheet saved to your gallery.';
    });
  const share = () =>
    run(async () => {
      const uri = await capture();
      if (Platform.OS !== 'web') {
        if (!(await Sharing.isAvailableAsync())) return 'Sharing is not available on this phone.';
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share team sheet' });
        return null;
      }
      const blob = await (await fetch(uri)).blob();
      const file = new File([blob], `${fileBase}-team-sheet.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] }).catch(() => undefined);
        return null;
      }
      webDownload(uri);
      return 'Team sheet downloaded.';
    });

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={busy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Team sheet</Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>Pick the playing squad for each side</Text>
        </View>
      </View>
      <Text style={{ color: c.muted, fontSize: 13.5, marginBottom: space(4) }}>
        Koi eleven ki limit nahi — captain jitne players chahe pick kar sakta hai. The sheet simply lists who was picked.
      </Text>

      {([0, 1] as const).map((side) => (
        <SquadPicker key={side} match={match} side={side} />
      ))}

      <View style={{ alignItems: 'center', marginTop: space(5) }}>
        <View
          testID="poster-canvas"
          ref={(v) => {
            shot.current = v;
          }}
          collapsable={false}
          style={{ shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 8 }}
        >
          <TeamSheetPoster data={data} />
        </View>
        <Text style={{ color: c.muted, fontSize: 12, marginTop: space(3) }}>1080 × 1920 · WhatsApp status size</Text>
      </View>

      {msg ? (
        <Text style={{ color: c.text, textAlign: 'center', marginTop: space(3), fontWeight: '600' }}>{msg}</Text>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space(3), marginTop: space(4), marginBottom: space(6) }}>
        <View style={{ flex: 1 }}>
          <Button title={busy ? 'Making…' : 'Download'} icon={<Ionicons name="download" size={19} color="#FFFFFF" />} disabled={busy} onPress={() => void download()} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="Share" tone="secondary" icon={<Ionicons name="share-social" size={19} color={c.text} />} disabled={busy} onPress={() => void share()} />
        </View>
      </View>
    </Screen>
  );
}

/** One side's squad picker: every roster player a tappable row, ticked when picked. No count logic at all. */
function SquadPicker({ match, side }: { match: StoredMatch; side: 0 | 1 }) {
  const c = useColors();
  const team = match.setup.teams[side];
  const colour = match.teamColours[side];
  // No saved squad yet = everybody is in (the sheet shows the full roster).
  const persistError=usePersistError();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const picked = match.squads?.[side] ?? team.players.map((p) => p.id);
  const toggle = (playerId: string) => {
    const next = picked.includes(playerId) ? picked.filter((p) => p !== playerId) : [...picked, playerId];
    if(busy)return;
    setBusy(true); setError('');
    void setSquad(match.setup.id,side,next).catch(()=>setError('Save failed. Retry.')).finally(()=>setBusy(false));
  };
  return (
    <View style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, overflow: 'hidden', marginBottom: space(3) }}>
      <View style={{ backgroundColor: colour, paddingHorizontal: space(4), paddingVertical: space(3), flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ color: readableOn(colour), fontWeight: '900', fontSize: 16, flex: 1 }} numberOfLines={1}>
          {team.name}
        </Text>
        <Text style={{ color:readableOn(colour), fontWeight: '800', fontSize: 12.5 }}>{picked.length} picked</Text>
      </View>
      <Text style={{padding:8,color:error||persistError?c.danger:c.muted}}>{error||persistError||(busy?'Saving…':'All players selected by default · Tap to change')}</Text>
      {team.players.map((p) => {
        const on = picked.includes(p.id);
        return (
          <Pressable
            key={p.id}
            accessibilityRole="checkbox"
            accessibilityLabel={p.name}
            accessibilityState={{ checked: on }}
            onPress={() => toggle(p.id)}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space(4), paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.line, opacity: pressed ? 0.8 : 1 })}
          >
            <Ionicons name={on ? 'checkbox' : 'square-outline'} size={21} color={on ? colour : c.muted} />
            <Text style={{ flex: 1, color: on ? c.text : c.muted, fontWeight: on ? '700' : '500', fontSize: 15 }} numberOfLines={1}>
              {p.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function TeamSheetScreenRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <TeamSheetScreen key={params.id ?? ''} />;
}
