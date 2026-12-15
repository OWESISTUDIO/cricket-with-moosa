import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Platform, View, type TextStyle, type ViewStyle } from 'react-native';
import { CONDENSED } from '@/design/type';
import type { GraphicTheme } from './graphicTheme';

/**
 * The gradient surfaces every stream graphic is built from (item 6): a white
 * gradient card body with a faint family texture, a glossy team-colour (or
 * PSL/Arrow navy) header strip with a sheen and an accent pinstripe, a dark
 * footer strip, and pale gradient figure chips. All of it is derived from
 * the selected scorecard design by `graphicTheme` — these components only
 * paint. Everything is static (the overlay is snapshotted to a PNG), uses
 * no text of its own, and keeps the card sizes the graphics already had.
 */

/** The title/figure face for the family: condensed broadcast type by
 *  default, serif for editorial/art-deco, mono for LED/HUD/neon. */
export function graphicFont(theme: GraphicTheme): TextStyle {
  const family =
    theme.font === 'serif'
      ? Platform.select({ android: 'serif', web: "Georgia, 'Times New Roman', serif", default: undefined })
      : theme.font === 'mono'
        ? Platform.select({ android: 'monospace', web: "'Courier New', monospace", default: undefined })
        : CONDENSED;
  return { fontFamily: family, fontStyle: theme.italic ? 'italic' : 'normal' };
}

/** Faint diagonal texture over a surface, in the family's own language.
 *  Purely decorative, behind the content, never over text contrast. */
function Texture({ theme, onDark = false }: { theme: GraphicTheme; onDark?: boolean }) {
  const colour = onDark ? 'rgba(255,255,255,0.10)' : theme.accent;
  const opacity = onDark ? 1 : 0.07;
  if (theme.texture === 'dots') {
    return (
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 300, opacity, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start', padding: 10, gap: 22 }}>
        {Array.from({ length: 60 }, (_, i) => (
          <View key={i} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colour }} />
        ))}
      </View>
    );
  }
  if (theme.texture === 'grid') {
    return (
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 340, opacity, flexDirection: 'row', justifyContent: 'space-between' }}>
        {Array.from({ length: 9 }, (_, i) => (
          <View key={i} style={{ width: 2, alignSelf: 'stretch', backgroundColor: colour }} />
        ))}
      </View>
    );
  }
  if (theme.texture === 'rule') return null; // the double pinstripe is the texture
  // sheen / stripes: diagonal light bars sweeping the right side.
  const bars = theme.texture === 'stripes' ? 6 : 3;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: -60, right: -40, bottom: -60, width: 420, opacity, flexDirection: 'row', gap: 34, transform: [{ rotate: '18deg' }] }}>
      {Array.from({ length: bars }, (_, i) => (
        <View key={i} style={{ width: theme.texture === 'stripes' ? 16 : 54, alignSelf: 'stretch', backgroundColor: colour }} />
      ))}
    </View>
  );
}

/** The accent rule that closes a header (double for the rule families). */
export function AccentRule({ theme, colour }: { theme: GraphicTheme; colour?: string }) {
  const stops: [string, string, string] = colour ? [colour, colour, colour] : theme.pinstripe;
  return (
    <View>
      <LinearGradient colors={stops} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 5 }} />
      {theme.texture === 'rule' ? (
        <LinearGradient colors={stops} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 2, marginTop: 3 }} />
      ) : null}
    </View>
  );
}

/** The card shell: white gradient body, family radius/frame/shadow, texture. */
export function GradientCard({ theme, width, style, children }: { theme: GraphicTheme; width?: number; style?: ViewStyle; children: ReactNode }) {
  return (
    <LinearGradient
      colors={theme.bodyGradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        {
          width,
          borderRadius: theme.radius,
          borderWidth: theme.borderWidth,
          borderColor: theme.borderColor,
          overflow: 'hidden',
          shadowColor: '#000',
          shadowOpacity: theme.hardShadow ? 0.85 : 0.3,
          shadowRadius: theme.hardShadow ? 0 : 14,
          shadowOffset: theme.hardShadow ? { width: 8, height: 8 } : { width: 0, height: 6 },
          elevation: 8,
        },
        style,
      ]}
    >
      <Texture theme={theme} />
      {children}
    </LinearGradient>
  );
}

/** The header strip: glossy gradient in the team colour (navy block for
 *  PSL/Arrow), a top sheen, the family texture, and the accent pinstripe
 *  along its foot. Padding/layout come from the caller's style. */
export function GradientHeader({
  theme,
  colour,
  style,
  children,
}: {
  theme: GraphicTheme;
  colour: string;
  style?: ViewStyle;
  children: ReactNode;
}) {
  return (
    <View>
      <LinearGradient colors={theme.headerStops(colour)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[{ overflow: 'hidden' }, style]}>
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(255,255,255,0.18)', 'rgba(255,255,255,0)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '55%' }}
        />
        <Texture theme={theme} onDark />
        {children}
      </LinearGradient>
      <AccentRule theme={theme} colour={theme.darkHeader ? theme.stripeColour(colour) : undefined} />
    </View>
  );
}

/** The dark situation strip along a card's foot, in the design's own dark
 *  surface (navy for light designs), accent ink, pinstripe on top. */
export function GradientFooter({ theme, style, children }: { theme: GraphicTheme; style?: ViewStyle; children: ReactNode }) {
  return (
    <View>
      <AccentRule theme={theme} />
      <LinearGradient colors={theme.footerGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[{ overflow: 'hidden' }, style]}>
        <Texture theme={theme} onDark />
        {children}
      </LinearGradient>
    </View>
  );
}

/** A pale gradient figure chip on the white body. */
export function GradientChip({ theme, style, children }: { theme: GraphicTheme; style?: ViewStyle; children: ReactNode }) {
  return (
    <LinearGradient
      colors={theme.chipGradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[{ borderRadius: theme.chipRadius, borderWidth: 1, borderColor: theme.chipBorder, overflow: 'hidden' }, style]}
    >
      {children}
    </LinearGradient>
  );
}
