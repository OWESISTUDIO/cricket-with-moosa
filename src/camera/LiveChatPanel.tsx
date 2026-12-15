import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '@/ui/Text';
import { MAX_FB_CHAT_TEXT, type FacebookChatHandle } from '@/live/facebookChat';
import { glassAlpha, MAX_YT_CHAT_TEXT, type YouTubeChatHandle, type YtChatStatus } from '@/live/youtubeChat';

const RED = '#D10F25';
const FB_BLUE = '#1877F2';
const GOLD = '#FFC93C';

const timeOf = (at: number) => (at > 0 ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

const STATUS_LINE: Record<YtChatStatus, { text: string; colour: string }> = {
  idle: { text: 'Off', colour: 'rgba(255,255,255,0.55)' },
  waiting: { text: 'Starting…', colour: GOLD },
  live: { text: 'Live', colour: '#4ADE80' },
  ended: { text: 'Ended', colour: 'rgba(255,255,255,0.55)' },
  disabled: { text: 'Chat off', colour: '#F59E0B' },
  error: { text: 'Problem', colour: '#F59E0B' },
};

/** Just the part of the track view the drag math needs (its window position). */
interface Measurable {
  measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void;
}

/**
 * The glass strength scale, 0–100. The drag math uses pageX against the track's
 * measured window position — the same lesson as the Adjust panel's scales:
 * locationX is relative to whichever child the finger is over, so it jumps.
 */
function GlassScale({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const trackRef = useRef<Measurable | null>(null);
  const frame = useRef({ x: 0, w: 0 });
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  const measure = () => {
    trackRef.current?.measureInWindow((x, _y, w) => {
      frame.current = { x, w };
    });
  };
  const apply = (pageX: number) => {
    const { x, w } = frame.current;
    if (w <= 0) return;
    const fraction = Math.min(1, Math.max(0, (pageX - x) / w));
    onChangeRef.current(Math.round(fraction * 100));
  };
  // The responder is created once and calls the latest onChange through a ref;
  // the manual memoization is intentional, like the Adjust panel's scales.
  /* eslint-disable react-hooks/refs */
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          measure();
          apply(e.nativeEvent.pageX);
        },
        onPanResponderMove: (e) => apply(e.nativeEvent.pageX),
      }),
    [],
  );
  /* eslint-enable react-hooks/refs */
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
      <View
        ref={(node) => {
          trackRef.current = node;
        }}
        {...responder.panHandlers}
        onLayout={measure}
        style={{ flex: 1, height: 30, justifyContent: 'center' }}
      >
        <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)' }} />
        <View style={{ position: 'absolute', top: 13, left: 0, height: 4, borderRadius: 2, backgroundColor: GOLD, width: `${String(value)}%` }} />
        <View
          style={{
            position: 'absolute',
            left: `${String(value)}%`,
            top: 15,
            width: 20,
            height: 20,
            marginLeft: -10,
            marginTop: -10,
            borderRadius: 10,
            backgroundColor: '#FFF',
            borderWidth: 2,
            borderColor: GOLD,
          }}
        />
      </View>
      <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12, width: 38, textAlign: 'right' }}>{`${String(value)}%`}</Text>
    </View>
  );
}

type ChatHandle = YouTubeChatHandle | FacebookChatHandle;

interface PanelProps {
  chat: ChatHandle;
  opacity: number;
  onOpacityChange: (v: number) => void;
  /** Why chat cannot run here (stream key, platform off, helper phone): shown instead of the chat. */
  blockedText?: string | null;
}

/**
 * A platform's live comments over the camera picture: a frosted-glass panel (the
 * screen's own navy glass, its strength on the slider) that is APP UI ONLY — it is
 * never part of the overlay capture, so viewers never see it; they only see their
 * own comments coming back at them here. Newest comments sit at the bottom; the
 * list follows them unless the operator has scrolled up to read, and never fights
 * that scroll. One panel serves YouTube and Facebook so the two read identically.
 */
function LiveChatPanel({
  chat,
  opacity,
  onOpacityChange,
  blockedText,
  title,
  icon,
  colour,
  platform,
  maxLength,
}: PanelProps & { title: string; icon: 'logo-youtube' | 'logo-facebook'; colour: string; platform: string; maxLength: number }) {
  const [draft, setDraft] = useState('');
  const [sendNotice, setSendNotice] = useState<string | null>(null);
  const listRef = useRef<{ scrollToEnd: (options?: { animated?: boolean }) => void } | null>(null);
  // Stuck to the bottom = follow new comments. Scrolling up to read unsticks it;
  // coming back near the bottom sticks it again.
  const stickRef = useRef(true);
  const alpha = glassAlpha(opacity);
  const status = STATUS_LINE[chat.status];
  const canSend = !blockedText && chat.status !== 'ended' && chat.status !== 'disabled' && chat.status !== 'idle';

  const sendNow = () => {
    if (!canSend || chat.sending) return;
    const text = draft;
    void chat.send(text).then((problem) => {
      if (problem) setSendNotice(problem);
      else {
        setDraft('');
        setSendNotice(null);
        stickRef.current = true;
      }
    });
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: `rgba(16,27,58,${String(alpha)})`,
        borderWidth: 1,
        borderColor: `rgba(255,255,255,${String(0.16 * alpha)})`,
        borderRadius: 18,
        overflow: 'hidden',
        paddingHorizontal: 10,
        paddingVertical: 8,
        gap: 6,
      }}
    >
      {/* Header: whose chat this is, and whether it is flowing. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        <View style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: colour, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={icon} size={14} color="#FFF" />
        </View>
        <Text style={{ flex: 1, color: '#FFF', fontWeight: '800', fontSize: 13, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 }}>{title}</Text>
        {!blockedText ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: status.colour }} />
            <Text style={{ color: status.colour, fontWeight: '700', fontSize: 11 }}>{status.text}</Text>
          </View>
        ) : null}
      </View>

      {blockedText ? (
        <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 12.5, lineHeight: 18, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 }}>{blockedText}</Text>
      ) : (
        <>
          <ScrollView
            ref={(el) => {
              listRef.current = el;
            }}
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: 7, paddingVertical: 2 }}
            showsVerticalScrollIndicator={false}
            onScroll={(e) => {
              const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
              stickRef.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 48;
            }}
            scrollEventThrottle={32}
            onContentSizeChange={() => {
              if (stickRef.current) listRef.current?.scrollToEnd({ animated: false });
            }}
          >
            {chat.messages.length === 0 ? (
              <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12, lineHeight: 17, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 }}>
                {chat.status === 'live' ? `No comments yet — they will appear here as viewers write on ${platform}.` : `Comments will appear here once the live is on ${platform}.`}
              </Text>
            ) : (
              chat.messages.map((m) => (
                <View key={m.id}>
                  <Text style={{ fontSize: 12.5, lineHeight: 17, textShadowColor: 'rgba(0,0,0,0.65)', textShadowRadius: 4 }}>
                    <Text style={{ color: GOLD, fontWeight: '800', fontSize: 11.5 }}>{m.author}</Text>
                    {m.mine ? <Text style={{ color: '#4ADE80', fontWeight: '800', fontSize: 10.5 }}>{'  YOU'}</Text> : null}
                    <Text style={{ color: 'rgba(255,255,255,0.5)', fontSize: 10.5 }}>{`  ${timeOf(m.at)}`}</Text>
                    {'\n'}
                    <Text style={{ color: '#FFF' }}>{m.text}</Text>
                  </Text>
                </View>
              ))
            )}
          </ScrollView>

          {chat.notice || sendNotice ? (
            <Text style={{ color: '#FBBF24', fontSize: 11, lineHeight: 15, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 }}>{sendNotice ?? chat.notice}</Text>
          ) : null}

          {/* Glass strength: how much of the picture shows through the panel. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: 'rgba(255,255,255,0.75)', fontWeight: '700', fontSize: 11 }}>Glass</Text>
            <GlassScale value={opacity} onChange={onOpacityChange} />
          </View>

          {/* Reply as the channel/Page, straight onto the platform. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <TextInput
              value={draft}
              onChangeText={(t) => {
                setDraft(t);
                if (sendNotice) setSendNotice(null);
              }}
              onSubmitEditing={sendNow}
              placeholder={`Reply on ${platform}…`}
              placeholderTextColor="rgba(255,255,255,0.45)"
              maxLength={maxLength}
              // Fixed-height pill on Android: without these three the font's own
              // padding draws the placeholder clipped/doubled inside the box.
              style={{ flex: 1, height: 36, borderRadius: 18, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', backgroundColor: 'rgba(0,0,0,0.25)', color: '#FFF', paddingHorizontal: 12, paddingVertical: 0, fontSize: 13, textAlignVertical: 'center', includeFontPadding: false }}
            />
            <Pressable
              accessibilityLabel="Send reply"
              onPress={sendNow}
              disabled={!canSend || chat.sending}
              style={({ pressed }) => ({ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colour, opacity: !canSend || chat.sending ? 0.45 : pressed ? 0.75 : 1 })}
            >
              <Ionicons name="send" size={16} color="#FFF" />
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

/** YouTube comments, camera phone only. */
export function YouTubeChatPanel(props: PanelProps) {
  return <LiveChatPanel {...props} title="YouTube chat" icon="logo-youtube" colour={RED} platform="YouTube" maxLength={MAX_YT_CHAT_TEXT} />;
}

/** Facebook comments, camera phone only — viewers never see this panel. */
export function FacebookChatPanel(props: PanelProps) {
  return <LiveChatPanel {...props} title="Facebook chat" icon="logo-facebook" colour={FB_BLUE} platform="Facebook" maxLength={MAX_FB_CHAT_TEXT} />;
}
