import { useEffect, useState } from 'react';
import { watchDirectory, type PublicCard } from './sync';

/** Everyone's live matches (from every phone with the app), while the screen is open. */
export function useDirectory(on = true,retry=0): { cards: PublicCard[]; connected: boolean } {
  const [cards, setCards] = useState<PublicCard[]>([]);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!on) return undefined;
    return watchDirectory(setCards, setConnected);
  }, [on,retry]);
  return { cards, connected };
}
