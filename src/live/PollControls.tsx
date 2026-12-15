import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from '@/ui/Text';
import { PALETTES, radius, useColors } from '@/ui/tokens';
import { cleanPollInput, DEFAULT_POLL_QUESTION, MAX_POLL_OPTIONS, MIN_POLL_OPTIONS, pollPercentages, totalVotes } from './poll';
import type { PollSnapshot } from './sync';

/**
 * The host's side of a viewer poll, in the broadcast controls (owner phone and
 * remote scorer alike — the caller wires onStart/onEnd to wherever the tally
 * lives). One tap starts "Kaun jeetega?" with the two teams; a custom poll takes
 * a question and 2–4 options. While a poll runs, the host sees the same live
 * results the viewers see, and ends it here.
 */
export function PollHostControls({
  poll,
  teams,
  onStart,
  onEnd,
}: {
  poll: PollSnapshot | null;
  teams: [string, string];
  /** Starts a poll; resolves with a problem to show, or null when it started. */
  onStart: (question: string, options: string[]) => Promise<string | null> | string | null;
  onEnd: () => void;
}) {
  const c = useColors();
  const [customOpen, setCustomOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: state lands after render, so a fast double
  // tap started two polls — the second replaced the first on the owner's
  // phone, resetting its counts and voter set (the Videos busyRef lesson).
  const busyRef = useRef(false);
  // Start→End swap (36C): starting swaps the start button for Poll
  // band karo in the same area, so a start double tap ended the poll
  // it just started once the busy claim released. Mount absorb too:
  // the controls mount under a double tap (see BroadcastControls).
  const mountedAt = useRef(Number.POSITIVE_INFINITY); // until the mount stamp below (37C: 0 read as long ago)
  const startedAt = useRef(0);
  // Reverse swap (37C): Poll band karo flips back to the start buttons
  // in the same area — an End double tap started a fresh poll, and a
  // second End tap before the prop updated ended twice. One ended
  // stamp guards both; a poll closing on the other phone stamps it too.
  const endedAt = useRef(0);
  // 42C: instant-delete list (41C's voice/team shape): removing an
  // option slides the next option's ✕ into the same spot, so a double
  // tap deleted that typed option too. One shared 400 ms stamp.
  const lastOptionRemoveAt = useRef(0);
  useEffect(() => { mountedAt.current = Date.now(); }, []);
  // A poll appearing/closing from the other phone swaps Start↔End
  // under a tap aimed at the old button (37C): stamp the swap.
  useEffect(() => {
    if (poll?.status === 'open') startedAt.current = Date.now();
    else if (poll?.status === 'closed') endedAt.current = Date.now();
  }, [poll?.id, poll?.status]);
  // The custom inputs lock while a start is in flight (the Pro code's
  // lesson): edits typed during the await were wiped by the success
  // clear, and a failure note described text no longer on screen.

  const start = async (q: string, opts: string[]) => {
    if (busyRef.current || (mountedAt.current && Date.now() - mountedAt.current < 400) || Date.now() - endedAt.current < 1000) return;
    const cleaned = cleanPollInput(q, opts);
    if (typeof cleaned === 'string') {
      setProblem(cleaned);
      return;
    }
    // 38C: stamp the swap at initiation, not on ack — the open poll
    // (and its End button, in the start button's spot) can arrive via
    // the prop while onStart is still awaiting, and startedAt was
    // still the old poll's, so the start double tap ended it. A failed
    // start leaves no End button for the stamp to block.
    startedAt.current = Date.now();
    busyRef.current = true;
    setBusy(true);
    try {
      const why = await onStart(cleaned.question, cleaned.options);
      if (why) {
        setProblem(why);
      } else {
        startedAt.current = Date.now();
        setProblem(null);
        setCustomOpen(false);
        setQuestion('');
        setOptions(['', '']);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontWeight: '800', fontSize: 13, color: c.muted, flex: 1 }}>Viewer poll</Text>
        {poll ? (
          <Text style={{ color: poll.status === 'open' ? c.primary : c.muted, fontWeight: '800', fontSize: 11, letterSpacing: 1 }}>
            {poll.status === 'open' ? '● LIVE' : 'KHATAM'}
          </Text>
        ) : null}
      </View>

      {poll ? (
        <View style={{ gap: 6 }}>
          <Text style={{ fontWeight: '800', fontSize: 15 }} numberOfLines={2}>
            {poll.question}
          </Text>
          <PollResults poll={poll} />
          {poll.status === 'open' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Poll band karo"
              onPress={() => { if (Date.now() - startedAt.current >= 1000 && Date.now() - endedAt.current >= 1000 && (!mountedAt.current || Date.now() - mountedAt.current >= 400)) { endedAt.current = Date.now(); onEnd(); } }}
              style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12, borderRadius: radius.pill, backgroundColor: c.primary }}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 13 }}>Poll band karo</Text>
            </Pressable>
          ) : (
            <Text style={{ color: c.muted, fontSize: 12 }}>Final result viewers ko dikh raha hai. Naya poll neeche se shuru karein.</Text>
          )}
        </View>
      ) : null}

      {!poll || poll.status === 'closed' ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kaun jeetega poll shuru karein"
              disabled={busy}
              onPress={() => void start(DEFAULT_POLL_QUESTION, [teams[0], teams[1]])}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12, borderRadius: radius.pill, backgroundColor: c.primary, opacity: busy ? 0.6 : 1 }}
            >
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13, letterSpacing: 0.3 }}>{`${DEFAULT_POLL_QUESTION}  —  poll lagao`}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Custom poll"
              disabled={busy}
              onPress={() => {
                setCustomOpen(!customOpen);
                setProblem(null);
              }}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12, borderRadius: radius.pill, backgroundColor: customOpen ? '#101B3A' : c.surface2 }}
            >
              <Text style={{ color: customOpen ? '#FFC93C' : c.text, fontWeight: '700', fontSize: 13 }}>Custom poll</Text>
            </Pressable>
          </View>
          {customOpen ? (
            <View style={{ gap: 6 }}>
              <TextInput
                value={question}
                onChangeText={setQuestion}
                editable={!busy}
                placeholder="Sawal likhein, e.g. Agla wicket kaun lega?"
                placeholderTextColor={c.muted}
                maxLength={120}
                style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: c.text, backgroundColor: c.surface2 }}
              />
              {options.map((opt, i) => (
                <View key={i} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                  <TextInput
                    value={opt}
                    editable={!busy}
                    onChangeText={(t) => setOptions(options.map((o, j) => (j === i ? t : o)))}
                    placeholder={`Option ${String(i + 1)}`}
                    placeholderTextColor={c.muted}
                    maxLength={40}
                    style={{ flex: 1, borderWidth: 1, borderColor: c.line, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: c.text, backgroundColor: c.surface2 }}
                  />
                  {options.length > MIN_POLL_OPTIONS ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={`Option ${String(i + 1)} hatao`} disabled={busy} onPress={() => { if (Date.now() - lastOptionRemoveAt.current < 400) return; lastOptionRemoveAt.current = Date.now(); setOptions(options.filter((_, j) => j !== i)); }} style={{ padding: 6 }}>
                      <Text style={{ color: c.danger, fontWeight: '800' }}>✕</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))}
              {options.length < MAX_POLL_OPTIONS ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Ek aur option" disabled={busy} onPress={() => setOptions([...options, ''])} style={{ alignSelf: 'flex-start', padding: 4 }}>
                  <Text style={{ color: c.primary, fontWeight: '700', fontSize: 12 }}>+ Option jodein</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Custom poll shuru karein"
                disabled={busy}
                onPress={() => void start(question, options)}
                style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12, borderRadius: radius.pill, backgroundColor: '#101B3A', opacity: busy ? 0.6 : 1 }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 13 }}>Poll shuru karein</Text>
              </Pressable>
            </View>
          ) : null}
          {problem ? <Text style={{ color: c.danger, fontSize: 12 }}>{problem}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

/**
 * The results bars host and viewers share: option, its % bar, and the vote count.
 * `onLight` pins the light palette regardless of the phone's theme — the stream
 * overlay card sits on a white body (like every broadcast graphic), so its ink
 * must not follow a dark-mode phone into near-white. `big` is the stream-card
 * size (item 11) for the overlay card; the host and viewer surfaces keep the
 * base size.
 */
export function PollResults({ poll, dark = false, onLight = false, big = false, colours }: { poll: PollSnapshot; dark?: boolean; onLight?: boolean; big?: boolean; colours?: [string, string] }) {
  const theme = useColors();
  const c = onLight ? PALETTES.light : theme;
  const pcts = pollPercentages(poll.counts);
  const total = totalVotes(poll.counts);
  const ink = dark ? '#FFFFFF' : c.text;
  const sub = dark ? 'rgba(255,255,255,0.65)' : c.muted;
  const track = dark ? 'rgba(255,255,255,0.16)' : onLight ? '#D7DEEB' : c.surface2;
  return (
    <View style={{ gap: big ? 12 : 7 }}>
      {poll.options.map((opt, i) => (
        <View key={i} style={{ gap: big ? 5 : 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: big ? 12 : 8 }}>
            <Text style={{ color: ink, fontWeight: '700', fontSize: big ? 21 : 13, flex: 1 }} numberOfLines={1}>
              {opt}
            </Text>
            <Text style={{ color: ink, fontWeight: '800', fontSize: big ? 21 : 13 }}>{`${String(pcts[i] ?? 0)}%`}</Text>
            <Text style={{ color: sub, fontSize: big ? 16 : 11 }}>{`${String(poll.counts[i] ?? 0)} votes`}</Text>
          </View>
          <View style={{ height: big ? 15 : 7, borderRadius: big ? 8 : 4, backgroundColor: track, overflow: 'hidden' }}>
            <View style={{ height: '100%', width: `${String(pcts[i] ?? 0)}%`, borderRadius: big ? 7 : 4, backgroundColor: colours ? colours[i % 2] : i === 0 ? c.primary : '#C99612' }} />
          </View>
        </View>
      ))}
      <Text style={{ color: sub, fontSize: big ? 16 : 11 }}>{`Total ${String(total)} votes`}</Text>
    </View>
  );
}
