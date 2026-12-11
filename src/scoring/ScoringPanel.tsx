import { Ionicons } from '@expo/vector-icons';
import { type ReactNode, useRef, useState } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, Share, Vibration, View, type ViewStyle } from 'react-native';
import { Text } from '@/ui/Text';
import { parScore } from '@/engine/dls';
import { batsmanForm, formLine, headToHead, matchup, matchupLine } from '@/engine/history';
import { summaryText } from '@/engine/summary';
import { liveUrl } from '@/live/links';
import type { DismissalKind, Extra, MatchEvent, MatchState, NoBallRunsFrom, PlayerId } from '@/engine/types';
import { readableOn } from '@/design/themes';
import { clearAutoSpeed, getAutoSpeedState, SUGGESTION_FRESH_MS } from '@/live/autoSpeed';
import { record, stateOf, undo, useMatches, usePersistError, type StoredMatch } from '@/store/matches';
import { Button, Choice, Label } from '@/ui/kit';
import { ResultCard } from './ResultCard';
import { SpeedTimer } from './SpeedTimer';
import { radius, space, useColors, type Colors } from '@/ui/tokens';

const DISMISSALS: { value: DismissalKind; label: string }[] = [
  { value: 'bowled', label: 'Bowled' },
  { value: 'caught', label: 'Caught' },
  { value: 'lbw', label: 'LBW' },
  { value: 'runout', label: 'Run out' },
  { value: 'stumped', label: 'Stumped' },
  { value: 'hitwicket', label: 'Hit wicket' },
  { value: 'retired', label: 'Retired out' },
];

type Sheet = { kind: 'extra'; extra: Extra } | { kind: 'wicket' } | null;

/**
 * One tap to send the score on WhatsApp: the same text summary the match
 * screen's share sheet sends (scores, result, live link), through the same
 * share sheet — shown at the innings break and at the result, the two moments
 * anyone actually wants to send it.
 */
function ShareScoreButton({ match, state }: { match: StoredMatch; state: MatchState }) {
  return (
    <Button
      title="Share score on WhatsApp"
      tone="secondary"
      icon={<Ionicons name="logo-whatsapp" size={18} color="#1E7A4C" />}
      onPress={() => void Share.share({ message: summaryText(state, liveUrl(match.liveCode), match.events) }).catch(() => undefined)}
    />
  );
}

/**
 * Everything the scorer touches: who comes in, the keypad, extras, wickets, undo. Used on the
 * scoring screen and on top of the camera, so both behave exactly the same.
 */
/** Where a scored ball goes: this phone's match (the default), or the owner's phone over the net. */
export interface ScoreActions {
  record: (event: MatchEvent) => Promise<string | null>;
  undo: () => Promise<string | null>;
}

export function ScoringPanel({ match, state, compact, actions, allowEndInnings, split, cameraOpen }: { match: StoredMatch; state: MatchState; compact?: boolean; actions?: ScoreActions; allowEndInnings?: boolean; split?: boolean; cameraOpen?: boolean }) {
  const act: ScoreActions = actions ?? {
    record: (event) => record(match.setup.id, event),
    undo: async () => {
      await undo(match.setup.id);
      return null;
    },
  };
  const c = useColors();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Stays on screen until a later save succeeds: the last ball may not be on this phone.
  const persistError = usePersistError();
  // The ball just undone, so a stray tap on Undo can be put back in one touch.
  const [undone, setUndone] = useState<MatchEvent | null>(null);
  // Speed measured for the next ball (SpeedTimer) — attached to it when recorded, then cleared.
  const [pendingSpeed, setPendingSpeed] = useState<number | null>(null);
  // Bumps when a ball is recorded, so the timer remounts fresh for the next ball.
  const [speedNonce, setSpeedNonce] = useState(0);
  const names = new Map(match.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  const name = (p: PlayerId | null) => (p ? (names.get(p) ?? '?') : '—');
  // History from the OTHER matches on this phone: the head-to-head line
  // (item 27) and each incoming batter's recent form (item 28). On a phone
  // without the history both simply stay empty and nothing extra shows.
  const allMatches = useMatches();
  const otherStates = allMatches
    .filter((m) => m.setup.id !== match.setup.id)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(stateOf);
  const h2h = headToHead(match.setup.teams[0].name, match.setup.teams[1].name, otherStates);
  const inn = state.current;
  // The live pair's all-time matchup (item 37): striker vs the current bowler,
  // across every stored match including this one so far. Null when they have
  // never met — nothing shows rather than a line of zeros.
  const pairNow = (() => {
    if (!inn.striker || !inn.bowler) return null;
    const sName = match.setup.teams.flatMap((t) => t.players).find((p) => p.id === inn.striker)?.name;
    const bName = match.setup.teams.flatMap((t) => t.players).find((p) => p.id === inn.bowler)?.name;
    if (!sName || !bName) return null;
    const m = matchup(sName, bName, [...otherStates, state]);
    return m ? { sName, bName, m } : null;
  })();
  const batting = match.setup.teams[inn.batting];
  const bowling = match.setup.teams[inn.batting === 0 ? 1 : 0];

  // Two deliveries are always seconds apart; a second ball inside 400 ms is a thumb bouncing
  // on the key in the sun, not cricket. It is ignored so it never becomes a phantom ball.
  const lastBallAt = useRef(0);
  const send = async (event: MatchEvent) => {
    setUndone(null);
    if (event.type === 'ball') {
      const now = Date.now();
      if (now - lastBallAt.current < 400) return;
      lastBallAt.current = now;
      // The speed on the ball: a fresh high-confidence auto measurement from
      // the replay. A medium auto speed only lands here if the scorer tapped
      // Use in the speed panel (it sets pendingSpeed).
      let speed = pendingSpeed;
      if (speed === null) {
        const auto = getAutoSpeedState();
        if (auto.status === 'measured' && auto.confidence === 'high' && now - auto.at < SUGGESTION_FRESH_MS) {
          speed = auto.speedKmh;
        }
      }
      if (speed !== null) event = { ...event, speedKmh: speed };
    }
    const problem = await act.record(event);
    setMessage(problem);
    if (!problem) {
      setSheet(null);
      if (event.type === 'ball') {
        setPendingSpeed(null);
        // The delivery is scored: forget its auto suggestion so it can never
        // leak onto the next ball.
        clearAutoSpeed();
        setSpeedNonce((n) => n + 1);
      }
    }
  };

  let main: ReactNode;
  if (state.result) {
    main = (
      <View style={{ gap: space(3) }}>
        <ResultCard state={state} colours={match.teamColours} />
        {state.result.kind === 'tie' ? (
          <Button title="Play a Super Over" onPress={() => void send({ type: 'super-over' })} />
        ) : null}
        <ShareScoreButton match={match} state={state} />
      </View>
    );
  } else if (inn.needs === 'openers') {
    main = (
      <View style={{ gap: space(3) }}>
        {state.innings.length >= 2 && inn.order.length === 0 ? <ShareScoreButton match={match} state={state} /> : null}
        <PickOpeners state={state} onDone={send} />
      </View>
    );
  } else if (inn.needs === 'batter') {
    const candidates = batting.players.filter((p) => !inn.order.includes(p.id) || inn.batters.find((b) => b.player === p.id)?.out?.kind === 'retired').map((p) => p.id);
    // Each candidate's last-five-innings form, shown under his name (item 28).
    const subs = new Map<PlayerId, string>();
    for (const id of candidates) {
      const line = formLine(batsmanForm(name(id), batting.name, otherStates));
      if (line) subs.set(id, `Last 5: ${line}`);
    }
    main = (
      <PickOne
        title="New batter"
        players={candidates}
        name={name}
        subs={subs}
        askStrike={!!inn.striker || !!inn.nonStriker}
        onPick={(p, onStrike) => send({ type: 'batter', player: p, onStrike })}
      />
    );
  } else if (inn.needs === 'bowler') {
    main = (
      <PickOne
        title="Who bowls the next over?"
        players={bowling.players.map((p) => p.id).filter((p) => p !== inn.lastOverBowler)}
        name={name}
        onPick={(p) => send({ type: 'bowler', player: p })}
      />
    );
  } else {
    main = (
      <Keypad
        c={c}
        compact={compact}
        fill={split}
        onRuns={(runs) => send({ type: 'ball', runs, ...(runs === 4 || runs === 6 ? { boundary: true } : {}) })}
        onExtra={(extra) => setSheet({ kind: 'extra', extra })}
        onWicket={() => setSheet({ kind: 'wicket' })}
      />
    );
  }

  // In the camera split the pane never scrolls (FAISAL's ruling): the pad is a fixed,
  // flex-sized block, and anything that is not the pad — the pickers, the result card —
  // floats over it in an overlay instead of pushing it down the page.
  const overlayMain = !!split && (state.result !== null || inn.needs !== null);

  return (
    <View style={split ? { flex: 1, gap: space(2) } : { gap: space(3) }}>
      {/* Ball speed belongs to the camera (FAISAL, 2026-12-08): the panel shows
          only where the studio passes cameraOpen — its scoring sheet, with the
          camera measuring. On the plain scoring screen and on a remote scorer's
          phone there is no camera, so the option is hidden there entirely. The
          split never shows it either: that pane must fit without scrolling, and
          high-confidence speeds still attach to the ball by themselves (send). */}
      {!split && cameraOpen && !state.result && inn.needs === null ? <SpeedTimer key={speedNonce} onMeasured={setPendingSpeed} /> : null}
      {/* Head-to-head (item 27): the all-time record between these two teams on
          this phone — wins for both sides, ties counted, no-results kept
          separate. App-only by FAISAL's ruling: never on a poster. */}
      {!split && h2h ? (
        <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '700', textAlign: 'center' }}>
          {`HEAD TO HEAD · ${match.setup.teams[0].short} ${String(h2h.wins[0])} — ${String(h2h.wins[1])} ${match.setup.teams[1].short}${h2h.tied ? ` · ${String(h2h.tied)} tied` : ''}${h2h.noResult ? ` · ${String(h2h.noResult)} no result` : ''} · ${String(h2h.played)} played`}
        </Text>
      ) : null}
      {/* Matchup (item 37): the striker's record against this bowler, small and
          quiet under the head-to-head — only when the pair has actually met. */}
      {!split && pairNow ? (
        <Text style={{ color: c.muted, fontSize: 12, fontWeight: '600', textAlign: 'center' }}>
          {`${pairNow.sName} v ${pairNow.bName} · ${matchupLine(pairNow.m)}`}
        </Text>
      ) : null}
      {!split && !state.result && state.setup.targetOverride != null && state.innings.length === 2
        ? (() => {
            const par = parScore(state);
            return par != null ? (
              <View style={{ backgroundColor: c.surface2, borderRadius: radius.md, padding: space(3) }}>
                <Text style={{ color: c.text, fontWeight: '700', textAlign: 'center' }}>
                  🌧 Rain-affected — revised target {String(state.target ?? '')} · Par score now {String(par)}
                </Text>
                <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center', marginTop: 2 }}>A DLS-style guide, not official DLS.</Text>
              </View>
            ) : null;
          })()
        : null}
      {overlayMain ? <View style={{ flex: 1 }} /> : main}
      {!split && undone ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: c.surface2, borderRadius: radius.md, padding: space(3) }}>
          <Text style={{ flex: 1, color: c.text }}>Last ball undone.</Text>
          <Pressable accessibilityLabel="Redo"
            accessibilityRole="button"
            hitSlop={8}
            onPress={async () => {
              const ev = undone;
              setUndone(null);
              if (ev) setMessage(await act.record(ev));
            }}
          >
            <Text style={{ color: c.primary, fontWeight: '800' }}>Redo</Text>
          </Pressable>
        </View>
      ) : null}
      {!split && persistError ? (
        <View style={{ backgroundColor: c.dangerSoft, borderRadius: radius.md, padding: space(3) }}>
          <Text style={{ color: c.danger, fontWeight: '700', textAlign: 'center' }}>{persistError}</Text>
        </View>
      ) : null}
      {!split && message ? (
        <View style={{ backgroundColor: c.dangerSoft, borderRadius: radius.md, padding: space(3) }}>
          <Text style={{ color: c.danger, fontWeight: '700', textAlign: 'center' }}>{message}</Text>
        </View>
      ) : null}
      {match.events.length === 0 ? null : (
      <View style={{ flexDirection: 'row', gap: space(3) }}>
        <Button
          title="↶ Undo"
          tone="secondary"
          style={{ flex: 1 }}
          disabled={match.events.length === 0}
          onPress={async () => {
            setMessage(null);
            setUndone(match.events[match.events.length - 1] ?? null);
            setMessage(await act.undo());
          }}
        />
        {!state.result && inn.striker && inn.nonStriker ? (
          <Button title="⇄ Strike" tone="secondary" style={{ flex: 1 }} onPress={() => send({ type: 'swap' })} />
        ) : null}
      </View>
      )}
      {!state.result && (!compact || allowEndInnings) && inn.order.length > 0 ? (
        <Button
          title="End innings"
          tone="ghost"
          onPress={() => {
            const end = () => void send({ type: 'end-innings', reason: 'declared' });
            if (Platform.OS === 'web') {
              if (typeof window !== 'undefined' && window.confirm('End this innings now?')) end();
            } else {
              Alert.alert('End innings?', 'This innings will end now.', [{ text: 'Cancel' }, { text: 'End', onPress: end }]);
            }
          }}
        />
      ) : null}

      {overlayMain ? (
        // The pickers and the result card float over the pad (own internal scroll for a
        // long player list) — the pane behind them stays fixed and never scrolls.
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#0C1220', zIndex: 10 }}>
          <ScrollView contentContainerStyle={{ padding: space(2), gap: space(3) }} keyboardShouldPersistTaps="handled">
            {main}
          </ScrollView>
        </View>
      ) : null}
      {split && undone ? (
        <View style={{ position: 'absolute', left: space(2), right: space(2), bottom: space(2), zIndex: 20, flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: c.surface2, borderRadius: radius.md, padding: space(3), shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}>
          <Text style={{ flex: 1, color: c.text }}>Last ball undone.</Text>
          <Pressable accessibilityLabel="Redo"
            accessibilityRole="button"
            hitSlop={8}
            onPress={async () => {
              const ev = undone;
              setUndone(null);
              if (ev) setMessage(await act.record(ev));
            }}
          >
            <Text style={{ color: c.primary, fontWeight: '800' }}>Redo</Text>
          </Pressable>
        </View>
      ) : null}

      <ExtraSheet sheet={sheet} onClose={() => setSheet(null)} onSend={send} />
      <WicketSheet open={sheet?.kind === 'wicket'} state={state} name={name} onClose={() => setSheet(null)} onSend={send} />
    </View>
  );
}

/** A short tick under the finger on phones, so a scorer feels every entry go in. */
function tick(strong = false): void {
  if (Platform.OS === 'android') Vibration.vibrate(strong ? 35 : 12);
}

function Key({ label, sub, onPress, bg, fg, big, strong, fill }: { label: string; sub?: string; onPress: () => void; bg: string; fg: string; big?: boolean; strong?: boolean; fill?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sub ? `${label} ${sub}` : label}
      onPress={() => {
        tick(strong);
        onPress();
      }}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: fill ? '0%' : '22%',
        ...(fill ? {} : { height: big ? 70 : 54 }),
        borderRadius: 20,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.85 : 1,
        transform: [{ scale: pressed ? 0.94 : 1 }],
        shadowColor: '#000',
        shadowOpacity: pressed ? 0.04 : 0.1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
        elevation: pressed ? 1 : 3,
      })}
    >
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: fg, fontSize: big ? 28 : 16, fontWeight: '800', paddingHorizontal: 4 }}>
        {label}
      </Text>
      {sub ? <Text style={{ color: fg, fontSize: 10, fontWeight: '700', opacity: 0.85, letterSpacing: 1 }}>{sub}</Text> : null}
    </Pressable>
  );
}

function Keypad({
  c,
  compact,
  fill,
  onRuns,
  onExtra,
  onWicket,
}: {
  c: Colors;
  compact?: boolean | undefined;
  fill?: boolean | undefined;
  onRuns: (runs: number) => void;
  onExtra: (e: Extra) => void;
  onWicket: () => void;
}) {
  // In fill mode (the camera split) the three rows share the pane height evenly, so the
  // whole pad is always on screen at once — no fixed key heights, nothing to scroll.
  const row: ViewStyle = fill ? { flexDirection: 'row', gap: 8, flex: 1 } : { flexDirection: 'row', gap: 8 };
  return (
    <View style={fill ? { flex: 1, gap: 8 } : { gap: 8 }}>
      <View style={row}>
        {[0, 1, 2, 3].map((r) => (
          <Key key={r} fill={fill} big={!compact} label={r === 0 ? '0' : String(r)} sub={r === 0 ? 'dot' : undefined} bg={c.surface} fg={c.text} onPress={() => onRuns(r)} />
        ))}
      </View>
      <View style={row}>
        <Key fill={fill} big={!compact} strong label="4" sub="FOUR" bg={c.four} fg={readableOn(c.four)} onPress={() => onRuns(4)} />
        <Key fill={fill} big={!compact} strong label="6" sub="SIX" bg={c.six} fg={readableOn(c.six)} onPress={() => onRuns(6)} />
        <Key fill={fill} big={!compact} strong label="OUT" bg={c.danger} fg={readableOn(c.danger)} onPress={onWicket} />
      </View>
      <View style={row}>
        <Key fill={fill} label="Wide" bg={c.accentSoft} fg={c.accent} onPress={() => onExtra('wide')} />
        <Key fill={fill} label="No-ball" bg={c.accentSoft} fg={c.accent} onPress={() => onExtra('noball')} />
        <Key fill={fill} label="Bye" bg={c.infoSoft} fg={c.info} onPress={() => onExtra('bye')} />
        <Key fill={fill} label="Leg-bye" bg={c.infoSoft} fg={c.info} onPress={() => onExtra('legbye')} />
      </View>
    </View>
  );
}

function BottomSheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const c = useColors();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' }} onPress={onClose} />
      {/* At most most of the screen tall, and scrolling inside, so the last choices are reachable. */}
      <View style={{ backgroundColor: c.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '88%', maxWidth: 720, width: '100%', alignSelf: 'center' }}>
        <ScrollView contentContainerStyle={{ padding: space(5), paddingBottom: space(8), gap: space(3) }} keyboardShouldPersistTaps="handled">
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: c.line, marginBottom: 4 }} />
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{title}</Text>
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

function ExtraSheet({ sheet, onClose, onSend }: { sheet: Sheet; onClose: () => void; onSend: (e: MatchEvent) => Promise<void> }) {
  const c = useColors();
  const [from, setFrom] = useState<NoBallRunsFrom>('bat');
  const extra = sheet?.kind === 'extra' ? sheet.extra : null;
  const title =
    extra === 'wide' ? 'Wide: runs run?' : extra === 'noball' ? 'No-ball: runs?' : extra === 'bye' ? 'Bye: runs?' : 'Leg-bye: runs?';
  const options = extra === 'noball' ? [0, 1, 2, 3, 4, 6] : extra === 'wide' ? [0, 1, 2, 3, 4] : [1, 2, 3, 4];
  return (
    <BottomSheet open={extra !== null} onClose={onClose} title={title}>
      {extra === 'noball' ? (
        <Choice
          value={from}
          onChange={setFrom}
          options={[
            { value: 'bat', label: 'Off the bat' },
            { value: 'bye', label: 'Bye' },
            { value: 'legbye', label: 'Leg-bye' },
          ]}
        />
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {options
          .filter((r) => !(extra === 'noball' && from !== 'bat' && r === 6))
          .map((r) => (
            <Key
              key={r}
              label={String(r)}
              sub={r === 4 ? 'boundary' : r === 6 ? 'six' : undefined}
              bg={c.surface2}
              fg={c.text}
              onPress={() => {
                if (!extra) return;
                // A wide that reaches the boundary is 5 wides, not a boundary: the
                // engine refuses boundary:true on a wide, so never send it.
                const boundary = extra !== 'wide' && (r === 4 || (r === 6 && extra === 'noball'));
                void onSend({
                  type: 'ball',
                  runs: r,
                  extra,
                  ...(extra === 'noball' ? { noBallRunsFrom: from } : {}),
                  ...(boundary ? { boundary: true } : {}),
                });
              }}
            />
          ))}
      </View>
    </BottomSheet>
  );
}

function WicketSheet({
  open,
  state,
  name,
  onClose,
  onSend,
}: {
  open: boolean;
  state: MatchState;
  name: (p: PlayerId | null) => string;
  onClose: () => void;
  onSend: (e: MatchEvent) => Promise<void>;
}) {
  const inn = state.current;
  const [kind, setKind] = useState<DismissalKind>('bowled');
  const [out, setOut] = useState<'striker' | 'nonStriker'>('striker');
  const [runs, setRuns] = useState(0);
  const [fielder, setFielder] = useState<PlayerId | ''>('');
  const bowling = state.setup.teams[inn.batting === 0 ? 1 : 0];
  const either = kind === 'runout' || kind === 'retired';
  const needsFielder = kind === 'caught' || kind === 'runout' || kind === 'stumped';
  const outPlayer = either && out === 'nonStriker' ? inn.nonStriker : inn.striker;

  return (
    <BottomSheet open={open} onClose={onClose} title="How out?">
      <Choice value={kind} onChange={setKind} options={DISMISSALS} />
      {either && inn.nonStriker ? (
        <>
          <Label>Who is out?</Label>
          <Choice
            value={out}
            onChange={setOut}
            options={[
              { value: 'striker', label: name(inn.striker) },
              { value: 'nonStriker', label: name(inn.nonStriker) },
            ]}
          />
        </>
      ) : null}
      {kind === 'runout' ? (
        <>
          <Label>Runs completed before the run out</Label>
          <Choice value={runs} onChange={setRuns} options={[0, 1, 2, 3].map((r) => ({ value: r, label: String(r) }))} />
        </>
      ) : null}
      {needsFielder ? (
        <>
          <Label>Fielder (optional)</Label>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Choice value={fielder} onChange={setFielder} options={[{ value: '', label: '—' }, ...bowling.players.map((p) => ({ value: p.id, label: p.name }))]} />
          </ScrollView>
        </>
      ) : null}
      <Button
        title={`${name(outPlayer)} out`}
        tone="danger"
        onPress={async () => {
          if (!outPlayer) return;
          await onSend({ type: 'ball', runs: kind === 'runout' ? runs : 0, wicket: { kind, out: outPlayer, ...(fielder ? { fielder } : {}) } });
          setKind('bowled');
          setOut('striker');
          setRuns(0);
          setFielder('');
        }}
      />
    </BottomSheet>
  );
}

/** Players as a tidy two-column list: number and name on one line, one tap each. */
function PlayerGrid({ players, value, onPick, exclude, subs }: { players: { id: PlayerId; name: string }[]; value?: string; onPick: (id: PlayerId) => void; exclude?: string[]; subs?: Map<PlayerId, string> }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 }}>
      {players.map((p, i) => {
        if (exclude?.includes(p.id)) return null;
        const on = p.id === value;
        return (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityLabel={p.name}
            onPress={() => onPick(p.id)}
            style={({ pressed }) => ({
              width: '48.5%',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingVertical: 10,
              paddingHorizontal: 10,
              borderRadius: radius.md,
              backgroundColor: on ? c.primarySoft : pressed ? c.surface2 : c.bg,
              borderWidth: 1,
              borderColor: on ? c.primary : c.line,
            })}
          >
            <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: on ? c.primary : c.surface2, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: on ? c.onPrimary : c.muted, fontWeight: '800', fontSize: 12 }}>{i + 1}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontWeight: on ? '800' : '600', fontSize: 14 }} numberOfLines={1}>
                {p.name}
              </Text>
              {subs?.get(p.id) ? (
                <Text style={{ color: c.muted, fontSize: 11, fontWeight: '600' }} numberOfLines={1}>
                  {subs.get(p.id)}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function PickOne({
  title,
  players,
  name,
  onPick,
  askStrike,
  subs,
}: {
  title: string;
  players: PlayerId[];
  name: (p: PlayerId) => string;
  onPick: (p: PlayerId, onStrike: boolean) => Promise<void>;
  askStrike?: boolean;
  subs?: Map<PlayerId, string>;
}) {
  const c = useColors();
  const [onStrike, setOnStrike] = useState(true);
  return (
    <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, padding: space(5), gap: space(4) }}>
      <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{title}</Text>
      {askStrike ? (
        <Choice
          value={onStrike ? 1 : 0}
          onChange={(v) => setOnStrike(v === 1)}
          options={[
            { value: 1, label: 'On strike' },
            { value: 0, label: 'Non-striker' },
          ]}
        />
      ) : null}
      <PlayerGrid players={players.map((id) => ({ id, name: name(id) }))} subs={subs} onPick={(id) => void onPick(id, onStrike)} />
    </View>
  );
}

/** One question at a time: striker, then the other batter, then the opening bowler. */
function PickOpeners({ state, onDone }: { state: MatchState; onDone: (e: MatchEvent) => Promise<void> }) {
  const c = useColors();
  const inn = state.current;
  const batting = state.setup.teams[inn.batting].players;
  const bowling = state.setup.teams[inn.batting === 0 ? 1 : 0].players;
  const [striker, setStriker] = useState('');
  const [nonStriker, setNonStriker] = useState('');
  const [bowler, setBowler] = useState('');
  const step = !striker ? 0 : !nonStriker ? 1 : !bowler ? 2 : 3;
  const nameOf = (id: string) => [...batting, ...bowling].find((p) => p.id === id)?.name ?? '';
  const questions = ['Who is on strike?', 'Who is the other batter?', 'Who bowls the first over?'];

  const picked = (label: string, id: string, clear: () => void) =>
    id ? (
      <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${label} ${nameOf(id)}`} onPress={clear} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: c.primarySoft }}>
        <Text style={{ color: c.muted, fontSize: 12 }}>{label}</Text>
        <Text style={{ color: c.primary, fontWeight: '700', fontSize: 13 }}>{nameOf(id)}</Text>
        <Ionicons name="close" size={14} color={c.primary} />
      </Pressable>
    ) : null;

  return (
    <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, padding: space(5), gap: space(4) }}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= step ? c.primary : c.line }} />
        ))}
      </View>
      <Text style={{ color: c.muted, fontWeight: '600', fontSize: 13 }}>{state.innings.length === 2 ? 'Second innings' : 'Start of match'}</Text>
      {step < 3 ? (
        <>
          {striker || nonStriker ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {picked('Strike', striker, () => {
                setStriker('');
                setNonStriker('');
              })}
              {picked('Non-striker', nonStriker, () => setNonStriker(''))}
            </View>
          ) : null}
          <View style={{ gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{questions[step]}</Text>
            <Text style={{ color: c.muted, fontSize: 13 }}>{step < 2 ? `${state.setup.teams[inn.batting].name} batting` : `${state.setup.teams[inn.batting === 0 ? 1 : 0].name} bowling`}</Text>
          </View>
          {step === 0 ? <PlayerGrid players={batting} onPick={setStriker} /> : null}
          {step === 1 ? <PlayerGrid players={batting} onPick={setNonStriker} exclude={[striker]} /> : null}
          {step === 2 ? <PlayerGrid players={bowling} onPick={setBowler} /> : null}
        </>
      ) : (
        <>
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>Ready to start</Text>
          <View style={{ borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, overflow: 'hidden' }}>
            {(
              [
                ['On strike', striker, 'baseball', () => { setStriker(''); setNonStriker(''); }],
                ['Non-striker', nonStriker, 'person', () => setNonStriker('')],
                ['Bowler', bowler, 'ellipse', () => setBowler('')],
              ] as const
            ).map(([role, id, icon, change], k) => (
              <View key={role} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: space(4), paddingVertical: 12, borderTopWidth: k ? 1 : 0, borderTopColor: c.line }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: k < 2 ? c.primarySoft : c.surface2 }}>
                  <Ionicons name={icon} size={16} color={k < 2 ? c.primary : c.text} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.muted, fontSize: 12 }}>{role}</Text>
                  <Text style={{ fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
                    {nameOf(id)}
                  </Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={`Change ${role}`} onPress={change} hitSlop={8}>
                  <Text style={{ color: c.primary, fontWeight: '700' }}>Change</Text>
                </Pressable>
              </View>
            ))}
          </View>
          <Button title="Start the first ball" onPress={() => onDone({ type: 'openers', striker, nonStriker, bowler })} />
        </>
      )}
    </View>
  );
}

