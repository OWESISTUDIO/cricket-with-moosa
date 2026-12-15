import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import type { MatchEvent, MatchSetup } from '@/engine/types';
import { speakLatest, type Utterance, type VoiceLang } from '@/engine/voice';
import { clipsNow, nameKey } from '@/store/voiceClips';
import { playClip } from './RecordButton';
import { Text } from '@/ui/Text';
import { useOpenClaim } from '@/ui/MatchCards';
import { radius, useColors } from '@/ui/tokens';

/** Voice commentary settings, kept on this phone. */
export interface VoicePrefs {
  on: boolean;
  lang: VoiceLang;
  everyBall: boolean;
  /** A soft crowd cheer under fours, sixes, wickets and milestones. */
  crowd: boolean;
  /** 'full': lively lines with names; 'short': one word per moment. */
  style?: 'full' | 'short';
}

const CROWD = require('../../assets/sounds/crowd.wav') as number;
const CHEER_FOR = new Set(['six', 'four', 'bowled', 'caught', 'runout', 'lbw', 'stumped', 'out', 'fifty', 'hundred', 'result']);

const KEY = 'voice-prefs-v1';
let prefs: VoicePrefs = { on: false, lang: 'ur', everyBall: false, crowd: true };
const listeners = new Set<() => void>();
let loaded = false;
/** Bumped when commentary is turned off or a ball is undone: queued utterances from before must not speak. */
let voiceGeneration = 0;
let loadPromise: Promise<void> | null = null;
/** Fields a setter changed before the saved prefs arrived; they win. */
const changedBeforeLoad = new Set<keyof VoicePrefs>();

function sanitizePrefs(raw: unknown): VoicePrefs {
  const p = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<VoicePrefs>;
  return {
    on: p.on === true,
    lang: p.lang === 'en' ? 'en' : 'ur',
    everyBall: p.everyBall === true,
    crowd: p.crowd !== false,
    ...(p.style === 'full' || p.style === 'short' ? { style: p.style } : {}),
  };
}

function load(): void {
  if (loaded) return;
  loadPromise ??= (async () => {
    const raw = await AsyncStorage.getItem(KEY);
    const saved = sanitizePrefs(raw ? (JSON.parse(raw) as unknown) : null);
    // A toggle before the read landed used to be overwritten by the saved
    // prefs — and its own write had already stored the pre-load defaults
    // over the rest of them.
    const during = prefs;
    prefs = { ...saved };
    for (const k of changedBeforeLoad) {
      if (during[k] === undefined) delete prefs[k];
      else (prefs as unknown as Record<string, unknown>)[k] = during[k];
    }
    loaded = true;
    listeners.forEach((l) => l());
    if (changedBeforeLoad.size) {
      changedBeforeLoad.clear();
      void AsyncStorage.setItem(KEY, JSON.stringify(prefs)).catch(() => undefined);
    }
  })()
    .catch(() => undefined)
    .finally(() => {
      loadPromise = null;
    });
  void loadPromise;
}

export function setVoicePrefs(next: Partial<VoicePrefs>): void {
  const clean = sanitizePrefs({ ...prefs, ...next });
  prefs = clean;
  if (!loaded) {
    for (const k of Object.keys(next) as (keyof VoicePrefs)[]) changedBeforeLoad.add(k);
    load();
  } else {
    void AsyncStorage.setItem(KEY, JSON.stringify(prefs)).catch(() => undefined);
  }
  listeners.forEach((l) => l());
  if (next.on === false) {
    // Speech.stop only silences the phone voice: utterances already
    // queued behind it (recorded name/line clips, later TTS) kept
    // playing after commentary was turned off. Bump the generation so
    // every queued task drops itself when its turn comes.
    voiceGeneration++;
    void Speech.stop();
  }
}

export function useVoicePrefs(): VoicePrefs {
  load();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
  );
}

/** Says one line with the phone's voice and resolves when it is done. */
function say(u: Utterance, lang: VoiceLang): Promise<void> {
  return new Promise((resolve) => {
    Speech.speak(u.text, {
      language: lang === 'en' ? 'en-IN' : 'hi-IN',
      pitch: u.big ? 1.15 : 1.0,
      rate: u.big ? 1.1 : 1.0,
      onDone: () => resolve(),
      onStopped: () => resolve(),
      onError: () => resolve(),
    });
  });
}

/**
 * Speaks each new entry while voice is on. Where the commentator has recorded clips for that
 * kind of moment, the player's own name clip (if any) plays first, then one of the clips in turn;
 * otherwise the phone's Hindi/Urdu or Indian-English voice says it, big moments faster and higher.
 * Everything is queued so nothing talks over anything else. Undo stops speech and says nothing.
 */
/**
 * The ball count each match was last spoken at. The match screen stays mounted under the camera,
 * so two screens follow the same match; this makes every ball speak (and cheer) once.
 */
const spokenUpTo = new Map<string, number>();

export function useVoiceCommentary(setup: MatchSetup, events: readonly MatchEvent[]): void {
  const p = useVoicePrefs();
  const seen = useRef(events.length);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const turn = useRef<Record<string, number>>({});
  useEffect(() => {
    const n = events.length;
    const prev = seen.current;
    const forward = n > prev;
    seen.current = n;
    if (!p.on || n === prev) return;
    if (!forward) {
      // An undo: stop talking about the ball that is gone — the queued
      // recorded clips too, not only the phone voice (see above).
      voiceGeneration++;
      void Speech.stop();
      chain.current = Promise.resolve();
      spokenUpTo.set(setup.id, n);
      return;
    }
    if ((spokenUpTo.get(setup.id) ?? -1) >= n) return;
    spokenUpTo.set(setup.id, n);
    const said = speakLatest(setup, events, p.lang, p.everyBall, p.style !== 'short');
    // The crowd rises once per big moment, alongside (not in the queue of) the commentary.
    if (p.crowd && said.some((u) => u.clip && CHEER_FOR.has(u.clip))) void playClip(CROWD).catch(() => undefined);
    const generation = voiceGeneration;
    for (const u of said) {
      chain.current = chain.current
        .then(async () => {
          if (generation !== voiceGeneration) return;
          const clips = clipsNow();
          const lines = u.clip ? (clips.lines[u.clip] ?? []) : [];
          if (u.clip && lines.length) {
            const nameUri = u.who ? clips.names[nameKey(u.who)] : undefined;
            if (nameUri) await playClip(nameUri);
            if (generation !== voiceGeneration) return;
            const i = (turn.current[u.clip] ?? 0) % lines.length;
            turn.current[u.clip] = i + 1;
            const uri = lines[i];
            if (uri) await playClip(uri);
            return;
          }
          await say(u, p.lang);
        })
        .catch(() => undefined);
    }
  }, [events, setup, p.on, p.lang, p.everyBall, p.crowd, p.style]);
}

/** On/off, Urdu/English and "every ball" — one compact row. */
export function VoiceControls() {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: record-chip double-push
  const p = useVoicePrefs();
  const chip = (on: boolean, label: string, onPress: () => void, icon?: keyof typeof Ionicons.glyphMap) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: on ? c.primary : c.glass, borderWidth: 1, borderColor: on ? c.primary : c.glassEdge }}
    >
      {icon ? <Ionicons name={icon} size={15} color={on ? c.onPrimary : c.text} /> : null}
      <Text style={{ color: on ? c.onPrimary : c.text, fontWeight: '600', fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
      {chip(p.on, p.on ? 'Voice on' : 'Voice off', () => setVoicePrefs({ on: !p.on }), p.on ? 'volume-high' : 'volume-mute')}
      {p.on ? (
        <>
          {chip(p.lang === 'ur', 'Urdu', () => setVoicePrefs({ lang: 'ur' }))}
          {chip(p.lang === 'en', 'English', () => setVoicePrefs({ lang: 'en' }))}
          {chip(p.everyBall, 'Every ball', () => setVoicePrefs({ everyBall: !p.everyBall }))}
          {chip(p.crowd, 'Crowd', () => setVoicePrefs({ crowd: !p.crowd }), 'people')}
        </>
      ) : null}
      {chip(false, 'Record my voice', () => { if (claimOpen()) router.push('/voice' as never); }, 'mic')}
    </View>
  );
}
