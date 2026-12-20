import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useRole, useViewerPrefs } from '@/store/role';
import { watchTeamPage } from './teamPage';
import { watchDirectory, type PublicCard } from './sync';
import { alertTransition } from './liveAlerts';

/**
 * Live alerts (item 89) — the live half of src/live/liveAlerts: while a
 * viewer follows a team, this watcher (mounted once in the root layout)
 * listens to the public live list, and the moment a NEW match involving
 * his team appears on it, it raises a LOCAL notification. Tapping it opens
 * the match.
 *
 * The honest coverage, by construction: the alert can only fire while
 * this app process is alive — in the foreground, or in the background
 * while the OS keeps its broker connections open. A fully closed app
 * hears nothing, and there is no server (and no push-token exchange on a
 * public broker, which would hand every viewer's device token to anyone
 * listening) to wake it. The My Team screen says exactly this.
 */

const CHANNEL_ID = 'live-alerts';

let handlerSet = false;
function ensureHandler(): void {
  if (handlerSet) return;
  handlerSet = true;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
    });
  } catch {
    // A platform without notifications (web in some browsers): alerts simply never fire.
  }
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, { name: 'Live match alerts', importance: AndroidImportance.HIGH });
  } catch {
    // Channel setup is best-effort; the default channel still carries the alert.
  }
}

/** The current permission state, for the My Team screen's alerts card. */
export async function alertPermissionGranted(): Promise<boolean> {
  try {
    const perm = await Notifications.getPermissionsAsync();
    return perm.granted;
  } catch {
    return false;
  }
}

/** Asks for notification permission (the system prompt) and reports whether alerts can now arrive. */
export async function requestAlertPermission(): Promise<boolean> {
  try {
    ensureHandler();
    await ensureChannel();
    const cur = await Notifications.getPermissionsAsync();
    if (cur.granted) return true;
    if (!cur.canAskAgain) return false;
    const req = await Notifications.requestPermissionsAsync();
    return req.granted;
  } catch {
    return false;
  }
}

async function fireLiveNotification(card: PublicCard, teamName: string): Promise<void> {
  try {
    await ensureChannel();
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `🔴 ${teamName} is live!`,
        body: `${card.title}${card.score ? ` — ${card.score}` : ''}. Tap to watch.`,
        data: { url: `/live/${card.code}` },
      },
      trigger: null,
    });
  } catch {
    // No notification permission / no platform support: the alert is skipped, never a crash.
  }
}

export function LiveAlertWatcher() {
  const { role } = useRole();
  const prefs = useViewerPrefs();
  const active = role === 'viewer' && prefs.followCode !== '' && prefs.liveAlerts;
  const teamNameRef = useRef('');
  const teamCodesRef = useRef<string[]>([]);
  const seenRef = useRef<Set<string> | null>(null);

  // The followed team's name comes from its own published page (retained,
  // so it arrives at once) — the public cards are matched against it.
  useEffect(() => {
    if (!active) return;
    return watchTeamPage(prefs.followCode, (page) => {
      teamNameRef.current = page.name;
      // Issue 44: match cards by stable code (legacy included).
      teamCodesRef.current = [page.code, page.legacyCode ?? '', prefs.followCode].filter(Boolean);
    });
  }, [active, prefs.followCode]);

  // A tap on the alert opens the match it announced.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    try {
      const sub = Notifications.addNotificationResponseReceivedListener((response) => {
        const url = response.notification.request.content.data?.url;
        if (typeof url === 'string') router.push(url as never);
      });
      return () => sub.remove();
    } catch {
      return;
    }
  }, []);

  useEffect(() => {
    if (!active) {
      seenRef.current = null;
      return;
    }
    ensureHandler();
    // Alerts are on by default for a follower; ask once, here, rather than
    // burying the prompt behind a settings trip. A refusal is remembered by
    // the OS (canAskAgain) and the My Team card explains the state.
    void requestAlertPermission();
    // New follow = new baseline (issue 41): the old team's seen set
    // must not swallow or invent this team's first alerts.
    seenRef.current = null;
    return watchDirectory((cards) => {
      // Baseline is taken even before the team name arrives (issue
      // 41): skipping it notified already-live matches on app open.
      const { fresh, seen } = alertTransition(seenRef.current, cards, teamNameRef.current, teamCodesRef.current);
      seenRef.current = seen;
      for (const card of fresh) void fireLiveNotification(card, teamNameRef.current || card.title);
    });
  }, [active, prefs.followCode]);

  return null;
}
