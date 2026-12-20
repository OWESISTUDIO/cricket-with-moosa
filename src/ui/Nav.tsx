import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Fragment } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRole } from '../store/role';
import { Squish } from './Motion';
import { Text } from './Text';
import { radius, space, useColors } from './tokens';

export type Tab = 'home' | 'matches' | 'tournaments' | 'players' | 'settings' | 'teams' | 'watch' | 'myteam';

type TabDef = { id: Tab; label: string; icon: keyof typeof Ionicons.glyphMap; on: keyof typeof Ionicons.glyphMap; href: string };

const TABS: TabDef[] = [
  { id: 'home', label: 'Home', icon: 'home-outline', on: 'home', href: '/' },
  { id: 'matches', label: 'Matches', icon: 'baseball-outline', on: 'baseball', href: '/matches' },
  { id: 'tournaments', label: 'Tournaments', icon: 'trophy-outline', on: 'trophy', href: '/tournaments' },
  { id: 'teams', label: 'Teams', icon: 'people-outline', on: 'people', href: '/teams' },
];

/**
 * The viewer's bar (phase 8 polish): the same four-slot pill, but every slot is a
 * watching place — the public live list, the public tournaments directory and the
 * followed team's page. No Matches/Teams tabs: those are the organizer's own
 * matches and teams, and nothing in this bar may lead to creating or scoring.
 */
export const VIEWER_TABS: TabDef[] = [
  { id: 'home', label: 'Home', icon: 'home-outline', on: 'home', href: '/' },
  { id: 'watch', label: 'Live', icon: 'eye-outline', on: 'eye', href: '/viewer' },
  { id: 'tournaments', label: 'Tournaments', icon: 'trophy-outline', on: 'trophy', href: '/directory' },
  { id: 'myteam', label: 'My Team', icon: 'people-outline', on: 'people', href: '/viewer/team' },
];

/** Which bar this phone shows: the viewer's when the role is Just Watching. */
function useTabs(): TabDef[] {
  const { role } = useRole();
  return role === 'viewer' ? VIEWER_TABS : TABS;
}

/** Desktop and big tablets get a side rail; phones a floating bar at the bottom. */
export const WIDE = 900;
export function useWide(): boolean {
  return useWindowDimensions().width >= WIDE;
}

const go = (href: string) => router.replace(href as never);

/** The tab the user is on, in red; the others in navy — the same red as the live pill. */
const NAV_ACTIVE = '#E5383B';
const NAV_IDLE = '#1B2A5E';

/**
 * White pill bar like the style reference: four tabs of equal width, thin vertical dividers
 * between them, icon above label, the active tab red with a red bar beneath it, the rest navy.
 * No + button — the red NEW card on Home is the only way to create. Settings lives in the
 * Home header gear, not here.
 */
export function BottomNav({ active }: { active: Tab }) {
  const insets = useSafeAreaInsets();
  const tabs = useTabs();
  const item = (t: TabDef) => {
    const on = t.id === active;
    const colour = on ? NAV_ACTIVE : NAV_IDLE;
    return (
      <Squish accessibilityLabel={t.label} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => !on && go(t.href)} box={{ flex: 1 }} style={{ alignItems: 'center', paddingVertical: 6 }}>
        <Ionicons name={on ? t.on : t.icon} size={22} color={colour} />
        {/* 10pt: "Tournaments" at the active 800 weight still fits a quarter of a phone bar — at 11pt it truncated to "Tourname…". */}
        {/* Issue 56: cap + shrink so "Tournaments" survives large font. */}
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} maxFontSizeMultiplier={1.15} style={{ fontSize: 10, marginTop: 3, color: colour, fontWeight: on ? '800' : '600' }}>
          {t.label}
        </Text>
        <View style={{ width: 56, height: 4, borderRadius: 2, marginTop: 4, backgroundColor: on ? NAV_ACTIVE : 'transparent' }} />
      </Squish>
    );
  };
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: space(4), right: space(4), bottom: Math.max(insets.bottom, space(3)) + 4, alignItems: 'center' }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          width: '100%',
          maxWidth: 520,
          backgroundColor: '#FFFFFF',
          borderRadius: 26,
          paddingHorizontal: 4,
          paddingVertical: 4,
          borderWidth: 1,
          borderColor: '#E3E6EC',
          shadowColor: '#1B1B1F',
          shadowOpacity: 0.14,
          shadowRadius: 22,
          shadowOffset: { width: 0, height: 10 },
          elevation: 12,
        }}
      >
        {tabs.map((t, i) => (
          <Fragment key={t.id}>
            {i > 0 ? <View style={{ width: 1, height: 40, backgroundColor: '#E3E6EC' }} /> : null}
            {item(t)}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/** Desktop: a calm column on the left with the brand and the sections. No New button here either — the red NEW card on Home is the only way to create. */
export function SideRail({ active }: { active: Tab }) {
  const c = useColors();
  const tabs = useTabs();
  return (
    <View style={{ width: 232, paddingVertical: space(6), paddingHorizontal: space(4), gap: space(2), borderRightWidth: 1, borderRightColor: c.line }}>
      <View style={{ marginBottom: space(4) }}>
        <Brand />
      </View>
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <Pressable accessibilityRole="button" accessibilityLabel={t.label}
            key={t.id}
            onPress={() => !on && go(t.href)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: on ? c.primarySoft : 'transparent' }}
          >
            <Ionicons name={on ? t.on : t.icon} size={20} color={on ? c.primary : c.muted} />
            <Text style={{ color: on ? c.primary : c.text, fontWeight: on ? '700' : '500' }}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The wordmark: a cricket ball and the name, in the brand green. */
export function Brand({ small }: { small?: boolean }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ width: small ? 26 : 32, height: small ? 26 : 32, borderRadius: 16, backgroundColor: c.live, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="baseball" size={small ? 15 : 18} color="#FFFFFF" />
      </View>
      <Text style={{ color: c.text, fontWeight: '800', fontSize: small ? 15 : 17, letterSpacing: 0.3 }}>
        Cricket <Text style={{ color: c.primary, fontWeight: '800' }}>with Moosa</Text>
      </Text>
    </View>
  );
}
