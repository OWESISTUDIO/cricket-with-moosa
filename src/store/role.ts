import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { canonicalText, canonicalId, canonicalEnum, canonicalCode, canonicalBool, parseJsonText} from '@/live/inputLimits';

/**
 * The two roles (phase 8): 'organizer' — the full app as it has always been;
 * 'viewer' — "Just Watching": live matches, a followed team, his own stats,
 * and nothing to create. The choice is asked once on first launch (the role
 * screen) and can be changed later in Settings. null = not chosen yet.
 *
 * The viewer's own bits (which team he follows, which player he is) live
 * here too: they are small, phone-only, and meaningless to the organizer
 * role — following a team never leaves this phone except as a subscription
 * to that team's published page.
 */
export type Role = 'organizer' | 'viewer';

const ROLE_KEY = 'cwm:role';
const VIEWER_KEY = 'cwm:viewer';

let role: Role | null = null;
let roleLoaded = false;
let followCode = '';
let myName = '';
let followTournaments: string[] = [];
let liveAlerts = true;
let viewerLoaded = false;
let rolePromise: Promise<void> | null = null;
let viewerPromise: Promise<void> | null = null;
/** A role chosen while the saved one was still reading wins over it. */
let roleChangedBeforeLoad = false;
/** Viewer fields a setter changed before the saved prefs arrived; they win. */
const viewerChangedBeforeLoad = new Set<'followCode' | 'myName' | 'followTournaments' | 'liveAlerts'>();
/** Follow/unfollow taps made while the saved list could not be read: applied
 *  over it when a later load succeeds, instead of replacing it wholesale. */
const pendingFollowOps: { code: string; follow: boolean }[] = [];
const listeners = new Set<() => void>();

/** A page code as published: 6 letters/digits. Typed/stored variants
 *  ("abc-234", " ABC 234 ") are the same code; anything else names no
 *  page a watcher could ever open. */
const cleanCode = (code: string): string => {
  const c = canonicalCode(code);
  return /^[A-Z0-9]{6}$/.test(c) ? c : '';
};

function emit(): void {
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function loadRole(): Promise<void> {
  if (roleLoaded) return Promise.resolve();
  rolePromise ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(ROLE_KEY);
      // A choice made while this read was in flight is newer than the
      // saved one: the load must not revert it (and its save already ran).
      const savedRole = raw ? canonicalEnum(raw) : undefined;
      if (!roleChangedBeforeLoad && (savedRole === 'organizer' || savedRole === 'viewer')) role = savedRole;
      roleLoaded = true;
    } catch {
      // Unreadable storage: ask again next launch rather than guess a role.
    }
    emit();
  })().finally(() => {
    rolePromise = null;
  });
  return rolePromise;
}

export function useRole(): { role: Role | null; loaded: boolean } {
  // Snapshot carries loaded too: with no saved role the role value does not
  // change when the load lands (null -> null), and a role-only snapshot
  // never re-rendered the gate off its loading state.
  const snap = useSyncExternalStore(subscribe, () => `${roleLoaded ? '1' : '0'}:${role ?? ''}`);
  return { role, loaded: snap.startsWith('1:') };
}

/** The current role without a hook (one-shot readers and tests). */
export function currentRole(): Role | null {
  return role;
}

export async function setRole(next: Role): Promise<void> {
  next = (typeof next === 'string' ? canonicalEnum(next) : next) as Role;
  if (next !== 'organizer' && next !== 'viewer') return;
  role = next;
  if (!roleLoaded) roleChangedBeforeLoad = true;
  roleLoaded = true;
  emit();
  try {
    await AsyncStorage.setItem(ROLE_KEY, next);
  } catch {
    throw new Error('Role changed for this session only.');
  }
}

export interface ViewerPrefs {
  /** The followed team's page code ('' = not following anyone yet). */
  followCode: string;
  /** The name the viewer picked as himself on his team's page ('' = not picked). */
  myName: string;
  /** The public tournaments he follows (item 94): their directory codes, remembered on this phone only. */
  followTournaments: string[];
  /** Live alerts (item 89): a local notification when the followed team's match goes live. On unless he turns it off. */
  liveAlerts: boolean;
}

export function loadViewerPrefs(): Promise<void> {
  if (viewerLoaded) return Promise.resolve();
  viewerPromise ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(VIEWER_KEY);
      // Damaged JSON will never parse: recover empty instead of leaving
      // viewerLoaded false forever (no pref ever persisted again).
      let parsed: unknown = null;
      if (raw) {
        try { parsed = parseJsonText(raw) as unknown; } catch { parsed = null; }
      }
      if (parsed && typeof parsed === 'object') {
        const p = parsed as Partial<ViewerPrefs>;
        // Fields a setter already changed are newer than the saved ones;
        // the rest still load, so an early follow tap cannot wipe the
        // saved name/tournaments/alerts (its persist was deferred below).
        if (!viewerChangedBeforeLoad.has('followCode')) followCode = typeof p.followCode === 'string' ? cleanCode(p.followCode) : '';
        if (!viewerChangedBeforeLoad.has('myName')) myName = typeof p.myName === 'string' ? canonicalText(p.myName).slice(0, 120).trimEnd() : '';
        if (!viewerChangedBeforeLoad.has('followTournaments')) {
          followTournaments = Array.isArray(p.followTournaments)
            ? [...new Set(p.followTournaments.filter((x): x is string => typeof x === 'string').map(cleanCode).filter(Boolean))].slice(-100)
            : [];
        }
        if (!viewerChangedBeforeLoad.has('liveAlerts')) liveAlerts = canonicalBool(p.liveAlerts) ?? true;
      }
      if (pendingFollowOps.length) {
        for (const op of pendingFollowOps) {
          followTournaments = op.follow
            ? [...followTournaments.filter((x) => x !== op.code), op.code].slice(-100)
            : followTournaments.filter((x) => x !== op.code);
        }
        pendingFollowOps.length = 0;
        viewerChangedBeforeLoad.add('followTournaments');
      }
      viewerLoaded = true;
      if (viewerChangedBeforeLoad.size) {
        viewerChangedBeforeLoad.clear();
        await persistViewer();
      }
    } catch {
      // Unreadable: setters keep working in memory; next load retries.
    }
    emit();
  })().finally(() => {
    viewerPromise = null;
  });
  return viewerPromise;
}

export function useViewerPrefs(): ViewerPrefs {
  const code = useSyncExternalStore(subscribe, () => followCode);
  const name = useSyncExternalStore(subscribe, () => myName);
  const tournaments = useSyncExternalStore(subscribe, () => followTournaments);
  const alerts = useSyncExternalStore(subscribe, () => liveAlerts);
  return { followCode: code, myName: name, followTournaments: tournaments, liveAlerts: alerts };
}

/** The current viewer prefs without a hook (one-shot readers and tests). */
export function currentViewerPrefs(): ViewerPrefs {
  return { followCode, myName, followTournaments, liveAlerts };
}

async function persistViewer(): Promise<void> {
  // Never write the pre-load defaults over the saved prefs: start (or join)
  // the load, which persists the merged state when it lands. If the read
  // fails, nothing is written and the change stays in memory.
  if (!viewerLoaded) {
    void loadViewerPrefs();
    return;
  }
  try {
    await AsyncStorage.setItem(VIEWER_KEY, JSON.stringify({ followCode, myName, followTournaments, liveAlerts }));
  } catch {
    // Best effort: the follow still applies for this session.
  }
}

export async function setFollowTeam(code: string, keepName = false): Promise<void> {
  // A mistyped short code must not wipe the team already followed.
  if (canonicalId(code) && !cleanCode(code)) return;
  followCode = cleanCode(code);
  if (!viewerLoaded) viewerChangedBeforeLoad.add('followCode');
  if (!keepName) {
    myName = '';
    if (!viewerLoaded) viewerChangedBeforeLoad.add('myName');
  }
  emit();
  await persistViewer();
}

export async function setMyName(name: string): Promise<void> {
  // Collapsed like every player name: "Ali  Khan" never matched his row.
  myName = canonicalText(name).slice(0, 120).trimEnd();
  if (!viewerLoaded) viewerChangedBeforeLoad.add('myName');
  emit();
  await persistViewer();
}

/** Follows or unfollows a public tournament (item 94) by its directory code. */
export async function setFollowTournament(code: string, follow: boolean): Promise<void> {
  const c = cleanCode(code);
  if (!c) return;
  const has = followTournaments.includes(c);
  // Before the load, the in-memory list is not the saved one: an
  // unfollow of a saved tournament read as "not following" and vanished.
  if (viewerLoaded && follow === has) return;
  if (!viewerLoaded) {
    // The saved list is not in yet: wait for it rather than persisting a
    // one-item list over every followed tournament. If the read fails,
    // fall through in memory (persist stays deferred) instead of looping.
    await loadViewerPrefs();
    if (viewerLoaded) return setFollowTournament(code, follow);
    // The read failed: remember the tap as an operation to replay over
    // the saved list on recovery. Marking the field changed-before-load
    // made the recovery load discard every saved follow but this one.
    pendingFollowOps.push({ code: c, follow });
  }
  // Newest follow wins the cap: slice(0,100) silently dropped the tap.
  followTournaments = follow
    ? [...followTournaments.filter((x) => x !== c), c].slice(-100)
    : followTournaments.filter((x) => x !== c);
  emit();
  await persistViewer();
}

/** Turns live alerts (item 89) on or off. */
export async function setLiveAlerts(on: boolean): Promise<void> {
  if (viewerLoaded && liveAlerts === on) return;
  liveAlerts = on;
  if (!viewerLoaded) viewerChangedBeforeLoad.add('liveAlerts');
  emit();
  await persistViewer();
}
