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
import { Button, Empty, Screen, TournamentLogo } from '@/ui/kit';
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

/** One tournament, compact broadcast card (redesign 2026-12-21): logo, name,
 *  teams/overs/dates, status chip, gold progress — no View Details button,
 *  the whole card opens it, like My Matches. */
function TournamentCard({ t, status, dates, played }: { t: Tournament; status: TournamentStatus; dates: string; played: number }) {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: card double-push
  const chip = CHIP[status];
  const total = t.fixtures.length;
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={`${t.name}, ${chip.label.toLowerCase()}`}
      onPress={() => { if (claimOpen()) router.push(`/tournaments/${t.id}`); }}
      scaleTo={0.98}
      style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: 20, padding: space(4), gap: space(3), shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <TournamentLogo logoUrl={t.logoUrl} size={50} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontWeight: '800', fontSize: 16, lineHeight: 20, color: c.text }} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>
            {t.name}
          </Text>
          <Text style={{ color: c.muted, fontSize: 12, fontWeight: '600' }} numberOfLines={2}>
            {t.teams.length} teams · {t.overs} overs · {dates}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <View style={{ backgroundColor: chip.bg, paddingHorizontal: 9, paddingVertical: 3.5, borderRadius: radius.pill }}>
            <Text style={{ color: chip.fg, fontWeight: '800', fontSize: 11 }}>{chip.label}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={c.muted} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: c.surface2, overflow: 'hidden' }}>
          <View style={{ width: `${String(total ? Math.round((played / total) * 100) : 0)}%`, height: 6, backgroundColor: '#FFC93C' }} />
        </View>
        <Text style={{ color: c.muted, fontSize: 12, fontWeight: '700' }}>
          {played}/{total} played
        </Text>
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
    .map((t) => ({ t, status: tournamentStatus(t, stateFor), dates: tournamentDates(t, byId), played: t.fixtures.filter((f) => !!(f.matchId ? stateFor(f.matchId)?.result : undefined)).length }))
    .filter((r) => (filter === 'all' || r.status === filter) && (!needle || r.t.name.toLowerCase().includes(needle)));
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };

  return (
    <Screen nav="tournaments">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '800', letterSpacing: -0.4 }} numberOfLines={1}>My Tournaments</Text>
          <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '600' }}>{tournaments.length} tournament{tournaments.length === 1 ? '' : 's'}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Public tournament directory"
          onPress={() => { if (claimOpen()) router.push('/directory' as never); }}
          style={({ pressed }) => ({ width: 38, height: 38, borderRadius: 19, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
        >
          <Ionicons name="globe-outline" size={20} color="#B8860B" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Today — organizer dashboard"
          onPress={() => { if (claimOpen()) router.push('/dashboard' as never); }}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#101B3A', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 8, opacity: pressed ? 0.85 : 1 })}
        >
          <Ionicons name="today" size={15} color="#FFC93C" />
          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12.5 }}>Today</Text>
        </Pressable>
      </View>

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
              style={({ pressed }) => ({ flex: 1, alignItems: 'center', paddingHorizontal: 4, paddingVertical: 8, borderRadius: radius.lg, backgroundColor: on ? c.primary : c.surface, borderWidth: 1, borderColor: on ? c.primary : c.line, opacity: pressed ? 0.85 : 1 })}
            >
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} maxFontSizeMultiplier={1.3} style={{ color: on ? c.onPrimary : c.text, fontWeight: on ? '800' : '600', fontSize: 11.5 }}>
                {f.label}
              </Text>
              <Text maxFontSizeMultiplier={1.3} style={{ color: on ? 'rgba(255,255,255,0.85)' : c.muted, fontWeight: '800', fontSize: 11, marginTop: 1 }}>
                {f.value === 'all' ? tournaments.length : tournaments.filter((t) => tournamentStatus(t, stateFor) === f.value).length}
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
            <TournamentCard key={r.t.id} t={r.t} status={r.status} dates={r.dates} played={r.played} />
          ))}
        </View>
      ) : (
        <Empty emoji="🔍" title="No tournaments found" text={needle ? 'Try another name.' : 'Try another filter.'} />
      )}
    </Screen>
  );
}
