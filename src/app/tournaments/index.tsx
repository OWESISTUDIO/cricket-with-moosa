import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { Tournament } from '@/engine/tournament';
import { tournamentStatus, type TournamentStatus } from '@/home/sections';
import { stateOf, useMatches, type StoredMatch } from '@/store/matches';
import { useTournaments } from '@/store/tournaments';
import { claimBack } from '@/ui/backClaim';
import { useOpenClaim } from '@/ui/MatchCards';
import { Button, Empty, Screen } from '@/ui/kit';
import { Squish } from '@/ui/Motion';
import { Text, TextInput } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

type Filter = 'all' | TournamentStatus;

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'future', label: 'Upcoming' },
  { value: 'happening', label: 'Past' },
  { value: 'past', label: 'Completed' },
];

// FAISAL's category names (2026-12-07): a started tournament with fixtures still to
// play is "Past" — it keeps the green tint so it still reads as in progress; a finished
// one is "Completed". The status underneath is unchanged, only the words moved.
const CHIP: Record<TournamentStatus, { label: string; bg: string; fg: string }> = {
  happening: { label: 'Past', bg: '#E8F6EE', fg: '#1E7A4C' },
  future: { label: 'Upcoming', bg: '#E8EEF7', fg: '#1B2A5E' },
  past: { label: 'Completed', bg: '#EFEEE9', fg: '#6B6B66' },
};

const dayStart = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const dayLabel = (ms: number, withYear: boolean) =>
  new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' as const } : {}) });

/**
 * The days a tournament spans, from its fixtures' own matches: a match still waiting
 * carries its planned day (scheduledDay); once started, the day it actually started on
 * stands (starting clears the planned day); a created match with neither counts from the
 * day it was made. A tournament whose fixtures have no matches yet shows the day the
 * tournament itself was created. Nothing is invented — every date comes off a record.
 */
function tournamentDates(t: Tournament, byId: Map<string, StoredMatch>): string {
  const days: number[] = [];
  for (const f of t.fixtures) {
    if (!f.matchId) continue;
    const m = byId.get(f.matchId);
    if (!m) continue;
    days.push(dayStart(m.scheduledDay ?? m.startedAt ?? m.createdAt));
  }
  if (!days.length) return dayLabel(dayStart(t.createdAt), true);
  const lo = Math.min(...days);
  const hi = Math.max(...days);
  if (lo === hi) return dayLabel(lo, true);
  const sameYear = new Date(lo).getFullYear() === new Date(hi).getFullYear();
  return sameYear ? `${dayLabel(lo, false)} – ${dayLabel(hi, true)}` : `${dayLabel(lo, true)} – ${dayLabel(hi, true)}`;
}

/** One tournament as the design's card: trophy, name, its real dates, status, View Details. */
function TournamentCard({ t, status, dates }: { t: Tournament; status: TournamentStatus; dates: string }) {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: card double-push
  const chip = CHIP[status];
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={`${t.name}, ${chip.label.toLowerCase()}`}
      onPress={() => { if (claimOpen()) router.push(`/tournaments/${t.id}`); }}
      scaleTo={0.98}
      style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, padding: space(4) }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: '#FFC93C', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="trophy" size={27} color="#3A2A00" />
        </View>
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={{ fontWeight: '800', fontSize: 16, lineHeight: 20 }} numberOfLines={2}>
            {t.name}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Ionicons name="calendar-outline" size={13} color={c.muted} />
            <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '600' }}>{dates}</Text>
          </View>
          <View style={{ alignSelf: 'flex-start', backgroundColor: chip.bg, paddingHorizontal: 9, paddingVertical: 3.5, borderRadius: radius.pill }}>
            <Text style={{ color: chip.fg, fontWeight: '700', fontSize: 11 }}>{chip.label}</Text>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={20} color={c.muted} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: c.surface2, borderRadius: radius.md, paddingVertical: 9, marginTop: space(3.5) }}>
        <Text style={{ fontWeight: '700', fontSize: 13.5 }}>View Details</Text>
        <Ionicons name="chevron-forward" size={14} color={c.text} />
      </View>
    </Squish>
  );
}

/**
 * My Tournaments, like the Gemini design: navy header, back + title, bordered filter
 * pills (All / Upcoming / Past / Completed), a search field, and
 * one card per tournament. The pills are the old sections as filters — future = nothing
 * started, happening = started with fixtures still to play ("Past"), past = every
 * fixture done ("Completed").
 * Search only matches tournament names. The list keeps the store's order (newest first).
 */
export default function Tournaments() {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: Today/directory/New double-push
  const tournaments = useTournaments();
  const matches = useMatches();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const byId = useMemo(() => new Map(matches.map((m) => [m.setup.id, m])), [matches]);
  const stateFor = (mid: string) => {
    const m = byId.get(mid);
    return m ? stateOf(m) : undefined;
  };
  const needle = q.trim().toLowerCase();
  const rows = tournaments
    .map((t) => ({ t, status: tournamentStatus(t, stateFor), dates: tournamentDates(t, byId) }))
    .filter((r) => (filter === 'all' || r.status === filter) && (!needle || r.t.name.toLowerCase().includes(needle)));
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };

  return (
    <Screen nav="tournaments">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ flex: 1, color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>My Tournaments</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Today — organizer dashboard"
          onPress={() => { if (claimOpen()) router.push('/dashboard' as never); }}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#101B3A', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 8, opacity: pressed ? 0.85 : 1 })}
        >
          <Ionicons name="today" size={15} color="#FFC93C" />
          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12.5 }}>Today</Text>
        </Pressable>
      </View>

      {/* The public directory (item 82): other organizers' public tournaments. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Public tournament directory"
        onPress={() => { if (claimOpen()) router.push('/directory' as never); }}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.lg, paddingHorizontal: 14, paddingVertical: 11, marginBottom: space(3), opacity: pressed ? 0.85 : 1 })}
      >
        <Ionicons name="globe-outline" size={19} color="#B8860B" />
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '800', fontSize: 14 }}>Public directory</Text>
          <Text style={{ color: c.muted, fontSize: 12 }}>Tournaments from every organizer, their tables and live matches</Text>
        </View>
        <Ionicons name="chevron-forward" size={17} color={c.muted} />
      </Pressable>

      {/* All four pills on one row, styled exactly like My Matches: spread across the
          full row width with even spacing, each pill white with its own soft-line
          border, the active one red-filled. */}
      {/* Issue 56: wrap at large font instead of truncating pill labels. */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, marginBottom: space(3) }}>
        {FILTERS.map((f) => {
          const on = filter === f.value;
          return (
            <Pressable
              key={f.value}
              accessibilityRole="tab"
              accessibilityLabel={f.label}
              accessibilityState={{ selected: on }}
              onPress={() => setFilter(f.value)}
              style={({ pressed }) => ({ alignItems: 'center', paddingHorizontal: 10, paddingVertical: 9, borderRadius: radius.pill, backgroundColor: on ? c.primary : c.surface, borderWidth: 1, borderColor: on ? c.primary : c.line, opacity: pressed ? 0.85 : 1 })}
            >
              <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ color: on ? c.onPrimary : c.text, fontWeight: on ? '800' : '600', fontSize: 12.5 }}>
                {f.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.pill, paddingHorizontal: 14, marginBottom: space(4) }}>
        <Ionicons name="search" size={18} color={c.muted} />
        <TextInput placeholder="Search tournaments..." placeholderTextColor={c.muted} value={q} onChangeText={setQ} style={{ flex: 1, paddingVertical: 12, color: c.text, fontSize: 15 }} />
        {q ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setQ('')}>
            <Ionicons name="close-circle" size={18} color={c.muted} />
          </Pressable>
        ) : null}
      </View>

      {tournaments.length>0?<Button title="New tournament" onPress={()=>{if(claimOpen())router.push('/tournaments/new' as never);}}/>:null}
      {tournaments.length === 0 ? (
        <Empty
          emoji="🏆"
          title="No tournaments yet"
          text="Choose New tournament below."
          action={<Button title="New tournament" onPress={() => { if (claimOpen()) router.push('/tournaments/new' as never); }} />}
        />
      ) : rows.length ? (
        <View style={{ gap: space(3) }}>
          {rows.map((r) => (
            <TournamentCard key={r.t.id} t={r.t} status={r.status} dates={r.dates} />
          ))}
        </View>
      ) : (
        <Empty emoji="🔍" title="No tournaments found" text={needle ? 'Try another name.' : 'Try another filter.'} />
      )}
    </Screen>
  );
}
