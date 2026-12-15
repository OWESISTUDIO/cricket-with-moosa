import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { DESIGNS, designParts, joinDesign } from './themes';

/**
 * The scoreboard design picked on the Scoreboard Design screen: the app's standing
 * choice, applied to every new match (a match keeps the design it was created
 * with). Stored as a full design id ('style' or 'style|theme'); anything unreadable
 * falls back to the first design, exactly as match creation did before this choice
 * existed.
 */
const KEY = 'cwm:defaultDesign';

export const FALLBACK_DESIGN_ID = DESIGNS[0]?.id ?? 'broadcast';

/** A stored id, validated against the known styles; null when unset or unknown. */
export async function loadDefaultDesign(): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    const { style, theme } = designParts(raw);
    if (!DESIGNS.some((d) => d.id === style)) return null;
    return joinDesign(style, theme);
  } catch {
    return null;
  }
}

export async function saveDefaultDesign(id: string): Promise<void> {
  await AsyncStorage.setItem(KEY,id);
}

/** The current choice for display (Settings, the picker screen); fallback until loaded. */
export function useDefaultDesign(): string {
  const [id, setId] = useState<string>(FALLBACK_DESIGN_ID);
  useEffect(() => {
    void loadDefaultDesign().then((v) => {
      if (v) setId(v);
    });
  }, []);
  return id;
}
