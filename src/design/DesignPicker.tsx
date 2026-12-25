import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TextInput, Text } from '@/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { usePro } from '@/pro/license';
import { useOpenClaim } from '@/ui/MatchCards';
import { radius, space, useColors } from '@/ui/tokens';
import { DesignFrame, DesignPreview, useSampleState } from './DesignPreview';
import { DESIGNS, PALETTES, designParts, joinDesign, type Design } from './themes';
import type { MatchState } from '@/engine/types';

/** The first six styles are free; the rest come with Pro. */
const FREE = 6;

/**
 * One style tile. Memoised: while this picker sits open over a live
 * match, every ball re-renders the camera screen behind it — a tile
 * whose design/selection/lock did not change must not redraw its
 * score bar for that.
 */
const DesignTile = memo(function DesignTile({
  design,
  on,
  locked,
  theme,
  colours,
  sample,
  onPick,
}: {
  design: Design;
  on: boolean;
  locked: boolean;
  theme: string | null;
  colours: [string, string];
  sample: MatchState;
  onPick: (design: Design, locked: boolean) => void;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={() => onPick(design, locked)}
      style={{ flex: 1, borderRadius: radius.lg, overflow: 'hidden', borderWidth: on ? 2.5 : 1, borderColor: on ? c.primary : c.line, backgroundColor: c.surface }}
    >
      <DesignFrame state={sample} designId={joinDesign(design.id, theme)} colours={colours} rounded={0} mini />
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, gap: 6 }}>
        <Text style={{ fontSize: 13, fontWeight: on ? '800' : '600', flex: 1 }} numberOfLines={1}>
          {design.name}
        </Text>
        {on ? <Ionicons name="checkmark-circle" size={18} color={c.primary} /> : locked ? <Ionicons name="lock-closed" size={15} color="#D49A00" /> : null}
      </View>
    </Pressable>
  );
});

/**
 * Choosing how the score looks: the big live preview (with the moment animations), then the
 * 55 styles each drawn for real on a small video frame, then colour themes for any style.
 *
 * The styles are a virtualized FlatList, not 55 score bars mounted at
 * once in a ScrollView: opening this over a live match used to build
 * every bar in one frame and stall scoring. Now only the tiles on
 * screen (plus a small window) exist, batches render a few at a time,
 * and memoised tiles do not redraw when a ball re-renders the screen
 * behind the sheet. Picking works exactly as before.
 */
export function DesignPicker({ designId, onChange, names, shorts, colours }: { designId: string; onChange: (id: string) => void; names: [string, string]; shorts: [string, string]; colours: [string, string] }) {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: locked-design Pro double-push; free picks stay unclaimed
  const { style, theme } = designParts(designId);
  // Callers pass fresh [name, name] arrays every render (a ball over a
  // live match); keyed on the values, the sample state — and with it
  // every memoised tile — stays put until the teams actually change.
  const namesKey = names.join('\u0000');
  const shortsKey = shorts.join('\u0000');
  const coloursKey = colours.join('\u0000');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableNames = useMemo<[string, string]>(() => [names[0], names[1]], [namesKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableShorts = useMemo<[string, string]>(() => [shorts[0], shorts[1]], [shortsKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableColours = useMemo<[string, string]>(() => [colours[0], colours[1]], [coloursKey]);
  const sample = useSampleState(stableNames, stableShorts);
  const pro = usePro();
  const [query, setQuery] = useState('');

  // Stable pick handler: onChange/claimOpen arrive fresh from callers,
  // and a fresh handler would defeat every tile's memo.
  const onChangeRef = useRef(onChange);
  const claimRef = useRef(claimOpen);
  const themeRef = useRef(theme);
  useEffect(() => {
    onChangeRef.current = onChange;
    claimRef.current = claimOpen;
    themeRef.current = theme;
  });
  const onPick = useCallback((design: Design, locked: boolean) => {
    if (locked) {
      const claimOpen = claimRef.current;
      if (claimOpen()) router.push('/pro' as never);
    } else {
      onChangeRef.current(joinDesign(design.id, themeRef.current));
    }
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DESIGNS.map((design, index) => ({ design, index })).filter(
      ({ design }) => !q || design.name.toLowerCase().includes(q),
    );
  }, [query]);

  const header = (
    <View style={{ gap: space(4), paddingBottom: space(3) }}>
      <Text style={{ color: c.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1.2 }}>COLOURS</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingRight: 8 }}>
        {[{ id: null as string | null, name: 'Own' }, ...PALETTES.map((p) => ({ id: p.id as string | null, name: p.name }))].map((p) => {
          const on = theme === p.id;
          const pal = p.id ? PALETTES.find((x) => x.id === p.id)?.palette : DESIGNS.find((d) => d.id === style)?.palette;
          return (
            <Pressable key={p.id ?? 'own'} onPress={() => onChange(joinDesign(style, p.id))} style={{ alignItems: 'center', gap: 6, width: 64 }}>
              <View style={{ width: 48, height: 48, borderRadius: 24, overflow: 'hidden', borderWidth: on ? 3 : 1, borderColor: on ? c.primary : c.line, flexDirection: 'row' }}>
                <View style={{ flex: 1, backgroundColor: pal?.bg ?? '#000' }} />
                <View style={{ flex: 1, backgroundColor: pal?.accent ?? '#FFF' }} />
              </View>
              <Text style={{ fontSize: 11, fontWeight: on ? '800' : '500', color: on ? c.primary : c.text }} numberOfLines={1}>
                {p.name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <TextInput placeholder="Find a style" accessibilityLabel="Find a style" placeholderTextColor={c.muted} style={{ padding: 12, backgroundColor: c.surface2, color: c.text }} value={query} onChangeText={setQuery} />
      <Text style={{ color: c.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1.2 }}>STYLE · {DESIGNS.length}</Text>
    </View>
  );

  return (
    // The preview stays put at the top; the colours and styles scroll under it, so every choice
    // shows up there at once.
    <View style={{ flex: 1, gap: space(3) }}>
      <DesignPreview designId={designId} names={stableNames} shorts={stableShorts} colours={stableColours} />
      <FlatList
        style={{ flex: 1, marginHorizontal: -space(5) }}
        contentContainerStyle={{ paddingHorizontal: space(5), paddingBottom: 120 }}
        showsVerticalScrollIndicator={false}
        data={shown}
        keyExtractor={({ design }) => design.id}
        numColumns={2}
        columnWrapperStyle={{ gap: 10 }}
        ListHeaderComponent={header}
        // Virtualization budget: a screenful first, small batches
        // after, off-screen tiles unmounted — opening over a live
        // match never builds all 55 bars in one frame.
        initialNumToRender={6}
        maxToRenderPerBatch={4}
        updateCellsBatchingPeriod={50}
        windowSize={3}
        removeClippedSubviews
        renderItem={({ item: { design, index } }) => (
          <View style={{ flex: 1, maxWidth: '48.5%', marginBottom: 10 }}>
            <DesignTile
              design={design}
              on={design.id === style}
              locked={!pro.active && index >= FREE}
              theme={theme}
              colours={stableColours}
              sample={sample}
              onPick={onPick}
            />
          </View>
        )}
      />
    </View>
  );
}
