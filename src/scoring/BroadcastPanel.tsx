import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';
import { readableOn } from '@/design/themes';
import { CONDENSED } from '@/design/type';
import type { TeamSetup } from '@/engine/types';
import { logoImageSource } from '@/team/defaultLogos';
import { Text } from '@/ui/Text';

/** Ink on the silver bands, and the one constant red of the not-out rows (the TV photos' red). */
export const SILVER_INK = '#18243A';
export const NOT_OUT_RED = '#C8102E';

const SILVER = ['#FFFFFF', '#C2CEDB', '#F0F3F7', '#A9B8C8', '#E4EAF0'] as const;
const SILVER_BAND = ['#F7F9FB', '#D3DBE3', '#EBEFF3'] as const;

/**
 * The floating TV panel the broadcast scorecard and summary live in: a light chrome frame
 * (a silver gradient rim, with a thin keyline just inside it) around the content, lifted off
 * the page with a deep, soft shadow, so the card reads as one solid slab floating over the
 * picture rather than a box in the flow.
 */
export function ChromePanel({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return (
    <View
      style={[
        {
          borderRadius: 22,
          shadowColor: '#0A1428',
          shadowOpacity: 0.38,
          shadowRadius: 22,
          shadowOffset: { width: 0, height: 10 },
          elevation: 12,
        },
        style,
      ]}
    >
      <LinearGradient colors={[...SILVER]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: 22, padding: 4 }}>
        <View style={{ borderRadius: 18, overflow: 'hidden', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: 'rgba(24, 36, 58, 0.22)' }}>{children}</View>
      </LinearGradient>
    </View>
  );
}

/** The slim silver cap strip that runs along the very top of the TV header, under the rim. */
export function SilverCap() {
  return <LinearGradient colors={[...SILVER_BAND]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ height: 6 }} />;
}

/** A silver band of the panel — the summary's header and the cards' footer strips.
 * `big` is the stream-graphic size (item 11): the same band with the padding the
 * profile-scale cards use; the app screens keep the base padding. */
export function SilverBand({ children, center = false, big = false }: { children: ReactNode; center?: boolean; big?: boolean }) {
  return (
    <LinearGradient
      colors={[...SILVER_BAND]}
      start={{ x: 0, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: center ? 'center' : 'flex-start', paddingHorizontal: big ? 24 : 14, paddingVertical: big ? 13 : 9 }}
    >
      {children}
    </LinearGradient>
  );
}

/**
 * A team's badge in a silver-ringed circle: the gallery/default logo when the team has one,
 * else the short name on the team's own colour — the crest disc of the TV graphics.
 */
export function TeamLogoDisc({ team, colour, size = 58 }: { team: TeamSetup; colour: string; size?: number }) {
  const src = logoImageSource(team.logoUrl);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 3,
        borderColor: '#F4F7FA',
        backgroundColor: src ? '#FFFFFF' : colour,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        shadowColor: '#0A1428',
        shadowOpacity: 0.32,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 3 },
        elevation: 4,
      }}
    >
      {src ? (
        <Image source={src} style={{ width: size - 8, height: size - 8 }} cachePolicy="memory-disk" contentFit="contain" />
      ) : (
        <Text style={{ fontFamily: CONDENSED, color: readableOn(colour), fontWeight: '900', fontSize: size * 0.3, letterSpacing: 0.5 }}>
          {team.short.toUpperCase()}
        </Text>
      )}
    </View>
  );
}
