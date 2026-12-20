import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, useWindowDimensions, View } from 'react-native';
import { graphicSlotsFor } from '@/camera/graphicSlots';
import { ReplayBallPicker } from '@/camera/ReplayBallPicker';
import { oversText } from '@/engine/replay';
import { feedQualityLabel, TWO_CAMERAS_SHORT, type CameraAngle } from '@/live/cameraAngles';
import { loadBroadcastAds, setGraphicSoundsOn, useBroadcastAds } from '@/store/broadcastAds';
import { stateOf, type StoredMatch } from '@/store/matches';
import { Toggle } from '@/ui/SettingsKit';
import { Text, TextInput } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';
import type { CameraAdCatalog, CameraControl } from './protocol';

/**
 * The broadcast panel a scorer (this phone, or a joined phone) works while a match is
 * live: grouped like the camera screen — a status header, then Broadcast / Graphics /
 * Stream settings / Sponsor Ads / Cameras sections of tidy rows, never a pile
 * of pills. Presentation only: every control sends exactly what it sent before.
 */

function Section({ title, children }: { title: string; children: ReactNode; first?: boolean }) {
  return (
    <View style={{ backgroundColor: '#FFFFFF', borderRadius: 20, padding: space(4), gap: 10, shadowColor: '#0A1F44', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 }}>
      <Text style={{ fontWeight: '800', fontSize: 12, letterSpacing: 1.4, color: '#8A94A6' }}>{title.toUpperCase()}</Text>
      {children}
    </View>
  );
}

/** One tidy list row: icon, label, optional line under it, and a right-hand state/action. */
function ListRow({ icon, label, sub, right, onPress, active }: {
  icon?: keyof typeof Ionicons.glyphMap;
  label: string;
  sub?: string;
  right?: ReactNode;
  onPress?: () => void;
  /** The on-air / selected look: pale red wash, red label. */
  active?: boolean;
}) {
  const c = useColors();
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.md, backgroundColor: active ? '#0A1F44' : c.surface2, borderWidth: active ? 2 : 0, borderColor: '#D10F25' }}>
      {icon ? <Ionicons name={icon} size={18} color={active ? '#FFFFFF' : c.muted} /> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: active ? '#FFFFFF' : c.text, fontWeight: '700', fontSize: 13 }}>{label}</Text>
        {sub ? <Text style={{ color: active ? '#B9C6DC' : c.muted, fontSize: 11, marginTop: 1 }}>{sub}</Text> : null}
      </View>
      {right}
    </View>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}>
      {body}
    </Pressable>
  ) : body;
}

function OnAirChip() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#D10F25', borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' }} />
    </View>
  );
}

/** The picked option in a radio-style list (sponsor logo), where "on air" would be the wrong word. */
function SelectedChip() {
  const c = useColors();
  return (
    <View style={{ backgroundColor: c.text, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 }}>
      <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 10, letterSpacing: 0.6 }}>SELECTED</Text>
    </View>
  );
}


/**
 * Two-column graphic/ad tile exactly like the Design 1 render (FAISAL,
 * 2026-12-12): white tile, bold navy name top-left (wraps, never truncates),
 * red "Show" top-right; active = navy fill + red border + red dot (no
 * ON AIR / live text — FAISAL removed that wording).
 */
export function GraphicTile({ label, active, onPress, onLongPress, dense, disabled }: { dense?: boolean; icon?: keyof typeof Ionicons.glyphMap; label: string; active: boolean; onPress: () => void; onLongPress?: () => void; disabled?: boolean }) {
  // Quick Graphics chip exactly like FAISAL's design image: light chip,
  // centred bold navy name, no "Show" text. Active = navy chip, white name,
  // red border + dot (no ON AIR wording — FAISAL removed that).
  //
  // Sized BY CONSTRUCTION so no label can spill out (FAISAL's screenshot,
  // 2026-12-14: "Partnership" overflowed its chip, "Scorecard" touched the
  // edges). The old 4-across chip was ~66dp wide on a 360dp phone while
  // "Partnership" in Poppins ExtraBold at 13px measures 80dp — a single
  // word cannot wrap, so it burst out. Now 3 across on phones (chip ~91dp
  // at 360dp, ~100dp at 390dp) with 12px text ("Partnership" = 74dp),
  // leaving clear air on both sides even with the active border; 4 across
  // only on wide screens where there is room. Every chip is the same
  // height, two-line names ("Batter form", "Non-striker") sit centred like
  // the one-line ones, and the active dot floats in the corner so turning
  // a graphic on never shifts the grid.
  const { width } = useWindowDimensions();
  const wide = width >= 560;
  const short = label
    .replace('Batter on strike', 'Batter')
    .replace('Batter form — last 5 innings', 'Batter form')
    .replace('Batsman profile — non-striker', 'Non-striker')
    .replace('Bowling figures', 'Bowling')
    .replace('Batting scorecard', 'Scorecard')
    .replace('Last innings scorecard', 'Scorecard')
    .replace('Target and rate needed', 'Target & rate')
    .replace('Player of the match', 'Player of match')
    // A sponsor ad can carry any name: give a very long single word soft
    // break points so it wraps inside its chip instead of bursting out.
    .replace(/\S{13,}/g, (word) => word.replace(/(.{9})(?=.)/g, '$1\u200b'));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: wide ? '21%' : '29%',
        maxWidth: wide ? '23.5%' : '32%',
        // Fixed height, not minHeight: a two-line label growing its tile
        // stretched the whole row and pushed every row below it down.
        height: dense ? 42 : 56,
        paddingHorizontal: dense ? 2 : 5,
        paddingVertical: dense ? 3 : 8,
        borderRadius: 14,
        backgroundColor: active && !disabled ? '#0A1F44' : '#EEF1F6',
        borderWidth: 2,
        borderColor: active && !disabled ? '#D10F25' : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        // A graphic that cannot show right now keeps its slot, dimmed
        // (FAISAL, 2026-12-18: buttons must never move) — it never
        // vanishes and lets the rest jump into its place.
        opacity: disabled ? 0.38 : pressed ? 0.75 : 1,
      })}
    >
      <Text
        style={{ color: active && !disabled ? '#FFFFFF' : '#0A1F44', fontWeight: '800', fontSize: dense ? 11.5 : 12, lineHeight: 15, textAlign: 'center' }}
        maxFontSizeMultiplier={1}
      >
        {short}
      </Text>
      {active && !disabled ? <View style={{ position: 'absolute', top: 6, right: 6, width: 7, height: 7, borderRadius: 4, backgroundColor: '#D10F25' }} /> : null}
    </Pressable>
  );
}

export function BroadcastControls({ match: m, catalog, send, refreshCatalog, connected, status, cameras, angle, feed, feedFps, feedKbps, onAngle, sections }: {
  match: StoredMatch | null;
  catalog?: CameraAdCatalog | null;
  /**
   * Send a control; resolves with a problem to show the scorer, or null when it
   * was accepted/relayed. A plain void return (the owner's own panel, which has
   * no ack channel) counts as sent.
   */
  send: (control: CameraControl) => Promise<string | null> | string | null | void;
  refreshCatalog?: () => Promise<CameraAdCatalog | null>;
  connected?: boolean;
  status?: string | null;
  /** The camera phones the owner has heard from (Camera 1 / Camera 2). */
  cameras?: { id: string; role: 'main' | 'second' }[];
  /** Which angle is live on the stream. */
  angle?: CameraAngle;
  /** How the second camera's link is doing (main camera's report). */
  feed?: 'connected' | 'connecting' | 'lost' | 'off';
  /** Measured second-feed frames/s and kilobits/s (main camera's report). */
  feedFps?: number;
  feedKbps?: number;
  /** Switch the live angle (scorer / owner tap). */
  onAngle?: (angle: CameraAngle) => void;
  /** Design 1 (FAISAL 2026-12-12): no tabs — Graphics/Ads/Settings as
   * stacked sections below the scoring pad, reached by scrolling. */
  sections?: boolean;
}) {
  const c = useColors();
  void sections; // Design 1 always: stacked sections, never tabs (FAISAL 2026-12-12).
  const [graphic, setGraphic] = useState<string | null>(null);
  // A long-press shows the graphic for 10 seconds (the camera sheet's
  // rule, issue 22): the camera hides it itself, so this panel's
  // optimistic active look must expire with it or the next tap sends
  // "hide" for a graphic that is already gone.
  const graphicTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (graphicTimer.current) clearTimeout(graphicTimer.current); }, []);
  const pickGraphic = (id: string, seconds?: number) => {
    if (graphicTimer.current) clearTimeout(graphicTimer.current);
    graphicTimer.current = null;
    const next = !seconds && graphic === id ? null : id;
    setGraphic(next);
    dispatch(
      seconds ? { graphic: next, graphicSeconds: 10 } : { graphic: next },
      () => setGraphic(graphic),
      // Start the panel's expiry only once the order was accepted: a
      // refused timed show reverts to the previous graphic, and a timer
      // started anyway would clear that graphic's look 10 s later while
      // the camera still shows it.
      () => {
        if (!seconds || !next) return;
        graphicTimer.current = setTimeout(() => {
          graphicTimer.current = null;
          setGraphic((g) => (g === next ? null : g));
        }, 10_000);
      },
    );
  };
  const [bugId, setBugId] = useState<string | null>(null);
  // Optimistic ad pick: catalog.active only updates when the camera phone
  // reports back (up to 15 s), so without this the row never looked ON AIR
  // and a second tap toggled the ad straight back off.
  const [adPick, setAdPick] = useState<string | null | undefined>(undefined);
  // 44C: the optimistic pick overrode the catalog FOREVER. Once the
  // camera reported the pick (or later turned the ad off / another
  // scorer changed it), catalog.active moved but this panel still
  // showed the old pick active — the tap meant to turn it back on
  // sent "off". The catalog is the truth when its value changes,
  // like the switches below; between changes the optimistic pick
  // still covers the report lag.
  const catalogActiveRef = useRef(catalog?.active);
  useEffect(() => {
    if (catalog?.active !== catalogActiveRef.current) {
      catalogActiveRef.current = catalog?.active;
      setAdPick(undefined);
    }
  }, [catalog?.active]);
  const [bugCorner, setBugCorner] = useState<'tl' | 'tr'>('tr');
  const [breakSlate, setBreakSlate] = useState(false);
  // The end-of-over graphic's auto-show switch (the camera phone's persisted
  // setting is the truth; this row is this phone's last ask, like breakSlate).
  const [overGraphic, setOverGraphic] = useState(true);
  // Break highlights (item 33): while the slate is up, the break cycles into
  // the finished innings' highlights reel. Default off, like the setting.
  const [breakHl, setBreakHl] = useState(false);
  // Tournament scores in the ticker (item 51). Default off, like the setting.
  const [tickerScoresOn, setTickerScoresOn] = useState(false);
  const [tickerOn, setTickerOn] = useState(false);
  const ads = useBroadcastAds();
  const [tickerDraft, setTickerDraft] = useState<string | null>(null);
  const [tickerPosition, setTickerPosition] = useState<'top' | 'bottom' | null>(null);
  const tickerText = tickerDraft ?? ads.tickerText;
  const tickerPos = tickerPosition ?? ads.tickerPos;
  const [loadingAds, setLoadingAds] = useState(false);
  // One tab at a time (FAISAL 2026-12-12): the old single long list meant
  // scrolling past every graphic to reach ads/settings. Each tab now
  // fits about one sheet screen, clean, with little or no scroll.
  // Keyed by control, like dispatchSeq: starting (or failing) a graphic/ad
  // order used to clear a replay refusal the scorer had not read yet, and
  // its failure wiped the "Replay bhej diya" confirmation.
  const [error, setError] = useState<{ text: string; key: string } | null>(null);
  // The ads-catalog refresh has its OWN error slot: it used to share the
  // dispatch error, so its 15 s success tick wiped a replay refusal the
  // scorer had not read yet (and its failure overwrote one).
  const [catalogError, setCatalogError] = useState<string | null>(null);
  // "Replay bhej diya" — a replay tap otherwise changed nothing on this
  // screen, so scorers tapped again (queueing a second replay) or assumed
  // it had failed. Clears itself; an error replaces it.
  // Keyed by tap: re-tapping Replay set the same string, so the clear timer
  // never restarted and the fresh confirmation vanished almost at once.
  const [replayNote, setReplayNote] = useState<{ text: string; at: number } | null>(null);
  useEffect(() => {
    if (!replayNote) return;
    const t = setTimeout(() => setReplayNote(null), 4000);
    return () => clearTimeout(t);
  }, [replayNote]);
  // Duplicate-tap guard: a fast double tap on Replay/Hide sent two orders
  // (the replay queued twice / hide-then-show races). One order per tile
  // per 1.5 s AND until its ack settles: a remote ack retries for seconds
  // (lost-ack re-sends), and a tap inside that window sent a second order
  // that queued a second replay behind the first. The confirmation note
  // already on screen is the feedback.
  const [ballPickerOpen, setBallPickerOpen] = useState(false);
  const lastReplayTap = useRef(0);
  const lastHideTap = useRef(0);
  const replayInFlight = useRef(0);
  const hideInFlight = useRef(0);
  // Only the newest order for a control may set the note/error or revert
  // its optimistic look: a slow ack for an earlier tap landing after a
  // newer one used to overwrite the newer confirmation, raise an error
  // for an order already superseded, or revert a graphic/ad/slate pick
  // the scorer had already replaced. Replay show/hide share one key.
  const dispatchSeq = useRef(new Map<string, number>());
  // Send with honest feedback: the optimistic ON AIR look is only kept when
  // the control was accepted. A refusal (camera closed, no Pro, ad gone…)
  // reverts the row and shows why at the top, instead of leaving the scorer
  // looking at ON AIR for a graphic that never showed.
  // Mount absorb (36C): these controls mount under the "Also score" /
  // match-card double tap, whose second tap showed a graphic / queued
  // a replay. Orders in the first 400 ms revert their optimistic row
  // and free their in-flight guard instead of sending.
  const mountedAt = useRef(Number.POSITIVE_INFINITY); // until the mount stamp below (37C: 0 read as long ago)
  useEffect(() => { mountedAt.current = Date.now(); }, []);
  // 41C: tile-set shift absorb, the candidate-grid lesson (37C-40C) on
  // this surface: the graphic tiles derive from match state (striker
  // out removes Batter/Form/Profile, over end removes Bowler, result
  // replaces the set), the ad tiles/rows from the camera catalog, and
  // the header error/note lines push everything down — each shift
  // moved Replay/Break slate/ad rows under a tap aimed at the old
  // spot with only the mount stamp guarding. The layout inputs stamp
  // the same 400 ms absorb dispatch already honours.
  const shiftedAt = useRef(0);
  const absorbed = () => Date.now() - Math.max(mountedAt.current, shiftedAt.current) < 400;
  const dispatch = (control: CameraControl, revert?: () => void, onSent?: () => void, onSettled?: () => void) => {
    if (absorbed()) {
      revert?.();
      onSettled?.();
      return;
    }
    const key = control.replayAt != null || control.replayStopAt != null ? 'replay' : (Object.keys(control)[0] ?? '');
    // Only a retry of the SAME control clears its refusal.
    setError((prev) => (prev?.key === key ? null : prev));
    const seq = (dispatchSeq.current.get(key) ?? 0) + 1;
    dispatchSeq.current.set(key, seq);
    const stale = () => seq !== dispatchSeq.current.get(key);
    const fail = (problem: string) => {
      // Settled either way: the in-flight duplicate guard frees even
      // when this order was superseded (its token check spares the new).
      onSettled?.();
      if (stale()) return;
      setError({ text: problem, key });
      if (key === 'replay') setReplayNote(null);
      revert?.();
    };
    const sent = () => {
      onSettled?.();
      if (!stale()) onSent?.();
    };
    try {
      const result = send(control);
      if (result && typeof (result as Promise<string | null>).then === 'function') {
        void (result as Promise<string | null>)
          .then((problem) => {
            if (problem) fail(problem);
            else sent();
          })
          .catch(() => fail('Camera phone ko control nahi gaya. Dobara tap karen.'));
      } else if (typeof result === 'string' && result) {
        fail(result);
      } else {
        sent();
      }
    } catch {
      fail('Camera phone ko control nahi gaya. Dobara tap karen.');
    }
  };
  // Issue 34: Replay (last ball) and Replay ball (chosen older ball)
  // share one send path and one duplicate guard.
  const sendReplay = (replayBall?: number) => {
    // Tap handler, not render: the nonce is the tap's own time.
    // eslint-disable-next-line react-hooks/purity
    const now = Date.now();
    if (replayInFlight.current || now - lastReplayTap.current < 1500) return;
    hideInFlight.current = 0;
    lastHideTap.current = 0;
    lastReplayTap.current = now;
    replayInFlight.current = now;
    dispatch({ replayAt: now, ...(replayBall != null ? { replayBall } : {}) },
      () => { if (lastReplayTap.current === now) lastReplayTap.current = 0; },
      () => setReplayNote({ text: 'Replay camera ko bhej diya ✓', at: now }),
      () => { if (replayInFlight.current === now) replayInFlight.current = 0; },
    );
  };
  const state = m ? stateOf(m) : null;
  // Fixed slots (FAISAL, 2026-12-18): the same buttons in the same
  // places after every ball, wicket and over — a graphic that cannot
  // show right now stays dimmed in its slot instead of vanishing and
  // letting Break/Replay jump up into its place. No match loaded yet
  // still renders the full grid (all dimmed) so nothing shifts when
  // the score arrives.
  // Points table availability is the camera phone's truth (its catalog
  // report); an older camera does not report it, so fall back to this
  // match's tournament link — the table graphic itself is old enough
  // that such a camera can still show it.
  const tableAvailable = catalog?.pointsTable ?? !!m?.tournament;
  const remoteGraphics = state
    ? graphicSlotsFor(state, { tableAvailable })
    : graphicSlotsFor({ current: { order: [], striker: null, nonStriker: null, bowler: null }, innings: [{}], setup: {}, result: null, target: null } as never, { tableAvailable }).map((g) => ({ ...g, available: false }));
  // 42C: 41C's key missed the header connection line (status text
  // wrapping to two lines pushes every tile down), ad names (a rename
  // wraps its tile/row), and the camera-feed state (its quality/lost
  // line appears under the camera rows, shifting rows below).
  const layoutKey = `${remoteGraphics.map((g) => `${g.slot}${g.available ? '' : '!'}`).join(',')}|${(catalog?.ads ?? []).map((a) => `${a.id}:${a.kind}:${a.name}`).join(',')}|${(cameras ?? []).map((cam) => cam.role).join(',')}|${tickerOn ? 1 : 0}|${error?.text ?? ''}|${catalogError ?? ''}|${replayNote?.at ?? ''}|${status ?? (connected ? 'on' : 'off')}|${feed ?? ''}`;
  useEffect(() => { shiftedAt.current = Date.now(); }, [layoutKey]);

  useEffect(() => {
    void loadBroadcastAds();
  }, []);

  // The camera's reported switches are the truth for these rows: a panel
  // that opens after break highlights (or the slate / end-of-over /
  // ticker scores) was turned on used to show its own defaults, so the
  // first tap sent "on" again and it could never be turned off from a
  // fresh panel. Synced only when the catalog value itself changes, so
  // an optimistic tap is not reverted by the same stale catalog.
  const catalogSwitches = useRef<{ breakSlate?: boolean; endOfOver?: boolean; breakHighlights?: boolean; tickerScores?: boolean }>({});
  useEffect(() => {
    const prev = catalogSwitches.current;
    if (catalog?.breakSlate !== undefined && catalog.breakSlate !== prev.breakSlate) setBreakSlate(catalog.breakSlate);
    if (catalog?.endOfOver !== undefined && catalog.endOfOver !== prev.endOfOver) setOverGraphic(catalog.endOfOver);
    if (catalog?.breakHighlights !== undefined && catalog.breakHighlights !== prev.breakHighlights) setBreakHl(catalog.breakHighlights);
    if (catalog?.tickerScores !== undefined && catalog.tickerScores !== prev.tickerScores) setTickerScoresOn(catalog.tickerScores);
    catalogSwitches.current = {
      breakSlate: catalog?.breakSlate,
      endOfOver: catalog?.endOfOver,
      breakHighlights: catalog?.breakHighlights,
      tickerScores: catalog?.tickerScores,
    };
  }, [catalog?.breakSlate, catalog?.endOfOver, catalog?.breakHighlights, catalog?.tickerScores]);


  // One catalog refresh at a time, shared by the 15 s tick and the
  // manual Refresh tap: overlapping refreshes raced — the slower,
  // older answer overwrote the newer one's error state and cleared
  // the spinner mid-flight — and the manual tap had no unmount guard.
  const refreshingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const refreshAds = () => {
    if (!refreshCatalog || refreshingRef.current) return;
    refreshingRef.current = true;
    setLoadingAds(true);
    void refreshCatalog().then((result) => {
      if (!mountedRef.current) return;
      setCatalogError(result ? null : 'Camera se ads list nahi mili. Camera screen khuli aur online rakhein.');
    }).catch(() => {
      if (mountedRef.current) setCatalogError('Camera se ads list nahi mili. Camera screen khuli aur online rakhein.');
    }).finally(() => {
      refreshingRef.current = false;
      if (mountedRef.current) setLoadingAds(false);
    });
  };
  useEffect(() => {
    if (!refreshCatalog || !connected) return;
    refreshAds();
    const timer = setInterval(refreshAds, 15000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshAds reads the latest refreshCatalog through the closure each render; the interval is keyed on connected/catalog identity.
  }, [connected, refreshCatalog]);

  // Header facts: the score as it stands, whether the match is live, and how the
  // camera-phone link looks — the three things a scorer checks before touching a control.
  const inn = state?.current;
  const scoreLine = m && state && inn
    ? `${m.setup.teams[inn.batting].name} ${inn.runs}/${inn.wickets} (${oversText(inn.legalBalls, m.setup.rules.ballsPerOver)} ov)`
    : null;
  const liveState = state?.result ? 'Finished' : m?.startedAt ? 'LIVE' : 'Not started';
  const connectionLine = status ?? (connected ? 'Camera phone connected' : 'Camera phone se connect ho raha hai…');

  return (
  <View style={{ gap: space(3) }}>
    {/* Header: score + live state + camera-phone connection. */}
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontWeight: '800', fontSize: 15, color: c.text, flex: 1, minWidth: 0 }} numberOfLines={1}>
          {scoreLine ?? m?.setup.title ?? 'Broadcast controls'}
        </Text>
        {liveState === 'LIVE' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: c.dangerSoft, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.danger }} />
            <Text style={{ color: c.danger, fontWeight: '800', fontSize: 10, letterSpacing: 0.6 }}>LIVE</Text>
          </View>
        ) : (
          <Text style={{ color: c.muted, fontWeight: '700', fontSize: 11 }}>{liveState}</Text>
        )}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: connected ? c.good : c.danger }} />
        <Text style={{ color: c.muted, fontSize: 12, flex: 1, minHeight: 30 }}>{connectionLine}</Text>
      </View>
    </View>

    {true ? (
    <Section title="Quick Graphics" first={false}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {remoteGraphics.map(({ slot, id, label, icon, available }) => {
        const on = graphic === id;
        return (
          <GraphicTile
            key={slot}
            icon={icon}
            label={id === 'card' ? 'Scorecard' : label}
            active={on}
            disabled={!available}
            onPress={() => pickGraphic(id)}
            onLongPress={() => pickGraphic(id, 10)}
          />
        );
      })}
      <GraphicTile
        icon="pause-circle-outline"
        label="Break slate"
        active={breakSlate}
        onPress={() => {
          const next = !breakSlate;
          setBreakSlate(next);
          // The slate takes the frame from any sponsor ad for good
          // (issue 23): clear the optimistic ad pick with it, or this
          // panel keeps showing the ad active behind the break and the
          // tap after the break sends the wrong order. A refused slate
          // restores both rows.
          const prevAdPick = adPick;
          if (next) setAdPick(null);
          dispatch({ breakSlate: next }, () => { setBreakSlate(breakSlate); setAdPick(prevAdPick); });
        }}
      />
      <GraphicTile label="Replay" active={false} onPress={() => sendReplay()} />
      <GraphicTile label="Hide replay" active={false} onPress={() => {
        const now = Date.now();
        if (hideInFlight.current || now - lastHideTap.current < 1500) return;
        // Likewise, Hide supersedes a Replay still awaiting its ack, so a
        // following Replay tap is not silently swallowed (see above).
        replayInFlight.current = 0;
        lastReplayTap.current = 0;
        lastHideTap.current = now;
        hideInFlight.current = now;
        dispatch({ replayStopAt: now },
          () => { if (lastHideTap.current === now) lastHideTap.current = 0; },
          () => setReplayNote({ text: 'Replay band karne ko bhej diya ✓', at: now }),
          () => { if (hideInFlight.current === now) hideInFlight.current = 0; },
        );
      }} />
      <GraphicTile label="Replay ball" active={ballPickerOpen} onPress={() => setBallPickerOpen((v) => !v)} />
    </View>
    <Text style={{ color: c.muted, fontSize: 11 }}>Tap to show, tap again to hide. Hold a graphic to show it for 10 seconds. Replay ball se purani ball ka replay chunen.</Text>
    {ballPickerOpen && m && state ? (
      <ReplayBallPicker
        match={m}
        state={state}
        times={m.times}
        pieces={m.recordings}
        onPick={(eventIndex) => { setBallPickerOpen(false); sendReplay(eventIndex); }}
        onClose={() => setBallPickerOpen(false)}
      />
    ) : null}
    </Section>
    ) : null}

    {/* Refusals/confirmations sit BELOW the graphic buttons: above
        them, a message appearing pushed every button down and its
        clearing let them jump back up (FAISAL, 2026-12-18). The
        confirmation still shows beside an ads-catalog (or other
        control's) error; a replay refusal clears the note itself. */}
    {error?.text ?? catalogError ? <Text style={{ color: /^Instant replay off/i.test(error?.text ?? '') ? c.primary : c.danger, fontSize: 12, fontWeight: '700' }}>{error?.text ?? catalogError}</Text> : null}
    {replayNote ? <Text style={{ color: c.primary, fontSize: 12, fontWeight: '700' }}>{replayNote.text} · Check camera status</Text> : null}

    {true ? (
    <Section title="Stream settings" first={false}>
      <ListRow
        icon="text-outline"
        label="Ticker"
        right={<Toggle value={tickerOn} onChange={(next) => {
          setTickerOn(next);
          dispatch({ ticker: { on: next, text: tickerText, pos: tickerPos } }, () => setTickerOn(tickerOn));
        }} />}
      />
      {tickerOn ? (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <TextInput
            value={tickerText}
            onChangeText={setTickerDraft}
            placeholder="Ticker text..."
            placeholderTextColor={c.muted}
            style={{ flex: 1, borderWidth: 1, borderColor: c.line, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 7, fontSize: 12, color: c.text, backgroundColor: c.surface2 }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Update ticker"
            onPress={() => dispatch({ ticker: { on: true, text: tickerText, pos: tickerPos } })}
            style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: c.primary }}
          >
            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Update</Text>
          </Pressable>
        </View>
      ) : null}
      {tickerOn ? (
        <ListRow
          icon="swap-vertical-outline"
          label="Ticker position"
          right={<Text style={{ color: c.primary, fontWeight: '700', fontSize: 12 }}>{tickerPos === 'top' ? 'Top' : 'Bottom'}</Text>}
          onPress={() => {
            const pos = tickerPos === 'top' ? 'bottom' : 'top';
            setTickerPosition(pos);
            dispatch({ ticker: { on: true, text: tickerText, pos } }, () => setTickerPosition(tickerPosition));
          }}
        />
      ) : null}
      {/* Graphic whooshes are a setting of this phone's broadcast store: the
          camera phone reads it and its native side plays (or skips) the sounds
          in the stream. The phone's own speaker never makes them. */}
      <ListRow
        icon="volume-high-outline"
        label="Broadcast sounds"
        right={<Toggle value={ads.graphicSoundsOn} onChange={(next) => {
          // Mount absorb (37C): the one control here that bypasses
          // dispatch — a mounting double tap flipped this persisted
          // setting with nothing sent and nothing reverted.
          if (absorbed()) return;
          setGraphicSoundsOn(next);
        }} />}
      />
      <ListRow
        icon="flag-outline"
        label="End-of-over graphic"
        right={<Toggle value={overGraphic} onChange={(next) => {
          setOverGraphic(next);
          dispatch({ endOfOver: next }, () => setOverGraphic(overGraphic));
        }} />}
      />
      <ListRow
        icon="sparkles-outline"
        label="Break highlights"
        sub="Plays on the break slate"
        right={<Toggle value={breakHl} onChange={(next) => {
          setBreakHl(next);
          dispatch({ breakHighlights: next }, () => setBreakHl(breakHl));
        }} />}
      />
      <ListRow
        icon="trophy-outline"
        label="Tournament scores in ticker"
        right={<Toggle value={tickerScoresOn} onChange={(next) => {
          setTickerScoresOn(next);
          dispatch({ tickerScores: next }, () => setTickerScoresOn(tickerScoresOn));
        }} />}
      />
    </Section>
    ) : null}

    {true ? (
    <Section title="Sponsor Ads" first={false}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ color: c.muted, fontSize: 12, flex: 1 }}>Ads from the camera phone, shown on the stream from here.</Text>
        {loadingAds ? <ActivityIndicator size="small" color={c.primary} /> : null}
        {refreshCatalog ? <Pressable accessibilityRole="button" accessibilityLabel="Refresh ads" onPress={refreshAds}><Text style={{ color: c.primary, fontWeight: '700', fontSize: 12 }}>Refresh</Text></Pressable> : null}
      </View>
      {catalog?.ads.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {catalog.ads.map((ad) => {
            const active = (adPick !== undefined ? adPick : catalog?.active) === ad.id;
            return (
              <GraphicTile
                key={ad.id}
                label={ad.name}
                active={active}
                onPress={() => {
                  const prevSlate = breakSlate;
                  // Only restore the slate row if the scorer has not
                  // touched it since this pick: a slate toggle sent
                  // while the ad ack was pending is a newer order, and
                  // the refusal revert used to clobber its row back.
                  const slateSeq = dispatchSeq.current.get('breakSlate') ?? 0;
                  if (!active) setBreakSlate(false);
                  setAdPick(active ? null : ad.id);
                  // A refused ad pick restores the slate row too: leaving it
                  // showing OFF while the camera slate stayed up meant the
                  // next slate tap sent "on" again instead of turning it off.
                  dispatch({ adPick: { id: active ? null : ad.id, at: Date.now() } }, () => {
                    setAdPick(adPick);
                    if (!active && (dispatchSeq.current.get('breakSlate') ?? 0) === slateSeq) setBreakSlate(prevSlate);
                  });
                }}
              />
            );
          })}
        </View>
      ) : (
        <Text style={{ color: c.muted, fontSize: 12 }}>Add an image or video under Graphics on the camera phone. It will appear here.</Text>
      )}
      {catalog?.ads.some((ad) => ad.kind === 'image') ? (
        <>
          <Text style={{ fontWeight: '800', fontSize: 13, color: c.text, marginTop: 4 }}>Sponsor logo (corner)</Text>
          <ListRow
            icon="eye-off-outline"
            label="Off"
            active={bugId === null}
            onPress={() => {
              setBugId(null);
              dispatch({ sponsorBug: { id: null, corner: bugCorner } }, () => setBugId(bugId));
            }}
            right={bugId === null ? <SelectedChip /> : undefined}
          />
          {catalog.ads
            .filter((ad) => ad.kind === 'image')
            .map((ad) => {
              const on = bugId === ad.id;
              return (
                <ListRow
                  key={ad.id}
                  icon="image-outline"
                  label={ad.name}
                  active={on}
                  onPress={() => {
                    setBugId(ad.id);
                    dispatch({ sponsorBug: { id: ad.id, corner: bugCorner } }, () => setBugId(bugId));
                  }}
                  right={on ? <SelectedChip /> : undefined}
                />
              );
            })}
          <ListRow
            icon="locate-outline"
            label="Logo corner"
            right={<Text style={{ color: c.primary, fontWeight: '700', fontSize: 12 }}>{bugCorner === 'tl' ? 'Top left' : 'Top right'}</Text>}
            onPress={() => {
              const corner = bugCorner === 'tl' ? 'tr' : 'tl';
              setBugCorner(corner);
              dispatch({ sponsorBug: { id: bugId, corner } }, () => setBugCorner(bugCorner));
            }}
          />
        </>
      ) : null}
    </Section>
    ) : null}

    {cameras?.length ? (
      <Section title="Cameras">
        {([1, 2] as const).map((n) => {
          const cam = cameras.find((p) => p.role === (n === 1 ? 'main' : 'second'));
          if (!cam) return null;
          const live = angle === n;
          return (
            <ListRow
              key={n}
              icon="videocam-outline"
              label={`Camera ${n}`}
              sub={n === 2 ? (feed === 'connected' ? 'Second angle — linked' : feed === 'lost' ? 'Second angle — link lost, pehle connect karen' : 'Second angle — pehle connect karen') : 'Main camera'}
              active={live}
              // Use camera 2 with no feed linked sent the angle order into
              // a camera that had no second picture: it claimed angle 2,
              // the native side held a pending switch, and the tap read
              // as a crash/hang on the camera phone (FAISAL, 2026-12-18).
              // RemoteDesk already refused this; this row now matches.
              onPress={() => { if (!absorbed() && (n === 1 || feed === 'connected')) onAngle?.(n); }}
              right={live ? <OnAirChip /> : <Text style={{ color: n === 2 && feed !== 'connected' ? c.muted : c.primary, fontWeight: '700', fontSize: 12 }}>{n === 2 && feed !== 'connected' ? 'Wait' : 'Use'}</Text>}
            />
          );
        })}
        {feed === 'connected' ? (
          <Text style={{ color: c.muted, fontSize: 12 }}>
            {`Camera 2 link: ${feedQualityLabel[(feedFps ?? 0) >= 20 ? 'good' : (feedFps ?? 0) >= 8 ? 'weak' : 'lost']}${feedFps ? ` · ${String(feedFps)} fps` : ''}${feedKbps ? ` · ${String(feedKbps)} kbps` : ''}`}
          </Text>
        ) : feed === 'lost' ? (
          <Text style={{ color: c.danger, fontSize: 12 }}>Camera 2 link lost — the stream is on Camera 1. Move Camera 2 closer, or keep it in sight of Camera 1.</Text>
        ) : null}
        <Text style={{ color: c.muted, fontSize: 12 }}>{TWO_CAMERAS_SHORT}</Text>
      </Section>
    ) : null}

  </View>
  );
}
