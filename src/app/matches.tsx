import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Platform, Pressable, View } from 'react-native';
import { useDirectory } from '@/live/useDirectory';
import type { PublicCard } from '@/live/sync';
import { matchBucket } from '@/home/sections';
import { deleteMatch, stateOf, useMatches, type StoredMatch } from '@/store/matches';
import { useWide } from '@/ui/Nav';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Empty, Screen, Segmented } from '@/ui/kit';
import { MatchListCard, useOpenClaim, type MatchListBucket } from '@/ui/MatchCards';
import { Text, TextInput } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

type Filter = 'all' | MatchListBucket;

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'completed', label: 'Completed' },
];

/**
 * My Matches, like the Gemini design: navy header, back + title, filter pills
 * (All Matches / Live / Upcoming / Completed), a search bar, and one card per match
 * with its status badge, score or VS, and a View Details button. The pills ARE the
 * filters — there is no funnel icon. Search only matches team names.
 *
 * The buckets are the old sections, now as filters: upcoming = not a ball bowled yet,
 * live = balls bowled and no result, completed = finished with a result.
 */
export default function Matches() {
  const c = useColors();
  const matches = useMatches();
  const { show: asked } = useLocalSearchParams<{ show?: 'everyone' }>();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [whose, setWhose] = useState<'mine' | 'everyone'>(asked === 'everyone' ? 'everyone' : 'mine');
  const everyone = useDirectory(whose === 'everyone');
  const isWide = useWide();
  const needle = whose==='mine'?q.trim().toLowerCase():'';
  // Filter/bucket/counts in one pass (counts were re-filtered per pill and
  // for the header on every render). The expensive part — the cards — is
  // memoised below keyed on the match object the store replaces, so a ball
  // scored in one match redraws that card alone, however long the list is;
  // stateOf is already cached per match version in the store.
  const { bucketed, visible, counts, liveCount } = useMemo(() => {
    const hit = (title: string, a: string, b: string) => !needle || [title, a, b].some((s) => s.toLowerCase().includes(needle));
    const shown = matches.filter((m) => hit(m.setup.title, m.setup.teams[0].name, m.setup.teams[1].name)).sort((a, b) => b.updatedAt - a.updatedAt);
    // One replay per match, then the bucket: a match with no events is upcoming, one with
    // events and no result is live, one with a result is completed.
    const all = shown.map((m) => {
      const bucket = matchBucket(m.events.length, !!stateOf(m).result, m.startedAt != null);
      return { m, bucket: bucket === 'scheduled' ? 'upcoming' : bucket === 'finished' ? 'completed' : ('live' as MatchListBucket) };
    });
    const byBucket = { live: 0, upcoming: 0, completed: 0 };
    for (const x of all) byBucket[x.bucket] += 1;
    return {
      bucketed: all,
      visible: filter === 'all' ? all : all.filter((x) => x.bucket === filter),
      counts: byBucket,
      liveCount: byBucket.live,
    };
  }, [matches, needle, filter]);
  const everyoneCards = useMemo(
    () => everyone.cards.filter((x) => !needle || [x.title, x.teams[0].name, x.teams[1].name].some((s) => s.toLowerCase().includes(needle))),
    [everyone.cards, needle],
  );
  // Long press: choose matches (one, several or all) and delete them together.
  const [picked, setPicked] = useState<Set<string> | null>(null);
  // Stable identity: the memoised rows take it as a prop, and a fresh
  // closure per render would redraw every card on every ball.
  const toggle = useCallback((id: string) => setPicked((s) => {
    const n = new Set(s ?? []);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  }), []);
  // Claim before the confirm (the Videos lesson): a fast double tap on
  // Delete queued two dialogs and confirming both deleted twice; the
  // selection also cleared at once, so a card being deleted could be
  // opened while its delete was still running.
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  // 49C: hardware back eats while deleting, else peels selection
  // (the Cancel-selection tap's markBack), else pops as usual.
  useBackLayer(() => {
    if (deletingRef.current) return true;
    if (!picked) return false;
    markBack();
    setPicked(null);
    return true;
  });
  const removePicked = () => {
    const selected=visible.filter(({m})=>picked?.has(m.setup.id));
    const ids=selected.map(({m})=>m.setup.id);
    if (!ids.length || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    const release = () => {
      deletingRef.current = false;
      setDeleting(false);
    };
    // Settled once (the Videos lesson): Android back dismissing the
    // dialog never called Cancel, so deleting stayed true and every
    // card stayed dead; and onDismiss also fires after Delete, where
    // releasing would re-enable the cards mid-delete.
    let settled = false;
    const go = () => {
      if (settled) return;
      settled = true;
      markBack(); // 35C: alert-dismiss fallthrough
      void Promise.all(ids.map((id) => deleteMatch(id)))
        .catch(() => Alert.alert('Some matches could not be deleted. Check the list.'))
        .finally(() => {
          setPicked(null);
          release();
        });
    };
    const cancel = () => { if (!settled) { settled = true; markBack(); release(); } };
    const text = `Delete ${String(ids.length)} match${ids.length === 1 ? '' : 'es'}? This cannot be undone.\n${selected.map(({m})=>m.setup.teams.map(t=>t.name).join(" vs ")).join("\n")}`;
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(text)) go();
      else cancel();
      return;
    }
    Alert.alert('Delete?', text, [{ text: 'Cancel', style: 'cancel', onPress: cancel }, { text: 'Delete', style: 'destructive', onPress: go }], { onDismiss: cancel });
  };
  const goBack = () => { if (deletingRef.current) return; if (!claimBack()) return; if (picked) { setPicked(null); return; } if (router.canGoBack()) router.back(); else router.replace('/'); }; // 51C: top Back peels selection like hardware/X, not pop past it
  const picking = picked !== null;
  const renderMatch = useCallback(
    ({ item }: { item: { m: StoredMatch; bucket: MatchListBucket } }) => (
      <MatchRow m={item.m} bucket={item.bucket} selected={picked?.has(item.m.setup.id) ?? false} picking={picking} deleting={deleting} onToggle={toggle} />
    ),
    [picked, picking, deleting, toggle],
  );

  // The list is virtualised (FlatList), so the page frame no longer
  // scrolls: title/filters/search ride as the list header and scroll
  // away exactly as they did inside the old ScrollView. The list bleeds
  // into the frame's bottom padding (120 under the floating nav, 20 on
  // wide) and carries that much content padding itself, so the last
  // card still clears the nav and no empty band sits under the list.
  const bottomPad = isWide ? space(5) : 120;
  const header = (
    <>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={deleting} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>My Matches</Text>
          <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '600' }}>
            {matches.length} match{matches.length === 1 ? '' : 'es'}
            {liveCount ? ` · ${String(liveCount)} live` : ''}
          </Text>
        </View>
      </View>

      <View style={{ marginBottom: space(3) }}>
        <Segmented<'mine' | 'everyone'>
          value={whose}
          onChange={(v) => { if (deletingRef.current) return; setPicked(null); setWhose(v); }} // 51C: selection hidden behind Everyone still ate Back
          options={[
            { value: 'mine', label: 'My matches' },
            { value: 'everyone', label: 'Everyone' },
          ]}
        />
      </View>

      {whose === 'everyone' ? null : (
        <>
          {/* All four pills fit on one row, like the image — no scrolling, no cut-off pill. */}
          {/* Issue 56: pills wrap to a second row at large font instead of truncating. */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space(3) }}>
            {FILTERS.map((f) => {
              const on = filter === f.value;
              return (
                <Pressable key={f.value} accessibilityRole="tab" accessibilityLabel={f.label} accessibilityState={{ selected: on }} onPress={() => {setPicked(null);setFilter(f.value);}} style={({ pressed }) => ({ flex: 1, alignItems: 'center', paddingHorizontal: 4, paddingVertical: 8, borderRadius: radius.lg, backgroundColor: on ? c.primary : c.surface, borderWidth: 1, borderColor: on ? c.primary : c.line, opacity: pressed ? 0.85 : 1 })}>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} maxFontSizeMultiplier={1.3} style={{ color: on ? c.onPrimary : c.text, fontWeight: on ? '800' : '600', fontSize: 12.5 }}>{f.label}</Text>
                  <Text maxFontSizeMultiplier={1.3} style={{ color: on ? 'rgba(255,255,255,0.85)' : c.muted, fontWeight: '800', fontSize: 11, marginTop: 1 }}>
                    {f.value === 'all' ? bucketed.length : counts[f.value]}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.pill, paddingHorizontal: 14, marginBottom: space(3) }}>
            <Ionicons name="search" size={18} color={c.muted} />
            <TextInput placeholder="Search matches..." placeholderTextColor={c.muted} value={q} onChangeText={v=>{setPicked(null);setQ(v);}} style={{ flex: 1, paddingVertical: 12, color: c.text, fontSize: 15 }} />
            {q ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => {setPicked(null);setQ('');}}>
                <Ionicons name="close-circle" size={18} color={c.muted} />
              </Pressable>
            ) : null}
          </View>

          {picked ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: space(3), backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 8 }}>
              <Text style={{ flex: 1, fontWeight: '800' }}>{picked.size} selected</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Select all" hitSlop={8} disabled={deleting} onPress={() => setPicked(new Set(visible.map((x) => x.m.setup.id)))}>
                <Text style={{ color: c.primary, fontWeight: '700' }}>All</Text>
              </Pressable>
              <Pressable accessibilityLabel="Delete selected" hitSlop={8} disabled={deleting} accessibilityRole="button" onPress={removePicked} style={{ backgroundColor: c.primary, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 }}>
                <Text style={{ color: '#FFF', fontWeight: '800' }}>Delete</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Cancel selection" hitSlop={8} disabled={deleting} onPress={() => { markBack(); setPicked(null); }}>
                <Ionicons name="close" size={20} color={c.muted} />
              </Pressable>
            </View>
          ) : null}

        </>
      )}
    </>
  );

  return (
    <Screen nav="matches" scroll={false}>
      {/* Player rankings used to sit here; FAISAL moved them to the Teams tab, where
          the players live — this screen is matches only now. */}
      {whose === 'everyone' ? (
        <EveryoneList cards={everyoneCards} connected={everyone.connected} header={header} bottomPad={bottomPad} />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(x) => x.m.setup.id}
          renderItem={renderMatch}
          ListHeaderComponent={header}
          ListEmptyComponent={
            <Empty emoji={needle ? '🔍' : '🏏'} title={needle ? 'No match found' : filter === 'all' ? 'No matches yet' : `No ${filter} matches`} text={needle ? 'Try another team name.' : filter === 'all' ? 'Tap NEW on Home to start one.' : 'Try another filter.'} />
          }
          ItemSeparatorComponent={MatchSeparator}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          removeClippedSubviews
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1, marginBottom: -bottomPad }}
          contentContainerStyle={{ paddingBottom: bottomPad }}
        />
      )}
    </Screen>
  );
}

function MatchSeparator() {
  return <View style={{ height: space(3) }} />;
}

function EveryoneSeparator() {
  return <View style={{ height: space(2) }} />;
}

/**
 * One match row, memoised on the match object itself: the store replaces
 * only the match that changed, so a ball scored in one match redraws that
 * card alone — every other card in the list is skipped, however long the
 * list is. Selection/deleting are plain booleans for the same reason.
 */
const MatchRow = memo(function MatchRow({
  m,
  bucket,
  selected,
  picking,
  deleting,
  onToggle,
}: {
  m: StoredMatch;
  bucket: MatchListBucket;
  selected: boolean;
  picking: boolean;
  deleting: boolean;
  onToggle: (id: string) => void;
}) {
  const id = m.setup.id;
  const onTap = deleting ? () => undefined : picking ? () => onToggle(id) : undefined;
  return (
    <SelectWrap on={selected} onTap={onTap}>
      <MatchListCard m={m} bucket={bucket} selected={selected} onLongPress={() => onToggle(id)} />
    </SelectWrap>
  );
});

/** Everyone's live matches: who plays whom, the score, where to watch; a tap opens the live score. */
function EveryoneList({ cards, connected, header, bottomPad }: { cards: PublicCard[]; connected: boolean; header: React.ReactNode; bottomPad: number }) {
  // One open claim for the list, like the match cards: a fast double tap
  // pushed the live screen twice, so Back landed on a duplicate. The claim
  // itself is a fresh closure per render, so the stable opener reads it
  // through a ref — otherwise every directory update would redraw all rows.
  const claimOpen = useOpenClaim();
  const claimRef = useRef(claimOpen);
  useEffect(() => {
    claimRef.current = claimOpen;
  });
  const open = useCallback((code: string) => {
    if (claimRef.current()) router.push(`/live/${code}`);
  }, []);
  const renderCard = useCallback(({ item }: { item: PublicCard }) => <EveryoneRow x={item} onOpen={open} />, [open]);
  return (
    <FlatList
      data={cards}
      keyExtractor={(x) => x.code}
      renderItem={renderCard}
      ListHeaderComponent={
        <>
          {header}
          <View style={{ height: space(2) }} />
        </>
      }
      ListEmptyComponent={
        <Empty emoji={connected ? '🏏' : '📡'} title={connected ? 'No live matches right now' : 'Connecting…'} text={connected ? 'Matches show here while someone is scoring them.' : 'Looking for live matches.'} />
      }
      ItemSeparatorComponent={EveryoneSeparator}
      initialNumToRender={10}
      maxToRenderPerBatch={10}
      windowSize={7}
      removeClippedSubviews
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, marginBottom: -bottomPad }}
      contentContainerStyle={{ paddingBottom: bottomPad }}
    />
  );
}

/**
 * One directory row. Directory updates arrive as fresh card objects, so
 * identity memo would never hit: compare the fields the row actually
 * paints, and a ball in someone else's match redraws only their row.
 */
const EveryoneRow = memo(
  function EveryoneRow({ x, onOpen }: { x: PublicCard; onOpen: (code: string) => void }) {
    const c = useColors();
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={`${x.teams[0].name} vs ${x.teams[1].name}`} onPress={() => onOpen(x.code)} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: pressed ? '#16244A' : '#101B3A', borderRadius: 18, paddingHorizontal: space(4), paddingVertical: 14 })}>
        <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: x.teams[0].colour }} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
            {x.teams[0].name} <Text style={{ color: 'rgba(255,255,255,0.5)', fontWeight: '600' }}>vs</Text> {x.teams[1].name}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#E5383B', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#FFF' }} />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 10, letterSpacing: 1 }}>LIVE</Text>
            </View>
            <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12, fontWeight: '600' }}>{x.overs} overs</Text>
            {x.watch?.[0] ? <Ionicons name="logo-youtube" size={15} color="#FF4D4D" /> : null}
            {x.watch?.[1] ? <Ionicons name="logo-facebook" size={15} color="#5B9BFF" /> : null}
          </View>
        </View>
        {x.score ? <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 15 }}>{x.score.replace(/^\S+ /, '')}</Text> : null}
        <Ionicons name="chevron-forward" size={18} color={c.muted} />
      </Pressable>
    );
  },
  (a, b) =>
    a.onOpen === b.onOpen &&
    a.x.code === b.x.code &&
    a.x.score === b.x.score &&
    a.x.overs === b.x.overs &&
    a.x.teams[0].name === b.x.teams[0].name &&
    a.x.teams[1].name === b.x.teams[1].name &&
    a.x.teams[0].colour === b.x.teams[0].colour &&
    !!a.x.watch?.[0] === !!b.x.watch?.[0] &&
    !!a.x.watch?.[1] === !!b.x.watch?.[1],
);

/** While choosing, a tap toggles the match instead of opening it; a tick shows it is chosen. */
function SelectWrap({ on, onTap, children }: { on: boolean | undefined; onTap: (() => void) | undefined; children: React.ReactNode }) {
  return (
    <View>
      {children}
      {onTap ? <Pressable accessibilityLabel={on ? 'Unselect' : 'Select'} onPress={onTap} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} /> : null}
      {on ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: 8, right: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFC93C', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="checkmark" size={16} color="#3A2A00" />
        </View>
      ) : null}
    </View>
  );
}
