import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { randomBase36 } from '@/live/random';
import { canonicalText, canonicalId, canonicalEnum, canonicalTrim, canonicalNumber, canonicalBool, parseJsonText} from '@/live/inputLimits';

export interface BroadcastAd {
  id: string;
  name: string;
  kind: 'image' | 'video';
  uri: string;
}

/** Where the persistent sponsor logo (the channel-style bug) sits on the live picture. */
export type SponsorBugCorner = 'tl' | 'tr';

export interface BroadcastAdsState {
  tickerOn: boolean;
  tickerText: string;
  tickerPos: 'top' | 'bottom';
  /** Where the host dragged the ticker on the camera picture, as fractions of the
   * frame (0..1 from the top-left). Set by a drag it wins over tickerPos; picking
   * Top/Bottom in the controls again clears it back to the edge it names. */
  tickerSpot: { x: number; y: number } | null;
  /** Whoosh sounds in the stream when the scoreboard or a graphic is shown or hidden (Broadcast
   * Controls toggle; the camera phone's native side plays them, the phone
   * itself stays silent). On unless the host turns them off. */
  graphicSoundsOn: boolean;
  ads: BroadcastAd[];
  activeAdId: string | null;
  breakSlate: boolean;
  /**
   * The sponsor logo shown in a corner of the live picture the whole time (like
   * a TV channel bug), chosen from the image ads. Null = no bug. A preference,
   * so it is persisted with the ticker and the ads list.
   */
  sponsorBugAdId: string | null;
  sponsorBugCorner: SponsorBugCorner;
  /**
   * Whether the end-of-over graphic appears on its own after each completed
   * over. On by default; the organizer can turn it off (Broadcast Controls or
   * the camera Graphics sheet) and it then never auto-appears. A preference,
   * so it is persisted like the ticker.
   */
  endOfOverGraphic: boolean;
  /**
   * Whether the innings break cycles from the break slate into the just-finished
   * innings' highlights reel (item 33). Off by default — the slate alone is the
   * classic behaviour; turning this on only matters while the slate is up. A
   * preference, persisted like the ticker.
   */
  breakHighlights: boolean;
  /**
   * Whether the stream ticker also carries the scores of other live matches
   * in the same tournament (item 51), read from the public live directory.
   * Off by default; a preference, persisted like the ticker.
   */
  tickerScores: boolean;
}

const KEY = 'cwm:broadcast-ads';
const DEFAULT_TICKER = 'Live cricket match';
// The old default ticker started with this prefix and ended with a personal
// phone number. Installs that already saved it would keep showing it, so a
// stored ticker starting with this prefix is migrated to the new default.
// The prefix alone identifies it, so the number itself never appears here.
const LEGACY_TICKER_PREFIX = 'Live cricket match kelye rabta karen:';

/** A stored ad uri load will keep: local only, and a data: uri of the
 *  ad's own kind — a data:video/ "image" (or the reverse) passed the
 *  scheme check and then never rendered/played. */
const adUriOk = (uri: unknown, kind: unknown): uri is string =>
  typeof uri === 'string' && canonicalTrim(uri).length > 0 && canonicalTrim(uri).length <= 4096 &&
  (/^(file:\/\/|content:\/\/|ph:\/\/|blob:)\S/i.test(canonicalTrim(uri)) ||
    (kind === 'image' ? /^data:image\/\S/i.test(canonicalTrim(uri)) : kind === 'video' && /^data:video\/\S/i.test(canonicalTrim(uri))));

let state: BroadcastAdsState = {
  tickerOn: false,
  tickerText: DEFAULT_TICKER,
  tickerPos: 'bottom',
  tickerSpot: null,
  graphicSoundsOn: true,
  ads: [],
  activeAdId: null,
  breakSlate: false,
  sponsorBugAdId: null,
  sponsorBugCorner: 'tr',
  endOfOverGraphic: true,
  breakHighlights: false,
  tickerScores: false,
};

const listeners = new Set<() => void>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
/** Fields a setter changed before the saved state arrived; they win over it. */
const changedBeforeLoad = new Set<keyof BroadcastAdsState>();
/** An ad pick / sponsor bug chosen before the saved ads arrived: the id
 *  cannot be validated against an empty list yet, so it is held and
 *  applied (if the ad exists) when the load lands. Dropping it lost a
 *  remote scorer's pick that arrived while the camera screen opened. */
let pendingActiveAdId: string | null | undefined;
let pendingSponsorBugAdId: string | null | undefined;
/** Uri swaps made before the saved list arrived: the early list cannot
 *  see the saved ad, so without this the load dropped the swap. */
const pendingAdUris = new Map<string, string>();

/** Every setter goes through here so a change made while the load is still
 *  in flight (a remote cam order's ticker landing the moment the camera
 *  screen opens) is remembered instead of being overwritten by the load —
 *  and persist() below never writes the pre-load defaults over the saved
 *  ads list, which used to wipe every sponsor ad from storage. */
function update(patch: Partial<BroadcastAdsState>): void {
  // Break slate and sponsor ad own the frame one at a time (issue 23:
  // "break khatam purani sponsor image ad khud wapis"). They used to be
  // independent flags: the slate merely hid the ad (activeAd reads null
  // while breakSlate), so ending the break resurrected an ad nobody had
  // just asked for — and an ad picked during the break queued behind it
  // the same way. Some callers cleared the other flag by hand, others
  // (the camera sheet's slate toggle and ad Show row, a remote slate
  // order) did not. The invariant lives here so every surface gets it:
  // whichever of the two was just turned on wins, the other is cleared
  // for good. An image ad still stays until Hide and a video ad still
  // plays in full — only an explicit break/ad takeover ends either,
  // exactly as the hand-clearing callers already behaved.
  if (patch.breakSlate === true && patch.activeAdId === undefined) {
    patch = { ...patch, activeAdId: null };
    // A pick held for the load must not land over the break either.
    pendingActiveAdId = undefined;
  } else if (patch.activeAdId && patch.breakSlate === undefined) {
    patch = { ...patch, breakSlate: false };
  }
  if (!loaded) for (const k of Object.keys(patch) as (keyof BroadcastAdsState)[]) changedBeforeLoad.add(k);
  state = { ...state, ...patch };
  emit();
}

function emit(): void {
  state = { ...state };
  for (const l of listeners) l();
}

let writeChain: Promise<void> = Promise.resolve();
function persist(): void {
  // Never write before the saved state has been read: the in-memory state
  // is still defaults then, and writing it erased the saved ads/ticker.
  // Start (or join) the load; the write below runs once it lands, with
  // the merged state. If the read fails, nothing is written at all — the
  // change stays in memory and the next successful load + setter saves it.
  if (!loaded) {
    void loadBroadcastAds().then(() => {
      if (loaded) persist();
    });
    return;
  }
  // Serialised, and the snapshot is taken when the write actually runs, so
  // rapid setters cannot land out of order and resurrect an older state.
  // activeAdId and breakSlate are transient live triggers; persist ticker & saved ads list.
  writeChain = writeChain.then(async () => {
    const toSave = {
      tickerOn: state.tickerOn,
      tickerText: state.tickerText,
      tickerPos: state.tickerPos,
      tickerSpot: state.tickerSpot,
      graphicSoundsOn: state.graphicSoundsOn,
      ads: state.ads,
      sponsorBugAdId: state.sponsorBugAdId,
      sponsorBugCorner: state.sponsorBugCorner,
      endOfOverGraphic: state.endOfOverGraphic,
      breakHighlights: state.breakHighlights,
      tickerScores: state.tickerScores,
    };
    await AsyncStorage.setItem(KEY, JSON.stringify(toSave)).catch(() => undefined);
  });
}

export function loadBroadcastAds(): Promise<void> {
  if (loaded) return Promise.resolve();
  // Single-flight: two screens mounting together used to read twice, and
  // the slower read could land after a setter and revert it.
  loadPromise ??= doLoadBroadcastAds().finally(() => {
    loadPromise = null;
  });
  return loadPromise;
}

async function doLoadBroadcastAds(): Promise<void> {
  try {
    void AsyncStorage.getAllKeys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(`${KEY}:damaged:`)).map((k) => AsyncStorage.removeItem(k).catch(() => undefined)))).catch(() => undefined);
    const rawText = await AsyncStorage.getItem(KEY);
    // Damaged JSON is not a failed read: it will never parse, so treating
    // it as unreadable left loaded=false forever and no ad/ticker change
    // ever persisted again. Recover empty; the next persist overwrites it.
    let raw = rawText;
    if (rawText) {
      try {
        const parsed: unknown = parseJsonText(rawText);
        // Valid JSON of the wrong shape ('null', a list, a bare string) is
        // just as damaged: 'null' used to throw on p.tickerText below, the
        // catch kept loaded=false, and no ad/ticker change ever persisted.
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an ads record');
      } catch {
        // Set the damaged text aside (like teams/tournaments) before any
        // later persist overwrites it, so it can be recovered by hand.
        await AsyncStorage.setItem(`${KEY}:damaged`, rawText).catch(() => undefined);
        raw = null;
      }
    }
    // Whatever the setters made of the state while the read was in flight.
    const during = state;
    if (raw) {
      const p = parseJsonText(raw) as Partial<BroadcastAdsState>;
      const savedTicker = typeof p.tickerText === 'string' && canonicalText(p.tickerText) ? canonicalText(p.tickerText).slice(0, 300) : DEFAULT_TICKER;
      state = {
        ...state,
        tickerOn: canonicalBool(p.tickerOn) ?? state.tickerOn,
        tickerText: savedTicker.trimStart().startsWith(LEGACY_TICKER_PREFIX) ? DEFAULT_TICKER : savedTicker,
        tickerPos: typeof p.tickerPos === 'string' && ['top', 'bottom'].includes(canonicalEnum(p.tickerPos)) ? (canonicalEnum(p.tickerPos) as 'top' | 'bottom') : 'bottom',
        tickerSpot:
          p.tickerSpot && Number.isFinite(canonicalNumber(p.tickerSpot.x)) && Number.isFinite(canonicalNumber(p.tickerSpot.y))
            ? { x: Math.min(1, Math.max(0, canonicalNumber(p.tickerSpot.x))), y: Math.min(1, Math.max(0, canonicalNumber(p.tickerSpot.y))) }
            : null,
        graphicSoundsOn: canonicalBool(p.graphicSoundsOn) ?? state.graphicSoundsOn,
        // Name/kind checked too: a stored ad without them crashed the
        // catalog report (name.slice) and the ads list on every open.
        ads: Array.isArray(p.ads)
          ? p.ads.filter(
              (a) =>
                a &&
                typeof a.id === 'string' && canonicalId(a.id).length > 0 && canonicalId(a.id).length <= 80 &&
                // Ads are copied into the app folder at import; a stored
                // remote uri (damaged/edited record) must never be fetched
                // by the overlay or handed to the native streamer.
                adUriOk(typeof a.uri === 'string' ? canonicalTrim(a.uri) : a.uri, typeof a.kind === 'string' ? canonicalEnum(a.kind) : a.kind) &&
                typeof a.name === 'string' && canonicalText(a.name).length <= 200 &&
                typeof a.kind === 'string' && ['image', 'video'].includes(canonicalEnum(a.kind)),
            )
              // Rebuilt known-fields-only, deduped before the cap: extra
              // fields rode into storage, and duplicate ids ahead of the
              // slice pushed real ads past it.
              .map((a) => ({ id: canonicalId(a.id), name: canonicalText(a.name) ? canonicalText(a.name).slice(0, 200) : 'Sponsor ad', kind: canonicalEnum(a.kind) as BroadcastAd['kind'], uri: canonicalTrim(a.uri) }))
              .filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i)
              .slice(0, 200)
          : [],
        sponsorBugAdId: typeof p.sponsorBugAdId === 'string' && canonicalId(p.sponsorBugAdId) ? canonicalId(p.sponsorBugAdId) : null,
        sponsorBugCorner: typeof p.sponsorBugCorner === 'string' && ['tl', 'tr'].includes(canonicalEnum(p.sponsorBugCorner)) ? (canonicalEnum(p.sponsorBugCorner) as SponsorBugCorner) : 'tr',
        endOfOverGraphic: canonicalBool(p.endOfOverGraphic) ?? true,
        breakHighlights: canonicalBool(p.breakHighlights) ?? false,
        tickerScores: canonicalBool(p.tickerScores) ?? false,
      };
      // A bug whose ad is gone (deleted on another visit, an older save) is no bug at all.
      if (state.sponsorBugAdId && !state.ads.some((a) => a.id === state.sponsorBugAdId && a.kind === 'image')) {
        state = { ...state, sponsorBugAdId: null };
      }
    }
    // Only a successful read counts: a failed read used to mark the store loaded before
    // the try, which blocked ads/ticker until the app restarted. Now the next call retries.
    loaded = true;
    if (changedBeforeLoad.size) {
      // A setter ran while the read was in flight: its fields are newer
      // than the saved ones, so they win — then the merged state is what
      // gets persisted (the setter's own persist was deferred to here).
      state = { ...state };
      for (const k of changedBeforeLoad) {
        if (k === 'ads') {
          // Ads are a list, not a scalar: an add that landed after a failed
          // read (addBroadcastAd proceeds unloaded then) or a remove tapped
          // before the load only ever saw the empty default list, so taking
          // its list wholesale wiped every saved ad. Union by id instead —
          // the early list's entries (newest first, with any uri swap) win,
          // saved ads it never saw survive. A remove of a saved ad cannot
          // be lost this way: before the load it could not see that ad, so
          // it removed nothing.
          const early = during.ads;
          const earlyIds = new Set(early.map((a) => a.id));
          state = { ...state, ads: [...early, ...state.ads.filter((a) => !earlyIds.has(a.id))].slice(0, 200) };
        } else {
          (state as unknown as Record<string, unknown>)[k] = during[k];
        }
      }
      changedBeforeLoad.clear();
      emit();
      persist();
    } else if (raw) {
      emit();
    }
    if (pendingAdUris.size) {
      const ads = state.ads
        .map((a) => {
          const pending = pendingAdUris.get(a.id);
          // The swap was checked before the ad (and its kind) was known.
          return pending && adUriOk(pending, a.kind) ? { ...a, uri: pending } : a;
        });
      pendingAdUris.clear();
      update({
        ads,
        activeAdId: state.activeAdId && ads.some((a) => a.id === state.activeAdId) ? state.activeAdId : null,
        sponsorBugAdId: state.sponsorBugAdId && ads.some((a) => a.id === state.sponsorBugAdId && a.kind === 'image') ? state.sponsorBugAdId : null,
      });
      persist();
    }
    if (pendingActiveAdId !== undefined || pendingSponsorBugAdId !== undefined) {
      const active = pendingActiveAdId;
      const bug = pendingSponsorBugAdId;
      pendingActiveAdId = undefined;
      pendingSponsorBugAdId = undefined;
      update({
        ...(active !== undefined
          ? { activeAdId: active !== null && state.ads.some((a) => a.id === active) ? active : null }
          : {}),
        ...(bug !== undefined
          ? { sponsorBugAdId: bug !== null && state.ads.some((a) => a.id === bug && a.kind === 'image') ? bug : null }
          : {}),
      });
      persist();
    }
  } catch {
    // Keep defaults; loaded stays false so the next load call tries again.
  }
}

export function setGraphicSoundsOn(on: boolean): void {
  update({ graphicSoundsOn: on });
  persist();
}

export function setTicker(patch: Partial<Pick<BroadcastAdsState, 'tickerOn' | 'tickerText' | 'tickerPos' | 'tickerSpot'>>): void {
  const spot = patch.tickerSpot;
  const cleanSpot = spot === undefined ? undefined
    : spot && Number.isFinite(spot.x) && Number.isFinite(spot.y)
      ? { x: Math.min(1, Math.max(0, spot.x)), y: Math.min(1, Math.max(0, spot.y)) }
      : null;
  update({
    ...(typeof patch.tickerOn === 'boolean' ? { tickerOn: patch.tickerOn } : {}),
    ...(typeof patch.tickerPos === 'string' && ['top', 'bottom'].includes(canonicalEnum(patch.tickerPos)) ? { tickerPos: canonicalEnum(patch.tickerPos) as 'top' | 'bottom' } : {}),
    // Blank heals to the default load would restore anyway: a cam order
    // with empty ticker text otherwise blanked the stream ticker until
    // the next launch silently brought the default back.
    ...(typeof patch.tickerText === 'string' ? { tickerText: canonicalText(patch.tickerText) ? canonicalText(patch.tickerText).slice(0, 300) : DEFAULT_TICKER } : {}),
    ...(cleanSpot !== undefined ? { tickerSpot: cleanSpot } : {}),
  });
  persist();
}

export async function addBroadcastAd(ad: Omit<BroadcastAd, 'id'>): Promise<void> {
  ad = { ...ad, uri: canonicalTrim(ad.uri), kind: (typeof ad.kind === 'string' ? canonicalEnum(ad.kind) : ad.kind) as BroadcastAd['kind'] };
  await loadBroadcastAds();
  const id = `${String(Date.now())}-${randomBase36(4)}`;
  const directory = new Directory(Paths.document, 'broadcast-ads');
  directory.create({ idempotent: true, intermediates: true });
  const ext = /\.[a-z\d]{1,8}$/i.exec(ad.name)?.[0] ?? '';
  const file = new File(directory, id + ext);
  new File(ad.uri).copy(file);
  // A sponsor image's background comes off at import, like a team logo
  // (FAISAL, 2026-12-09) — the cleaned PNG is stored beside it as
  // `<id>-clean.png`, so the corner bug never shows as a white box. A video,
  // a photo-like background, or a platform without a cleaner keeps the file
  // as picked; the add never fails over it.
  let uri = file.uri;
  if (ad.kind === 'image') {
    try {
      const { cleanLogoBackground } = await import('../team/logoBgClean');
      const cleaned = await cleanLogoBackground(uri);
      if (cleaned !== uri) {
        if (cleaned.startsWith('file://')) {
          const cleanFile = new File(directory, `${id}-clean.png`);
          new File(cleaned).copy(cleanFile);
          new File(uri).delete();
          uri = cleanFile.uri;
        } else if (!cleaned.startsWith('file://') && adUriOk(cleaned, 'image')) {
          new File(uri).delete();
          uri = cleaned;
        }
        // A longer cleaned data: URI (the web cleaner) is past the cap
        // load enforces: storing it dropped the whole ad on the next
        // launch, original file already deleted. Keep the file as picked.
      }
    } catch {
      // Keep the file as picked.
    }
  }
  // Name/list caps load enforces: a longer name (or a 201st ad) was
  // filtered out on the next launch, file orphaned.
  const created: BroadcastAd = { ...ad, name: canonicalText(ad.name) ? canonicalText(ad.name).slice(0, 200) : 'Sponsor ad', id, uri };
  const nextAds = [created, ...state.ads].slice(0, 200);
  const dropped = state.ads.filter((a) => !nextAds.some((b) => b.id === a.id));
  for (const gone of dropped) deleteAdFile(gone, new Set(nextAds.map((a) => a.uri)));
  update({
    ads: nextAds,
    activeAdId: dropped.some((a) => a.id === state.activeAdId) ? null : state.activeAdId,
    sponsorBugAdId: dropped.some((a) => a.id === state.sponsorBugAdId) ? null : state.sponsorBugAdId,
  });
  persist();
}

/** Swaps one saved ad's image for another (the logo-background migration). */
export function updateBroadcastAdUri(id: string, uri: string): void {
  id = canonicalId(id);
  uri = typeof uri === 'string' ? canonicalTrim(uri) : uri;
  // Same local-only rule load applies: a remote uri persisted here was
  // dropped on reload, taking the ad with it.
  const knownKind = state.ads.find((a) => a.id === id)?.kind;
  if (typeof uri !== 'string' || !(knownKind ? adUriOk(uri, knownKind) : adUriOk(uri, 'image') || adUriOk(uri, 'video'))) return;
  if (!loaded && !state.ads.some((a) => a.id === id)) {
    pendingAdUris.set(id, uri);
    persist();
    return;
  }
  if (!state.ads.some((a) => a.id === id)) return;
  update({ ads: state.ads.map((a) => (a.id === id ? { ...a, uri: canonicalTrim(uri) } : a)) });
  persist();
}

function deleteAdFile(ad: BroadcastAd, keepUris?: ReadonlySet<string>): void {
  // Two ads can point at one file (a uri swap): deleting it for one
  // left the other showing a file that no longer exists.
  const stillUsed = keepUris ?? new Set(state.ads.filter((a) => a.id !== ad.id).map((a) => a.uri));
  if (stillUsed.has(ad.uri)) return;
  // Strictly inside the ads folder: a bare prefix also matched a sibling
  // (broadcast-ads2/…) and a stored uri with a .. segment could walk out
  // of the folder entirely — either way a file that is not an ad went.
  const adsDir = new Directory(Paths.document, 'broadcast-ads').uri.replace(/\/+$/, '');
  let decoded = ad.uri;
  try { decoded = decodeURIComponent(ad.uri); } catch { /* keep raw */ }
  if (ad.uri.startsWith(`${adsDir}/`) && !decoded.split('/').includes('..')) {
    try {
      new File(ad.uri).delete();
    } catch {
      // The file may have already been removed.
    }
  }
}

export function removeBroadcastAd(id: string): void {
  id = canonicalId(id);
  pendingAdUris.delete(id);
  if (pendingActiveAdId === id) pendingActiveAdId = null;
  if (pendingSponsorBugAdId === id) pendingSponsorBugAdId = null;
  const ad = state.ads.find((entry) => entry.id === id);
  if (ad) deleteAdFile(ad);
  update({
    ads: state.ads.filter((a) => a.id !== id),
    activeAdId: state.activeAdId === id ? null : state.activeAdId,
    sponsorBugAdId: state.sponsorBugAdId === id ? null : state.sponsorBugAdId,
  });
  persist();
}

/** Chooses (or clears) the corner sponsor logo, and which corner it sits in. */
export function setSponsorBug(patch: { adId?: string | null; corner?: SponsorBugCorner }): void {
  if (typeof patch.adId === 'string') patch = { ...patch, adId: canonicalId(patch.adId) || null };
  if (!loaded && patch.adId !== undefined) pendingSponsorBugAdId = patch.adId;
  // Only an image ad can be the bug; anything else was cleared on load.
  const adOk = patch.adId === null ||
    (typeof patch.adId === 'string' && state.ads.some((a) => a.id === patch.adId && a.kind === 'image'));
  update({
    ...(patch.adId !== undefined && adOk ? { sponsorBugAdId: patch.adId } : {}),
    ...(typeof patch.corner === 'string' && ['tl', 'tr'].includes(canonicalEnum(patch.corner)) ? { sponsorBugCorner: canonicalEnum(patch.corner) as SponsorBugCorner } : {}),
  });
  persist();
}

/** Turns the automatic end-of-over graphic on or off (persisted; off means it never auto-appears). */
export function setEndOfOverGraphic(on: boolean): void {
  update({ endOfOverGraphic: on });
  persist();
}

/** Turns break-time highlights on or off (persisted; only matters while the break slate is up). */
export function setBreakHighlights(on: boolean): void {
  update({ breakHighlights: on });
  persist();
}

/** Turns tournament scores in the ticker on or off (persisted; item 51). */
export function setTickerScores(on: boolean): void {
  update({ tickerScores: on });
  persist();
}

export function setActiveBroadcastAd(id: string | null): void {
  if (typeof id === 'string') id = canonicalId(id) || null;
  if (!loaded) pendingActiveAdId = id;
  // An id no ad carries showed nothing and persisted nowhere useful;
  // a remote pick for a deleted ad must clear, not stick.
  update({ activeAdId: id !== null && state.ads.some((a) => a.id === id) ? id : null });
}

export function setBreakSlate(on: boolean): void {
  update({ breakSlate: on });
}

export function getBroadcastAds(): BroadcastAdsState {
  return state;
}

export function useBroadcastAds(): BroadcastAdsState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
