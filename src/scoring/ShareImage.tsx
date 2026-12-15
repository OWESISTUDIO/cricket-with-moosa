import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { readableOn } from '@/design/themes';
import { playerOfTheMatch } from '@/engine/potm';
import { InningsCard } from './Scorecard';
import { MatchSummaryPanel } from './SummaryPanel';
import type { MatchState } from '@/engine/types';
import { markBack } from '@/ui/backClaim';
import { OpenAbsorb } from '@/ui/Sheet';
import { Text } from '@/ui/Text';
import { snapshot } from '@/ui/snapshot';
import { radius, space, useColors } from '@/ui/tokens';
import { graphicTheme } from '@/camera/graphicTheme';
import { GradientCard, GradientHeader, graphicFont } from '@/camera/GradientSurface';

const W = 360;

/**
 * The scorecard as a picture for WhatsApp groups: brand band, both teams with their scores, the
 * result, top batters and bowlers, player of the match and the live link. Drawn at 360 wide and
 * captured at three times that, so it is sharp on any phone.
 *
 * `big` is the stream-graphic size (item 11): the same picture drawn at the
 * Batsman Profile's natural width with its type scaled to match, for the
 * 'summary' stream graphic. The WhatsApp pictures keep the 360 size.
 */
export function ScoreImage({ state, colours, link, big = false, designId }: { state: MatchState; colours: [string, string]; link?: string; big?: boolean; designId?: string }) {
  const c = useColors();
  // Item 6: the stream summary graphic follows the selected design's family;
  // the WhatsApp picture (no designId) keeps the brand band as it was.
  const theme = designId ? graphicTheme(designId) : null;
  const r = state.result;
  const potm = playerOfTheMatch(state, 1)[0];

  const headInk = theme ? theme.headerInk(theme.accent) : '#FFFFFF';
  const shell = (children: ReactNode) =>
    theme ? (
      <GradientCard theme={theme} width={big ? 1150 : W}>
        {children}
      </GradientCard>
    ) : (
      <View style={{ width: big ? 1150 : W, backgroundColor: '#F7F5EF', borderRadius: 22, overflow: 'hidden' }}>{children}</View>
    );
  return shell(
    <>
      {theme ? (
        <GradientHeader theme={theme} colour={theme.accent} style={{ paddingHorizontal: big ? 30 : 18, paddingVertical: big ? 15 : 14, flexDirection: 'row', alignItems: 'center', gap: big ? 12 : 8 }}>
          <MaterialCommunityIcons name="cricket" size={big ? 30 : 20} color={headInk} />
          <Text style={{ ...graphicFont(theme), color: headInk, fontWeight: '800', fontSize: big ? 24 : 15, flex: 1 }}>Cricket with Moosa</Text>
          <View style={{ backgroundColor: 'rgba(255,255,255,0.22)', borderRadius: 999, paddingHorizontal: big ? 16 : 10, paddingVertical: big ? 6 : 3 }}>
            <Text style={{ color: headInk, fontWeight: '700', fontSize: big ? 16 : 11, letterSpacing: 1 }}>{r ? 'RESULT' : 'LIVE'}</Text>
          </View>
        </GradientHeader>
      ) : (
        <LinearGradient colors={[c.primaryTop, c.primaryBottom]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ paddingHorizontal: big ? 30 : 18, paddingVertical: big ? 15 : 14, flexDirection: 'row', alignItems: 'center', gap: big ? 12 : 8 }}>
          <MaterialCommunityIcons name="cricket" size={big ? 30 : 20} color="#FFFFFF" />
          <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: big ? 24 : 15, flex: 1 }}>Cricket with Moosa</Text>
          <View style={{ backgroundColor: 'rgba(255,255,255,0.22)', borderRadius: 999, paddingHorizontal: big ? 16 : 10, paddingVertical: big ? 6 : 3 }}>
            <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: big ? 16 : 11, letterSpacing: 1 }}>{r ? 'RESULT' : 'LIVE'}</Text>
          </View>
        </LinearGradient>
      )}

      <View style={{ padding: big ? 24 : 18, gap: big ? 16 : 12 }}>
        <MatchSummaryPanel state={state} colours={colours} style={{ marginTop: 0 }} big={big} {...(designId ? { designId } : {})} />

        {potm ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: big ? 14 : 10, backgroundColor: theme ? theme.leaderTint : c.accentSoft, borderRadius: 16, padding: big ? 16 : 12 }}>
            <View style={{ width: big ? 52 : 36, height: big ? 52 : 36, borderRadius: big ? 26 : 18, backgroundColor: theme ? theme.accent : c.accent, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="medal" size={big ? 28 : 20} color={readableOn(theme ? theme.accent : c.accent)} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme ? theme.accentOnWhite : c.accent, fontWeight: '700', fontSize: big ? 14 : 10, letterSpacing: 1 }}>PLAYER OF THE MATCH</Text>
              <Text style={{ fontWeight: '800', fontSize: big ? 24 : 15 }} numberOfLines={1}>
                {potm.name}
              </Text>
              <Text style={{ color: c.muted, fontSize: big ? 18 : 12 }} numberOfLines={1}>
                {potm.reason}
              </Text>
            </View>
          </View>
        ) : null}

        {link ? (
          <Text style={{ color: c.muted, fontSize: big ? 16 : 11, textAlign: 'center' }} numberOfLines={1}>
            Live score: {link}
          </Text>
        ) : null}
      </View>
    </>,
  );
}

/** One innings as a picture: the brand band, then the full batting and bowling card. */
export function InningsImage({ state, index, colour, colours }: { state: MatchState; index: number; colour: string; colours?: [string, string] }) {
  const c = useColors();
  const inn = state.innings[index];
  return (
    <View style={{ width: W, backgroundColor: '#F7F5EF', borderRadius: 22, overflow: 'hidden' }}>
      <LinearGradient colors={[c.primaryTop, c.primaryBottom]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <MaterialCommunityIcons name="cricket" size={20} color="#FFFFFF" />
        <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14, letterSpacing: 0.5, flex: 1 }} numberOfLines={1}>
          {state.setup.title}
        </Text>
        <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12, opacity: 0.9 }}>{index === 0 ? 'First innings' : 'Second innings'}</Text>
      </LinearGradient>
      <View style={{ padding: 12, paddingBottom: 2 }}>{inn ? <InningsCard state={state} inn={inn} colour={colour} {...(colours ? { colours } : {})} /> : null}</View>
      <Text style={{ textAlign: 'center', color: '#8A8A90', fontSize: 11, paddingBottom: 10 }}>Cricket with Moosa</Text>
    </View>
  );
}

type Shot = ComponentRef<typeof View>;

/**
 * Every picture of the match, one under the other: the summary, then each innings (batting and
 * bowling). Each has its own Share (WhatsApp) button; the footer saves them all to the gallery on
 * a phone, or downloads / shares them all from a browser.
 */
export function ShareImages({ visible, onClose, state, colours, link }: { visible: boolean; onClose: () => void; state: MatchState; colours: [string, string]; link?: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const shots = useRef<Record<string, Shot | null>>({});
  const file = state.setup.title.replace(/[^\w -]+/g, '').trim() || 'match';
  const cards: { key: string; label: string; node: ReactNode }[] = [
    { key: 'summary', label: 'Summary', node: <ScoreImage state={state} colours={colours} {...(link ? { link } : {})} /> },
    ...state.innings.map((inn, i) => ({
      key: `innings-${String(i + 1)}`,
      label: `${state.setup.teams[inn.batting].name} ki batting`,
      node: <InningsImage state={state} index={i} colour={colours[inn.batting]} colours={colours} />,
    })),
  ];

  // Three times the drawn size, so text stays sharp when zoomed on a phone.
  const capture = (key: string): Promise<string> => snapshot(shots.current[key], { width: W }, 3);

  // Synchronous twin of busy: state lands after render, so a fast double
  // tap (or Share then Save-all) ran two captures — two share sheets /
  // duplicate gallery saves, the first finish clearing busy mid-second.
  const busyRef = useRef(false);
  const run = async (job: () => Promise<string | null>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMsg(null);
    try {
      setMsg(await job());
    } catch {
      setMsg('Could not make the image. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const webFiles = async (keys: string[]) =>
    Promise.all(
      keys.map(async (k) => {
        const blob = await (await fetch(await capture(k))).blob();
        return new File([blob], `${file}-${k}.png`, { type: 'image/png' });
      }),
    );

  /** One picture: the share sheet on a phone (WhatsApp is there), share or download in a browser. */
  const shareOne = (key: string) =>
    run(async () => {
      if (Platform.OS !== 'web') {
        const uri = await capture(key);
        if (!(await Sharing.isAvailableAsync())) return 'Sharing is not available on this phone.';
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Send on WhatsApp' });
        return null;
      }
      const files = await webFiles([key]);
      if (navigator.canShare?.({ files })) {
        await navigator.share({ files }).catch(() => undefined);
        return null;
      }
      download(files);
      return 'Image downloaded. Send it on WhatsApp.';
    });

  /** All pictures: into the gallery on a phone; shared together or downloaded in a browser. */
  const all = () =>
    run(async () => {
      const keys = cards.map((x) => x.key);
      if (Platform.OS !== 'web') {
        const perm = await MediaLibrary.requestPermissionsAsync(true);
        if (!perm.granted) return 'Gallery permission needed. Each image also has a Share button.';
        // saveToLibraryAsync was removed from the main entry in expo-media-library 58 (it throws);
        // Asset.create is the replacement.
        for (const k of keys) await MediaLibrary.Asset.create(await capture(k));
        return `${String(keys.length)} images saved to the gallery. Pick them together in WhatsApp.`;
      }
      const files = await webFiles(keys);
      if (navigator.canShare?.({ files })) {
        await navigator.share({ files }).catch(() => undefined);
        return null;
      }
      download(files);
      return `${String(files.length)} images downloaded.`;
    });

  // Close locks while a capture/share/save runs: closing mid-job
  // unmounted the shot refs, and the share sheet or gallery
  // permission then opened over whatever was underneath.
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!busyRef.current) { markBack(); onClose(); } }}>
      <View pointerEvents={visible ? 'auto' : 'none'} style={{ flex: 1, backgroundColor: 'rgba(10,10,12,0.8)' }}>
        <ScrollView contentContainerStyle={{ alignItems: 'center', padding: space(5), gap: space(4), paddingBottom: 120 }}>
          {cards.map((card) => (
            <View key={card.key} style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', width: W }}>
                <Text style={{ color: '#FFFFFF', fontWeight: '700', flex: 1 }}>{card.label}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Share this scorecard" disabled={busy} onPress={() => void shareOne(card.key)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#25D366', paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, opacity: busy ? 0.6 : 1 }}>
                  <Ionicons name={Platform.OS === 'web' ? 'share-social' : 'logo-whatsapp'} size={16} color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>Share</Text>
                </Pressable>
              </View>
              <View
                ref={(v) => {
                  shots.current[card.key] = v;
                }}
                collapsable={false}
              >
                {card.node}
              </View>
            </View>
          ))}
        </ScrollView>
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: space(4), backgroundColor: 'rgba(10,10,12,0.92)', gap: 8, alignItems: 'center' }}>
          {msg ? <Text style={{ color: '#FFFFFF', textAlign: 'center' }}>{msg}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 10, width: '100%', maxWidth: W + 40 }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" disabled={busy} onPress={() => { markBack(); onClose(); }} style={{ flex: 1, paddingVertical: 14, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', opacity: busy ? 0.6 : 1 }}>
              <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>Close</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={Platform.OS === 'web' ? 'Download all' : 'Save all'} disabled={busy} onPress={() => void all()} style={{ flex: 1.4, flexDirection: 'row', gap: 8, paddingVertical: 14, borderRadius: radius.pill, backgroundColor: '#25D366', alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.6 : 1 }}>
              <Ionicons name="download" size={18} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>{busy ? 'Making…' : Platform.OS === 'web' ? 'Download all' : 'Save all'}</Text>
            </Pressable>
          </View>
        </View>
        <OpenAbsorb open={visible} />
      </View>
    </Modal>
  );
}

function download(files: File[]) {
  files.forEach((f, i) => {
    setTimeout(() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000); // 51C: blob URL leaked per download
    }, i * 400);
  });
}

/** The button that opens all the match pictures. */
export function ShareImageButton({ state, colours, link, label = 'Scorecard images (WhatsApp)' }: { state: MatchState; colours: [string, string]; link?: string; label?: string }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={label}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 50, borderRadius: radius.pill, overflow: 'hidden', transform: [{ scale: pressed ? 0.98 : 1 }] })}
      >
        <LinearGradient pointerEvents="none" colors={[c.primaryTop, c.primaryBottom]} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }} />
        <Ionicons name="images" size={20} color="#FFFFFF" />
        <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 15 }}>{label}</Text>
      </Pressable>
      <ShareImages visible={open} onClose={() => setOpen(false)} state={state} colours={colours} {...(link ? { link } : {})} />
    </>
  );
}
