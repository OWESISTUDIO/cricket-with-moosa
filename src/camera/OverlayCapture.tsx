import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AppState, Image, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { graphicTheme } from './graphicTheme';
import { graphicFont } from './GradientSurface';
import { snapshot } from '@/ui/snapshot';
import { ScoreBar } from '@/design/ScoreBar';
import type { MatchState } from '@/engine/types';
import { Text } from '@/ui/Text';
import { GraphicView, type Graphic } from './Graphics';
import type { BatsmanProfile } from '@/engine/profile';
import { overlaySignature, sizeChanged } from './overlaySignature';
import { barGeometry, captureBarTransform, type BoardBox } from '@/design/scoreboardSize';
import { deliveries, scoreModel } from '@/design/scoreModel';
import { paginateTicker, tickerCapacity } from './tickerPages';

/** A TV graphic shown on the live video, only when the scorer chooses. */
export type { Graphic } from './Graphics';

/**
 * Draws the scoreboard exactly as the app shows it — in the match's own design and layout — into
 * a transparent frame the shape of the stream, off-screen, and hands back a PNG after every change.
 * The native stream lays that picture over the camera, so whatever design is chosen in the app is
 * what YouTube and Facebook see. If drawing fails, `onImage(null)` lets the native painter take over.
 * A chosen graphic (scorecard, summary, stats) is drawn instead of the bar, scaled to fit.
 */
export function OverlayCapture({
  state,
  designId,
  teamColours,
  upright,
  onImage,
  onBoardBox,
  quality = 1080,
  size = 'small',
  graphic: graphicProp = null,
  hideBar = false,
  badge,
  ticker: tickerProp,
  adImageUri: adImageUriProp,
  onAdImageError,
  breakSlate: breakSlateProp,
  sponsorBug: sponsorBugProp = null,
  replayPlaying = false,
  tournamentLogo = null,
  batterForm = null,
  pointsTable = null,
  profiles = null,
  barScale = 1,
}: {
  state: MatchState;
  designId: string;
  teamColours: [string, string];
  upright: boolean;
  onImage: (uri: string | null) => void;
  /** The measured board box in stream units (see ScoreBar's onBoardBox):
   * the lane over this picture rides it, every design. */
  onBoardBox?: (box: BoardBox) => void;
  /** Stream height: 1080 draws the picture three times the frame (1920 wide), 720 twice. */
  quality?: 720 | 1080;
  /** 'small' (default) keeps the bar slim on the video; 'medium' draws it larger. */
  size?: 'small' | 'medium';
  graphic?: Graphic | null;
  /** Nothing on the video (no bar), unless a graphic is shown. */
  hideBar?: boolean;
  /** A tag at the top corner, e.g. REPLAY while a replay plays. */
  badge?: string;
  /** Optional broadcast ticker patti: at the top or bottom edge, or parked where the
   * host dragged it (`spot`, fractions of the frame to its top-left corner). */
  ticker?: { text: string; pos: 'top' | 'bottom'; spot?: { x: number; y: number } | null } | null;
  /** Optional full-frame sponsor image ad URI. */
  adImageUri?: string | null;
  onAdImageError?: () => void;
  /** Optional "Match will be continued shortly" slate. */
  breakSlate?: { title: string; score: string } | null;
  /**
   * The persistent sponsor logo (a TV channel-style bug): an image shown at a
   * fixed, tasteful size in one top corner of the picture, over everything
   * except a full-frame sponsor ad or the break slate (which own the frame).
   */
  sponsorBug?: { uri: string; corner: 'tl' | 'tr' } | null;
  /**
   * The tournament's own logo, when this match belongs to a branded
   * tournament: drawn small in the corner of the scorecard and summary
   * graphics only, alongside the app's own branding on those panels.
   */
  tournamentLogo?: string | null;
  /** The striker's last-5-innings form (item 28), for the 'form' graphic; null when he has no history on this phone. */
  batterForm?: { name: string; innings: { runs: number; balls: number; out: boolean }[] } | null;
  /** The tournament points table (item 42), for the 'table' graphic; null when this match has no tournament. */
  pointsTable?: { name: string; rows: { name: string; played: number; won: number; lost: number; points: number; nrr: number }[] } | null;
  /** The pair's career lines (item 9), for the 'profile' (striker) and 'profileNS' (non-striker) graphics. */
  profiles?: { striker: BatsmanProfile | null; nonStriker: BatsmanProfile | null } | null;
  /**
   * The scoreboard size factor (item 85): 1 is Normal. The bar is laid out
   * narrower/wider by the inverse and scaled about its bottom edge, so
   * Chhota and Bara change the bar itself — never the frame, the ticker or
   * the graphics, which keep the capture's own geometry.
   */
  barScale?: number;
  /**
   * A replay is playing over the picture: the frame is the replay's alone (plus
   * its REPLAY badge). A graphic, poll, ticker, sponsor bug, sponsor image ad
   * or break slate left on air must not cover it (FAISAL, 2026-12-11:
   * scorecard over the replay; the break-highlights reel likewise played
   * under its own slate) — they are held back here, in the capture only, so
   * the scorer's on-air state is untouched and everything returns by itself
   * when the replay ends.
   */
  replayPlaying?: boolean;
}) {
  const graphic = replayPlaying ? null : graphicProp;
  const adImageUri = replayPlaying ? null : adImageUriProp;
  const breakSlate = replayPlaying ? null : breakSlateProp;
  // Item 6: ticker, badge, break slate and poll follow the selected
  // scorecard design's family, like the graphics themselves.
  const theme = graphicTheme(designId);
  const ticker = replayPlaying ? null : tickerProp;
  const sponsorBug = replayPlaying ? null : sponsorBugProp;
  const frame = useRef<ComponentRef<typeof View>>(null);
  const turn = useRef(0);
  // The bar is drawn in a frame the stream's shape and captured at the stream's size. A bigger
  // frame makes the bar a smaller share of the picture (and lets it use its slim one-row layout).
  const long = size === 'medium' ? 960 : 1280;
  const short = size === 'medium' ? 540 : 720;
  const w = upright ? short : long;
  const h = upright ? long : short;
  const scale = (quality === 1080 ? 1080 : 720) / short;

  // A graphic is laid out at its natural size, then scaled to fit the frame (and grown if small).
  const [measured, setMeasured] = useState<{ g: Graphic; w: number; h: number } | null>(null);
  const [loadedImage, setLoadedImage] = useState<string | null>(null);
  // A sponsor image that failed to load is skipped, never waited on: the overlay is
  // captured without it instead of stalling until an error callback clears the ad.
  const [failedAdImage, setFailedAdImage] = useState<string | null>(null);
  const adShown = adImageUri && adImageUri !== failedAdImage ? adImageUri : null;
  // The latest onImage, read through a ref so a new callback identity from the caller
  // does not retrigger a capture (the caller's API is unchanged). Synced in an effect:
  // assigning a ref during render is flagged by the compiler ("cannot access refs
  // during render"). The ref is only read inside the snapshot timer, long after the
  // effect has run, so it is always fresh when it is used.
  const onImageRef = useRef(onImage);
  useEffect(() => {
    onImageRef.current = onImage;
  });
  // Signature of the last frame actually handed to onImage. A capture is only scheduled
  // when this differs, so re-renders with nothing new to show cost no snapshot.
  const capturedRef = useRef<string | null>(null);
  // Last graphic size actually measured, so onLayout can tell a real size change
  // from the layout passes that fire with the same size.
  const measuredRef = useRef<{ g: Graphic; w: number; h: number } | null>(null);
  const natural = measured && measured.g === graphic ? measured : null;
  const fit = natural ? Math.min((w - 60) / natural.w, (h - 60) / natural.h, 2.2) : 1;
  // The resting bar adopts the flip (animation) bar's exact geometry —
  // span, height and bottom edge — at every size setting and in both
  // capture frames, so a FOUR/SIX/WICKET flip never changes the bar's
  // size by a pixel (FAISAL, 2026-12-11: "jitna animation ke waqt hota
  // hai, wohi kar do — zyada bada na kar do").
  const barT = captureBarTransform(w, h, barScale, upright);
  const bugShown = !breakSlate && !adShown ? sponsorBug : null;
  const bugSig = bugShown ? `${bugShown.uri}|${bugShown.corner}` : null;
  const tLogoShown = tournamentLogo && (graphic === 'card' || graphic === 'summary') ? tournamentLogo : null;
  const formSig = graphic === 'form' && batterForm ? JSON.stringify(batterForm) : null;
  const tableSig = graphic === 'table' && pointsTable ? JSON.stringify(pointsTable) : null;
  const profileSig = graphic === 'profile' || graphic === 'profileNS' ? JSON.stringify(profiles?.[graphic === 'profile' ? 'striker' : 'nonStriker'] ?? null) : null;

  // The ticker loop (FAISAL, 2026-12-07: the patti must move, not sit still): four
  // stills — slide in, hold, hold, slide out — a fresh capture each, so the stream
  // sees the strip glide in, rest, and glide away again every few seconds. The
  // captures ride the same signature gate as a score change; nothing is captured
  // while the ticker is off.
  // The FOUR/SIX/WICKET word rides INSIDE this captured picture, in the
  // score's own slot (ScoreBar stillFlip) — never measured onto the
  // picture afterwards by the native painter, which landed it below the
  // score (FAISAL, 2026-12-14: "jahan score dikhata ho wese hi ye
  // dikhao uski jagah per kuch der kelye phir score ajaynge"). A new
  // ball that makes an event holds the word still for the flip window;
  // then the score is re-captured and returns by itself.
  const ballCount = deliveries(state);
  const [flipBall, setFlipBall] = useState<number | null>(null);
  const seenBalls = useRef(ballCount);
  // A new ball is an external event; starting its flip window is the same
  // intentional sync ScoreBar's useBarEvents does.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (ballCount === seenBalls.current) return;
    const forward = ballCount > seenBalls.current;
    seenBalls.current = ballCount;
    if (!forward) {
      setFlipBall(null); // undo ends the moment at once
      return;
    }
    if (!scoreModel(state, designId, teamColours).event) {
      setFlipBall(null);
      return;
    }
    setFlipBall(ballCount);
    const t = setTimeout(() => setFlipBall((f) => (f === ballCount ? null : f)), 2300);
    return () => clearTimeout(t);
    // Only a new ball may start the window; state is read from that render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ballCount]);
  /* eslint-enable react-hooks/set-state-in-effect */
  const flipShown = flipBall === ballCount && flipBall !== null;
  const [tickerTick, setTickerTick] = useState({ text: '', tick: 0 });
  const tickerText = ticker?.text;
  // The ticker loop runs only while it is needed — a ticker is on air — and
  // only in the foreground. Backgrounded (the live keeps streaming behind
  // another app) the interval stops waking the JS thread every 1.2 s; the
  // strip freezes on a VISIBLE hold phase (below), never mid-slide at
  // opacity 0, so the stream keeps its ticker, still, until the app returns
  // and the loop resumes.
  const [foreground, setForeground] = useState(() => AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setForeground(s === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!tickerText || !foreground) return;
    const t = setInterval(
      () => setTickerTick((p) => ({ text: tickerText, tick: p.text === tickerText ? p.tick + 1 : 1 })),
      1200,
    );
    return () => clearInterval(t);
  }, [tickerText, foreground]);
  const tickerTickRaw = tickerTick.text === tickerText ? tickerTick.tick : 0;
  const tickerTickNow = foreground
    ? tickerTickRaw
    : tickerTickRaw % 4 === 0
      ? tickerTickRaw + 1
      : tickerTickRaw % 4 === 3
        ? tickerTickRaw - 1
        : tickerTickRaw;
  // Long text pages (issue 21): the old one-line patti ellipsised
  // everything past the frame — with tournament scores joined in, half
  // of them never showed. Pages are sized to the width actually
  // available (a parked spot leaves only what is right of it), each
  // page holds two ticks so it can be read, and the signature below
  // only changes when the visible page does, so paging costs no extra
  // captures. Short text is one page and keeps the slide loop exactly.
  // A spot parked at the frame's right edge would push the patti off
  // the picture and clip its text; clamp the anchor so a readable page
  // always fits on frame.
  const tickerSpotLeft = ticker?.spot ? Math.min(Math.max(0, ticker.spot.x * w), Math.max(0, w - 420)) : 0;
  const tickerSpot = ticker?.spot;
  // Paged once per text/width, not on every capture render (each ball, each
  // ticker tick): the pages only change when the text or the room does.
  const tickerPages = useMemo(
    () => (tickerText ? paginateTicker(tickerText, tickerCapacity(tickerSpot ? w - tickerSpotLeft : w)) : []),
    [tickerText, tickerSpot, w, tickerSpotLeft],
  );
  const tickerPaged = tickerPages.length > 1;
  const tickerPage = tickerPaged ? tickerPages[Math.floor(tickerTickNow / 2) % tickerPages.length] : ticker?.text;
  const tickerPhase = tickerTickNow % 4;

  useEffect(() => {
    if (graphic && !natural) return; // wait until the graphic has been measured
    if (adShown && loadedImage !== adShown) return;
    const signature = overlaySignature({
      state,
      designId,
      teamColours,
      w,
      h,
      scale,
      graphic,
      natural,
      hideBar,
      badge,
      tickerText: ticker?.text,
      tickerPos: ticker?.pos,
      tickerSpot: ticker?.spot ?? null,
      tickerPhase: ticker?.text ? (tickerPaged ? 100 + (Math.floor(tickerTickNow / 2) % tickerPages.length) : tickerPhase) : undefined,
      adImageUri: adShown,
      adLoaded: !adShown || loadedImage === adShown,
      breakTitle: breakSlate?.title,
      breakScore: breakSlate?.score,
      bugSig,
      tLogo: tLogoShown,
      formSig,
      tableSig,
      profileSig,
      barScale,
      flipShown,
    });
    // Nothing the frame shows actually changed: skip the snapshot. The signature is
    // only marked captured when a snapshot is delivered below, never when one is
    // scheduled — a cancelled timer must not swallow the update it stood for.
    if (signature === capturedRef.current) return;
    const mine = ++turn.current;
    const t = setTimeout(() => {
      snapshot(frame.current, { width: w, height: h }, scale)
        .then((uri) => {
          if (mine === turn.current) {
            capturedRef.current = signature;
            onImageRef.current(uri);
          }
        })
        .catch(() => {
          if (mine === turn.current) {
            capturedRef.current = signature;
            onImageRef.current(null);
          }
        });
    }, 100); // short settle only: the graphic and its whoosh land together, no 300 ms lag
    return () => {
      turn.current += 1;
      clearTimeout(t);
    };
  }, [state, designId, teamColours, upright, w, h, scale, graphic, natural, hideBar, badge, ticker?.text, ticker?.pos, ticker?.spot, tickerPhase, tickerPaged, tickerTickNow, tickerPages.length, adShown, loadedImage, breakSlate?.title, breakSlate?.score, bugSig, tLogoShown, formSig, tableSig, profileSig, barScale, flipShown]);

  // The loop's still for this phase: entering slides from the left and fades in,
  // leaving slides to the right and fades out; the two middle phases hold it still.
  // Paged text stays up and turns its pages; sliding out between pages
  // would hide half of every page's reading time.
  const tickerAnim = tickerPaged
    ? { opacity: 1, transform: [{ translateX: 0 }] }
    : tickerPhase === 0
      ? { opacity: 0, transform: [{ translateX: -26 }] }
      : tickerPhase === 3
        ? { opacity: 0, transform: [{ translateX: 26 }] }
        : { opacity: 1, transform: [{ translateX: 0 }] };
  const tickerNode = ticker?.text ? (
    <LinearGradient
      colors={theme.bodyGradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: Math.min(theme.radius, 14),
        borderLeftWidth: 5,
        borderLeftColor: theme.accent,
        paddingHorizontal: 14,
        paddingVertical: 7,
        gap: 10,
        marginVertical: 4,
        shadowColor: '#000',
        shadowOpacity: 0.25,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
        elevation: 4,
        ...tickerAnim,
      }}
    >
      <LinearGradient colors={theme.headerStops(theme.accent)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}>
        <Text style={{ color: theme.headerInk(theme.accent), fontWeight: '900', fontSize: 12, letterSpacing: 1 }}>LIVE</Text>
      </LinearGradient>
      <Text style={{ ...graphicFont(theme), color: theme.ink, fontWeight: '800', fontSize: 16, flex: ticker?.spot ? 0 : 1 }} numberOfLines={1}>
        {tickerPage}
      </Text>
    </LinearGradient>
  ) : null;

  // Stable identity (the ScoreBar is memoised on it): a fresh closure per
  // render would redraw the whole bar on every capture render, and a stale
  // one would report the board box in the old size/orientation's units.
  const reportBoardBox = useCallback(
    (box: { x: number; w: number; bodyH: number; totalH: number }) => {
      if (!onBoardBox) return;
      const g = barGeometry(barScale, upright);
      const streamW = upright ? 720 : 1280;
      const streamH = upright ? 1280 : 720;
      onBoardBox({
        x: streamW / 2 - g.span / 2 + box.x * g.rnScaleX,
        y: streamH - g.bottomMargin - box.totalH * g.rnScaleY,
        w: box.w * g.rnScaleX,
        h: box.bodyH * g.rnScaleY,
      });
    },
    [onBoardBox, barScale, upright],
  );

  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: -10000, top: 0, width: w, height: h }}>
      {/* The bar's bottom edge sits exactly where the flip bar's does
          (barT.bottomMargin — the animation geometry, FAISAL 2026-12-11);
          a graphic keeps the old deeper 30 lift, which kept its bottom
          fact chip inside the phone preview's centre-crop zone. */}
      <View ref={frame} collapsable={false} style={{ width: w, height: h, backgroundColor: 'transparent', justifyContent: graphic ? 'center' : 'flex-end', alignItems: graphic ? 'center' : 'stretch', paddingHorizontal: 18, paddingTop: 18, paddingBottom: graphic ? 30 : barT.bottomMargin }}>
        {breakSlate ? (
          <LinearGradient colors={theme.bodyGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', padding: 36, gap: 14 }}>
            <LinearGradient colors={theme.headerStops(theme.accent)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ paddingHorizontal: 18, paddingVertical: 6, borderRadius: 999 }}>
              <Text style={{ color: theme.headerInk(theme.accent), fontWeight: '900', fontSize: 16, letterSpacing: 2 }}>LIVE BREAK</Text>
            </LinearGradient>
            <Text style={{ ...graphicFont(theme), color: theme.ink, fontWeight: '900', fontSize: 32, textAlign: 'center', letterSpacing: 1 }}>
              MATCH WILL BE CONTINUED SHORTLY
            </Text>
            <Text style={{ color: theme.ink, fontWeight: '800', fontSize: 22, textAlign: 'center' }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
              {breakSlate.title}
            </Text>
            {breakSlate.score ? (
              <LinearGradient colors={theme.chipGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ paddingHorizontal: 20, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: theme.chipBorder, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
                <Text style={{ color: theme.ink, fontWeight: '900', fontSize: 20 }}>{breakSlate.score}</Text>
              </LinearGradient>
            ) : null}
          </LinearGradient>
        ) : adShown ? (
          <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: '#F7F5EF', alignItems: 'center', justifyContent: 'center' }}>
            <Image
              key={adShown}
              source={{ uri: adShown }}
              onLoad={() => setLoadedImage(adShown)}
              // A failed sponsor image is dropped from the overlay (the capture then
              // proceeds without it) instead of stalling the whole frame. The caller
              // is still told, so it can clear the ad and show its message.
              onError={() => {
                setFailedAdImage(adShown);
                onAdImageError?.();
              }}
              style={{ width: '100%', height: '100%' }}
              resizeMode="contain"
            />
            <View style={{ position: 'absolute', top: 20, right: 20, backgroundColor: 'rgba(255,255,255,0.94)', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: theme.accent, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 }}>
              <Text style={{ color: '#101B3A', fontWeight: '900', fontSize: 13, letterSpacing: 1.5 }}>SPONSOR</Text>
            </View>
          </View>
        ) : null}
        {tickerNode && ticker?.spot ? (
          <View style={{ position: 'absolute', left: tickerSpotLeft, top: Math.max(0, ticker.spot.y * h), maxWidth: w - 36 }}>{tickerNode}</View>
        ) : tickerNode && ticker?.pos === 'top' ? (
          <View style={{ position: 'absolute', top: 16, left: 18, right: 18 }}>{tickerNode}</View>
        ) : null}
        {badge ? (
          <View style={{ position: 'absolute', top: 24, left: 24, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.96)', borderRadius: 12, overflow: 'hidden', borderBottomWidth: 4, borderBottomColor: theme.accent, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 }}>
            <LinearGradient colors={theme.headerStops(theme.accent)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ paddingHorizontal: 14, alignSelf: 'stretch', justifyContent: 'center' }}>
              <View style={{ width: 0, height: 0, borderTopWidth: 9, borderBottomWidth: 9, borderLeftWidth: 14, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderLeftColor: theme.headerInk(theme.accent) }} />
            </LinearGradient>
            <Text style={{ ...graphicFont(theme), color: theme.ink, fontWeight: '900', fontSize: 22, letterSpacing: 4, paddingHorizontal: 16, paddingVertical: 9 }}>{badge}</Text>
          </View>
        ) : null}
        {bugShown ? (
          <View
            style={{
              position: 'absolute',
              top: 20,
              ...(bugShown.corner === 'tl' ? { left: 20 } : { right: 20 }),
              width: 168,
              height: 54,
              alignItems: bugShown.corner === 'tl' ? 'flex-start' : 'flex-end',
              justifyContent: 'center',
            }}
          >
            <Image source={{ uri: bugShown.uri }} style={{ width: 168, height: 54 }} resizeMode="contain" />
          </View>
        ) : null}
        {tLogoShown ? (
          <Image source={{ uri: tLogoShown }} style={{ position: 'absolute', top: 64, right: 22, width: 46, height: 46, borderRadius: 10 }} resizeMode="contain" />
        ) : null}
        {graphic ? (
          <View
            onLayout={(e) => {
              const { width, height } = e.nativeEvent.layout;
              // Re-measured only when the size actually changed (a new batter grows the
              // card, or another graphic is chosen) — layout fires on every pass, and a
              // needless setMeasured would re-render and re-capture the same frame.
              if (sizeChanged(measuredRef.current, graphic, width, height)) {
                measuredRef.current = { g: graphic, w: width, h: height };
                setMeasured({ g: graphic, w: width, h: height });
              }
            }}
            style={{ transform: [{ scale: fit }], opacity: natural ? 1 : 0 }}
          >
            {/* This view is snapshotted as a single PNG for the native live stream. Keep it stable;
                an entrance flip would be frozen halfway through inside that PNG. */}
            <GraphicView state={state} graphic={graphic} colours={teamColours} designId={designId} animateScorecard={false} form={batterForm} table={pointsTable} profiles={profiles} />
          </View>
        ) : hideBar || breakSlate || adShown ? null : (
          // The resting bar at the flip bar's exact geometry (see barT):
          // laid out at its natural width and scaled about its bottom
          // edge onto the animation bar's span and height — not a pixel
          // bigger, in either capture frame, at any size setting. The
          // span is capped at the safe 1224, so badges never clip.
          <View
            style={{
              width: barT.layoutWidth,
              alignSelf: 'center',
              transform: [{ scaleX: barT.scaleX }, { scaleY: barT.scaleY }],
              transformOrigin: 'bottom',
            }}
          >
            <ScoreBar
              state={state}
              designId={designId}
              teamColours={teamColours}
              still
              stillFlip={flipShown}
              onBoardBox={onBoardBox ? reportBoardBox : undefined}
            />
          </View>
        )}
        {tickerNode && !ticker?.spot && ticker?.pos === 'bottom' ? tickerNode : null}
      </View>
    </View>
  );
}
