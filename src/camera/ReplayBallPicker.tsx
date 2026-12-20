import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { chipFor } from '@/design/scoreModel';
import type { Palette } from '@/design/themes';
import type { MatchState } from '@/engine/types';
import type { StoredMatch } from '@/store/matches';
import { Text } from '@/ui/Text';
import { markBack } from '@/ui/backClaim';
import { replayPickerData, type ReplayBallState } from './replayPicker';

/**
 * The replay ball picker, shared by every surface that can ask for a
 * replay (issues 33/34): the camera phone, the owner's scoring phone
 * and the joining scorer (app + web). Over by over like the
 * scoreboard — dropdown se over select karen, this over default;
 * neeche balls scoreboard wale circles mein, har ball ke neeche us ke
 * baad ka score. Balls this phone cannot replay (no scored time, or
 * bowled before recording started) are dimmed and say why on tap —
 * never a dead tap (issue 33).
 */

const PALETTE: Palette = {
  bg: '#0A1F44', panel: '#FFFFFF', text: '#0A1F44', muted: 'rgba(255,255,255,0.65)',
  accent: '#FFC93C', four: '#1E7A4C', six: '#7B2CBF', wicket: '#D62828',
};

const REASON: Record<Exclude<ReplayBallState, 'ok'>, string> = {
  'no-time': 'Is ball ka replay time is phone par nahi hai — ye ball replay nahi ho sakti. Koi aur ball chunen.',
  'before-recording': 'Ye ball recording shuru hone se pehle ki hai — is ka video nahi hai. Recording ke baad wali ball chunen.',
};

export function ReplayBallPicker({
  match,
  state,
  times,
  pieces,
  onPick,
  onClose,
}: {
  match: Pick<StoredMatch, 'setup' | 'events'>;
  state: MatchState;
  /** Scored times on this phone, when it holds them (owner/camera). */
  times?: readonly number[];
  /** Recording pieces on this phone, when it holds them. */
  pieces?: readonly { start: number; end?: number }[];
  onPick: (eventIndex: number) => void;
  onClose: () => void;
}) {
  const [overKey, setOverKey] = useState<string | null>(null);
  const [dropOpen, setDropOpen] = useState(false);
  const [note, setNote] = useState('');
  const data = replayPickerData(match.setup, match.events, state, times || pieces ? { times, pieces } : undefined);
  const sel = data.overs.find((o) => o.key === (overKey ?? data.currentKey)) ?? data.overs[data.overs.length - 1];
  const overLabel = (o: NonNullable<typeof sel>) =>
    `${o.innings > 0 ? `Innings ${String(o.innings + 1)} · ` : ''}Over ${String(o.over)}${o.isCurrent ? ' (This over)' : ''}`;
  return (
    <View style={{ width: '100%', maxWidth: 460, backgroundColor: 'rgba(10,31,68,0.94)', borderRadius: 18, padding: 12, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ color: '#FFF', fontWeight: '800', flex: 1 }}>Replay — ball chunen</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close ball picker" hitSlop={10} onPress={() => { markBack(); onClose(); }}>
          <Ionicons name="close" size={20} color="#FFF" />
        </Pressable>
      </View>
      {sel ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Select over"
            onPress={() => setDropOpen((v) => !v)}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, opacity: pressed ? 0.8 : 1 })}
          >
            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 15, flex: 1 }}>{overLabel(sel)}</Text>
            <Text style={{ color: '#FFC93C', fontWeight: '800', fontSize: 13 }}>
              {String(sel.totalRuns)} run{sel.wickets ? ` · ${String(sel.wickets)} wkt` : ''}{sel.scoreAfter ? ` · Score ${sel.scoreAfter}` : ''}
            </Text>
            <Ionicons name={dropOpen ? 'chevron-up' : 'chevron-down'} size={18} color="#FFF" />
          </Pressable>
          {dropOpen ? (
            <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled>
              {[...data.overs].reverse().map((o) => (
                <Pressable
                  key={o.key}
                  accessibilityRole="button"
                  accessibilityLabel={overLabel(o)}
                  onPress={() => { setOverKey(o.key); setDropOpen(false); setNote(''); }}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, backgroundColor: o.key === sel.key ? 'rgba(255,201,60,0.22)' : 'transparent', opacity: pressed ? 0.75 : 1 })}
                >
                  <Text style={{ color: '#FFF', fontWeight: o.key === sel.key ? '900' : '600', flex: 1 }}>{overLabel(o)}</Text>
                  <Text style={{ color: 'rgba(255,255,255,0.75)', fontWeight: '700', fontSize: 13 }}>
                    {String(o.totalRuns)} run{o.wickets ? ` · ${String(o.wickets)} wkt` : ''}{o.scoreAfter ? ` · ${o.scoreAfter}` : ''}
                  </Text>
                  {o.key === sel.key ? <Ionicons name="checkmark" size={16} color="#FFC93C" /> : null}
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          {sel.balls.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {sel.balls.map((b) => {
                const c = chipFor(b.mark, PALETTE);
                const unavailable = b.state !== undefined && b.state !== 'ok';
                return (
                  <Pressable
                    key={`${sel.key}-${String(b.eventIndex)}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Replay ball ${b.overBall} ${b.mark.label}, score ${b.scoreAfter}${unavailable ? ', not available' : ''}`}
                    accessibilityState={{ disabled: unavailable }}
                    onPress={() => {
                      if (unavailable) {
                        setNote(REASON[b.state as Exclude<ReplayBallState, 'ok'>]);
                        return;
                      }
                      onPick(b.eventIndex);
                    }}
                    style={({ pressed }) => ({ alignItems: 'center', gap: 3, opacity: unavailable ? 0.35 : pressed ? 0.7 : 1 })}
                  >
                    <View style={{ minWidth: 40, height: 40, paddingHorizontal: 5, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg, borderWidth: c.border ? 1.5 : 0, borderColor: c.border ?? 'transparent' }}>
                      <Text style={{ color: c.fg, fontWeight: '900', fontSize: 17 }}>{c.label}</Text>
                    </View>
                    <Text style={{ color: 'rgba(255,255,255,0.85)', fontWeight: '700', fontSize: 11 }}>{b.overBall}</Text>
                    <Text style={{ color: '#FFC93C', fontWeight: '800', fontSize: 11 }}>{b.scoreAfter}</Text>
                    {b.mark.speedKmh ? <Text style={{ color: 'rgba(255,255,255,0.6)', fontWeight: '600', fontSize: 10 }}>{String(b.mark.speedKmh)} km/h</Text> : null}
                  </Pressable>
                );
              })}
              {Array.from({ length: sel.emptySlots }, (_, i) => (
                <View key={`empty-${String(i)}`} style={{ alignItems: 'center', gap: 3 }}>
                  <View style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.4)' }} />
                  <Text style={{ color: 'rgba(255,255,255,0.4)', fontWeight: '700', fontSize: 11 }}>{String(sel.over)}.{String(sel.balls.filter((b) => b.mark.legal).length + i + 1)}</Text>
                  <Text style={{ color: 'transparent', fontWeight: '800', fontSize: 11 }}>0-0</Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>Is over mein abhi koi ball nahi hui.</Text>
          )}
          {note ? <Text accessibilityLiveRegion="polite" style={{ color: '#FFC93C', fontWeight: '700', fontSize: 12 }}>{note}</Text> : null}
        </>
      ) : (
        <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>Abhi koi ball nahi hui.</Text>
      )}
    </View>
  );
}
