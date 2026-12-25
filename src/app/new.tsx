import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Alert, Platform, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { formatLabel } from '@/engine/labels';
import { rosterNames } from '@/engine/roster';
import { tossPending } from '@/engine/toss';
import { DEFAULT_RULES, type MatchSetup, type TeamSetup } from '@/engine/types';
import { DESIGNS, TEAM_COLOURS, readableOn } from '@/design/themes';
import { DesignPicker } from '@/design/DesignPicker';
import { FALLBACK_DESIGN_ID, loadDefaultDesign, saveDefaultDesign } from '@/design/defaultDesign';
import { liveUrl } from '@/live/links';
import { newUid } from '@/live/random';
import { rememberGround, useGrounds } from '@/store/grounds';
import { createMatch, startMatch, type StoredMatch } from '@/store/matches';
import { upsertTeam, useTeams, type StoredTeam } from '@/team/teams';
import { logoImageSource } from '@/team/defaultLogos';
import { sanitizeLogoUrl } from '@/team/teamLogo';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Card, Screen } from '@/ui/kit';
import { OversScale } from '@/ui/OversScale';
import { QrCode } from '@/ui/QrCode';
import { useOpenClaim } from '@/ui/MatchCards';
import { BottomSheet } from '@/ui/Sheet';
import { Text, TextInput } from '@/ui/Text';
import { radius, space, useColors, type Colors } from '@/ui/tokens';

const NAVY = '#101B3A';
const STEP_LABELS = ['Match Details', 'Format', 'Scorecard Design', 'Ground & Time'] as const;

/** The formats FAISAL approved for the wizard. Test is parked — it needs its own engine. */
const FORMATS: { key: string; label: string; overs: number; sub: string }[] = [
  { key: 'T10', label: 'T10', overs: 10, sub: '10 overs a side' },
  { key: 'T20', label: 'T20', overs: 20, sub: '20 overs a side' },
  { key: '30', label: '30 Overs', overs: 30, sub: '30 overs a side' },
  { key: '40', label: '40 Overs', overs: 40, sub: '40 overs a side' },
  { key: 'ODI', label: 'ODI', overs: 50, sub: '50 overs a side' },
];

/** One side of the fixture as picked in step 1: a saved team, or just a typed name. */
interface Slot {
  name: string;
  logoUrl: string;
  colour: string;
  players: string[];
}

const emptySlot = (colour: string): Slot => ({ name: '', logoUrl: '', colour, players: [] });

/** "Lahore Qalandars" → "LQ"; one word → first three letters. */
function shortName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return words.slice(0, 3).map((w) => w[0]?.toUpperCase() ?? '').join('');
  return (words[0] ?? 'T').slice(0, 3).toUpperCase();
}

function buildTeam(slot: Slot, i: 0 | 1): TeamSetup {
  const name = slot.name.trim() || (i === 0 ? 'Team A' : 'Team B');
  const team: TeamSetup = {
    name,
    short: shortName(name),
    players: rosterNames(slot.players, 11).map((n) => ({ id: newUid(), name: n })),
  };
  const logo = sanitizeLogoUrl(slot.logoUrl);
  if (logo) team.logoUrl = logo;
  return team;
}

/** 'HH:MM' (24h, as stored) → '5:30 PM' for display. */
function time12(t: string): string {
  const [hRaw, mRaw] = t.split(':');
  const h = Number(hRaw);
  const mm = (mRaw ?? '00').padStart(2, '0');
  if (!Number.isFinite(h)) return t;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12)}:${mm} ${suffix}`;
}

const dayText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/**
 * Create a match — the 3-step wizard from FAISAL's Gemini design, with his step
 * grouping: 1 Match Details (title + the two teams), 2 Format (T10 / T20 / 30 /
 * 40 / ODI, then Custom — any overs on the scale; no Test yet), 3 Scorecard
 * Design (the picker, preselected to the
 * app's standing design), 4 Ground & Time (ground, date and time, all optional).
 * A picked date parks the match in Future Events until it is started; starting
 * it (here, or later from its card) makes it live with that day's date. Creating
 * lands on the "Match Created Successfully!" screen with the real match code,
 * its QR, Create Another (left, white) and Start Now (right, red).
 * No step scrolls: each one fits the phone.
 */
export default function NewMatchWizard() {
  const c = useColors();
  const savedTeams = useTeams();

  const [step, setStep] = useState(0);
  const [title, setTitle] = useState('');
  // Once he types a title himself it is his — the "A vs B" auto-fill below never
  // overwrites it. Picking or swapping teams only fills a title he has not touched.
  const [titleEdited, setTitleEdited] = useState(false);
  const grounds = useGrounds();
  const [slots, setSlots] = useState<[Slot, Slot]>(() => [emptySlot(TEAM_COLOURS[0] ?? '#D62828'), emptySlot(TEAM_COLOURS[4] ?? '#118AB2')]);
  const [formatIdx, setFormatIdx] = useState(1); // T20, the design's default
  // The Custom format (last in step 2's list): any overs, picked on the scale —
  // never typed. 15 is a non-preset default, so the scale's point is obvious.
  const [customOn, setCustomOn] = useState(false);
  const [customOvers, setCustomOvers] = useState(15);
  // Step 3's design: the app's standing choice (the same store the Scoreboard
  // Design screen edits), loaded once and preselected; changing it here updates
  // that same choice, so the two entry points never disagree.
  const [designId, setDesignId] = useState<string | null>(null);
  useEffect(() => {
    void loadDefaultDesign().then((v) => setDesignId(v ?? FALLBACK_DESIGN_ID));
  }, []);
  const pickDesign = (id: string) => {
    setDesignId(id);
    void saveDefaultDesign(id).catch(()=>Alert.alert('Design selected for this match only. Default could not be saved.'));
  };
  const [venue, setVenue] = useState('');
  const [day, setDay] = useState<number | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // Synchronous twin of creating: a fast double tap created two matches
  // (two ids, both upserting the teams) before disabled rendered.
  const creatingRef = useRef(false);
  const [done, setDone] = useState<StoredMatch | null>(null);
  const [copied, setCopied] = useState(false);

  const [pickerFor, setPickerFor] = useState<0 | 1 | null>(null);
  const [draftName, setDraftName] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  // The sheets' working state lives here and is set when a sheet opens, so the
  // sheets themselves stay purely controlled (no effects syncing state).
  const [calView, setCalView] = useState(() => {
    const d = new Date();
    return { y: d.getFullYear(), m: d.getMonth(), today: startOfDay(d.getTime()) };
  });
  const [tHour, setTHour] = useState(5);
  const [tMinute, setTMinute] = useState(30);
  const [tPm, setTPm] = useState(true);

  const openDate = () => {
    const d = day != null ? new Date(day) : new Date();
    setCalView({ y: d.getFullYear(), m: d.getMonth(), today: startOfDay(Date.now()) });
    setDateOpen(true);
  };
  const moveMonth = (delta: number) => {
    const d = new Date(calView.y, calView.m + delta, 1);
    setCalView((v) => ({ y: d.getFullYear(), m: d.getMonth(), today: v.today }));
  };
  const openTime = () => {
    if (time) {
      const [hRaw, mRaw] = time.split(':');
      const h = Number(hRaw);
      setTPm(h >= 12);
      setTHour(h % 12 === 0 ? 12 : h % 12);
      setTMinute(Number(mRaw) || 0);
    } else {
      setTHour(5);
      setTMinute(30);
      setTPm(true);
    }
    setTimeOpen(true);
  };

  const format = FORMATS[formatIdx] ?? FORMATS[1];
  // The one overs number the whole wizard (and then the engine) works from:
  // the scale's value when Custom is picked, the preset's otherwise.
  const overs = customOn ? customOvers : (format?.overs ?? 20);

  /** Set both slots, and — until he types a title himself — keep the title filled
      in as "Team A vs Team B" from the two names (FAISAL's request). */
  const applySlots = (next: [Slot, Slot]) => {
    setSlots(next);
    if (!titleEdited) {
      const a = next[0].name.trim();
      const b = next[1].name.trim();
      setTitle(a && b ? `${a} vs ${b}` : '');
    }
  };
  const setSlot = (i: 0 | 1, slot: Slot) => applySlots(i === 0 ? [slot, slots[1]] : [slots[0], slot]);

  const goFormat = () => {
    const a = slots[0].name.trim();
    const b = slots[1].name.trim();
    if (!a || !b) {
      setError('Select both teams first.');
      return;
    }
    if (a.toLowerCase() === b.toLowerCase()) {
      setError('The two teams need different names.');
      return;
    }
    if (!claimBack()) return;
    setError(null);
    setStep(1);
  };

  const create = async () => {
    if (creatingRef.current || !claimBack()) return;
    creatingRef.current = true;
    setCreating(true);
    try {
      const teams: [TeamSetup, TeamSetup] = [buildTeam(slots[0], 0), buildTeam(slots[1], 1)];
      const setup: MatchSetup = {
        id: newUid(),
        title: title.trim() || `${teams[0].name} vs ${teams[1].name}`,
        teams,
        overs,
        battingFirst: 0,
        rules: { ...DEFAULT_RULES },
      };
      const m = await createMatch(setup, {
        // The design from step 3 — which is the standing choice the Scoreboard
        // Design screen (Settings) edits; the first design if it never loaded.
        designId: designId ?? (await loadDefaultDesign()) ?? DESIGNS[0]?.id ?? 'stadium',
        teamColours: [slots[0].colour, slots[1].colour],
        public: true,
        ...(venue.trim() ? { venue: venue.trim() } : {}),
        ...(day != null ? { scheduledDay: day } : {}),
        ...(time ? { scheduledTime: time } : {}),
      });
      // A typed ground is remembered, so the next match can pick it from the list.
      if (venue.trim()) void rememberGround(venue);
      // Both teams live in My Teams afterwards, as the old setup did: a typed team
      // is added, a saved one keeps the players it was picked with. The CREATED
      // match's rosters are what is saved back — createMatch may have inherited
      // them from My Teams (a typed name matching a saved team), and the local
      // build's generated padding must never leak into a saved team.
      for (const i of [0, 1] as const) {
        await upsertTeam({
          name: teams[i].name,
          colour: slots[i].colour,
          logoUrl: slots[i].logoUrl || undefined,
          players: m.setup.teams[i].players.map((p) => p.name),
        }).catch(() => undefined);
      }
      setDone(m);
    } catch {
      // Issue 54: a failed create used to be silent — button came back,
      // no reason. Say it plainly; the draft stays for a retry.
      setError('Match nahi ban saka. Phone ki storage check karke dobara Create Match dabayen — aapki details mehfooz hain.');
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const hasDraft=!!(title||venue||day||time||draftName||slots.some(t=>t.name)||customOn||formatIdx!==1);
  const leaveDraft=()=>Alert.alert('Discard match draft?','Unsaved match details will be lost.',[
    {text:'Keep editing'},
    {text:'Discard',style:'destructive',onPress:()=>{markBack(); if(router.canGoBack())router.back();else router.replace('/');}},
  ]);
  const startingRef = useRef(false);
  // 49C: hardware back eats while creating/starting, else steps the
  // wizard back with the footer claim; the success view pops as usual.
  useBackLayer(() => {
    if (creatingRef.current || startingRef.current) return true;
    if(!done && step===0 && hasDraft){if(claimBack())leaveDraft();return true;}
    if (done || step === 0) return false;
    if (claimBack()) setStep(step - 1);
    return true;
  });
  // Poster / Create-team pushes claim once: both stayed tappable
  // through the closing sheet / success screen, so a double tap
  // pushed the screen twice.
  const claimNav = useOpenClaim();
  const copyBusyRef = useRef(false);
  const [starting, setStarting] = useState(false);
  const createAnother = () => {
    if (startingRef.current) return;
    setDone(null);
    setStep(0);
    setTitle('');
    setTitleEdited(false);
    setSlots([emptySlot(TEAM_COLOURS[0] ?? '#D62828'), emptySlot(TEAM_COLOURS[4] ?? '#118AB2')]);
    setFormatIdx(1);
    setCustomOn(false);
    setCustomOvers(15);
    setVenue('');
    setDay(null);
    setTime(null);
    setError(null);
    setCopied(false);
  };

  // Start Now is a plain WizardButton: a double tap started/replaced
  // twice, and Create Another / Poster tapped while the start was in
  // flight still got hijacked by its router.replace landing after.
  // One synchronous claim, checked by all three success actions.
  const startNow = async () => {
    if (!done || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    try {
      await startMatch(done.setup.id);
      // A fresh match has no toss yet: the toss comes first, then the scoring.
      markBack(); // 35C: replace fallthrough to Back underneath
      router.replace(tossPending(done.setup, done.startedAt, done.events.length) ? `/toss/${done.setup.id}` : `/match/${done.setup.id}`);
    } catch {
      Alert.alert('Match start nahi ho saka', 'Dobara Start Now dabayen.');
      // Released only on failure: on success this screen is replaced,
      // and freeing the claim first let a last tap start it again.
      startingRef.current = false;
      setStarting(false);
    }
  };

  const copyCode = async () => {
    // One share/copy at a time, and not while Start Now is replacing
    // this screen: a double tap opened two share sheets.
    if (!done || copyBusyRef.current || startingRef.current) return;
    copyBusyRef.current = true;
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(done.liveCode);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } else {
        await Share.share({ message: `${done.setup.title} — match code ${done.liveCode}` });
      }
    } catch {
      // The code stays on screen to be read out; nothing else to do.
    } finally {
      copyBusyRef.current = false;
    }
  };

  return (
    <Screen scroll={false}>
      <View style={{ flex: 1 }}>

        {done ? (
          <SuccessView
            c={c}
            m={done}
            formatLabel={formatLabel(overs)}
            copied={copied}
            starting={starting}
            onCopy={() => void copyCode()}
            onPoster={() => { if (!startingRef.current && claimNav()) router.push(`/poster/${done.setup.id}?kind=upcoming`); }}
            onCreateAnother={createAnother}
            onStartNow={() => void startNow()}
          />
        ) : (
          <>
            {/* Back + title, like the design: the title centred on the row. */}
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space(4), marginBottom: space(2) }}>
              <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={creating} onPress={() => { if (creatingRef.current || !claimBack()) return; if (step > 0) setStep(step - 1); else if (hasDraft) leaveDraft(); else if (router.canGoBack()) router.back(); else router.replace('/'); }} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="arrow-back" size={24} color={c.text} />
              </Pressable>
              <Text style={{ flex: 1, textAlign: 'center', color: c.text, fontSize: 21, fontWeight: '800' }}>Create New Match</Text>
              <View style={{ width: 38 }} />
            </View>

            <Stepper step={step} />

            <View style={{ flex: 1, marginTop: space(3) }}>
              {step === 0 ? (
                <StepDetails
                  c={c}
                  title={title}
                  onTitle={(v) => {
                    setTitle(v);
                    setTitleEdited(true);
                    if (error) setError(null);
                  }}
                  slots={slots}
                  error={error}
                  onPickSlot={(i) => {
                    setDraftName('');
                    setPickerFor(i);
                  }}
                  onSwap={() => {
                    applySlots([slots[1], slots[0]]);
                    if (error) setError(null);
                  }}
                />
              ) : step === 1 ? (
                <StepFormat
                  c={c}
                  formatIdx={formatIdx}
                  onFormat={(i) => {
                    setFormatIdx(i);
                    setCustomOn(false);
                  }}
                  customOn={customOn}
                  customOvers={customOvers}
                  onCustom={() => setCustomOn(true)}
                  onCustomOvers={setCustomOvers}
                />
              ) : step === 3 ? (
                <StepSchedule
                  disabled={creating}
                  c={c}
                  venue={venue}
                  onVenue={setVenue}
                  grounds={grounds}
                  day={day}
                  time={time}
                  onOpenDate={openDate}
                  onOpenTime={openTime}
                />
              ) : designId ? (
                <DesignPicker
                  designId={designId}
                  onChange={pickDesign}
                  names={[slots[0].name.trim() || 'Team A', slots[1].name.trim() || 'Team B']}
                  shorts={[shortName(slots[0].name.trim() || 'Team A'), shortName(slots[1].name.trim() || 'Team B')]}
                  colours={[slots[0].colour, slots[1].colour]}
                />
              ) : (
                <View style={{ flex: 1 }} />
              )}
            </View>

            {error && step > 0 ? (
              <Text accessibilityLiveRegion="polite" style={{ color: c.danger, fontSize: 13, fontWeight: '700', marginBottom: space(2) }}>{error}</Text>
            ) : null}
            {/* Footer: Back + Next / Create Match — red primary, white Back. */}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {step > 0 ? <WizardButton title="Back" disabled={creating} icon={<Ionicons name="chevron-back" size={18} color={c.text} />} onPress={() => { if (!creatingRef.current && claimBack()) setStep(step - 1); }} style={{ flex: 1 }} /> : null}
              {step === 0 ? (
                <WizardButton title="Next" primary iconAfter={<Ionicons name="chevron-forward" size={18} color="#FFF" />} onPress={goFormat} style={{ flex: 1 }} />
              ) : step === 1 || step === 2 ? (
                <WizardButton title="Next" primary iconAfter={<Ionicons name="chevron-forward" size={18} color="#FFF" />} onPress={() => { if (!creatingRef.current && claimBack()) setStep(step + 1); }} style={{ flex: 2 }} />
              ) : (
                <WizardButton title={creating ? 'Creating…' : 'Create Match'} primary disabled={creating} onPress={() => void create()} style={{ flex: 2 }} />
              )}
            </View>
          </>
        )}
      </View>

      <TeamPickerSheet
        visible={pickerFor !== null}
        slotLabel={pickerFor === 1 ? 'Team 2' : 'Team 1'}
        teams={savedTeams}
        selectedName={pickerFor !== null ? slots[pickerFor].name : ''}
        otherName={pickerFor !== null ? slots[pickerFor === 0 ? 1 : 0].name : ''}
        draftName={draftName}
        onDraftName={setDraftName}
        onClose={() => setPickerFor(null)}
        onPick={(t) => {
          if (pickerFor === null) return;
          setSlot(pickerFor, { name: t.name, logoUrl: t.logoUrl ?? '', colour: t.colour, players: t.players });
          if (error) setError(null);
          markBack(); setPickerFor(null);
        }}
        onUseTyped={() => {
          if (pickerFor === null) return;
          const cur = slots[pickerFor];
          setSlot(pickerFor, { ...cur, name: draftName.trim(), logoUrl: '', players: [] });
          if (error) setError(null);
          markBack(); setPickerFor(null);
        }}
        onCreateTeam={() => {
          if (!claimNav()) return;
          setPickerFor(null);
          router.push('/teams/new');
        }}
      />

      <DateSheet
        visible={dateOpen}
        value={day}
        view={calView}
        onMove={moveMonth}
        onClose={() => setDateOpen(false)}
        onPick={(ms) => {
          setDay(ms);
          markBack(); setDateOpen(false);
        }}
        onClear={() => {
          setDay(null);
          markBack(); setDateOpen(false);
        }}
      />
      <TimeSheet
        visible={timeOpen}
        hasValue={time != null}
        hour={tHour}
        minute={tMinute}
        pm={tPm}
        onHour={setTHour}
        onMinute={setTMinute}
        onPm={setTPm}
        onClose={() => setTimeOpen(false)}
        onPick={(t) => {
          setTime(t);
          markBack(); setTimeOpen(false);
        }}
        onClear={() => {
          setTime(null);
          markBack(); setTimeOpen(false);
        }}
      />
    </Screen>
  );
}

/** The numbered step header: done steps get a red tick, the current one is red and underlined. */
function Stepper({ step }: { step: number }) {
  const c = useColors();
  const n = STEP_LABELS.length;
  const segment = (i: number) => (
    <View
      key={i}
      style={{ position: 'absolute', top: 14, left: `${(((i + 0.5) / n) * 100).toFixed(2)}%` as `${number}%`, width: `${(100 / n).toFixed(2)}%` as `${number}%`, height: 2, backgroundColor: step > i ? c.primary : c.line }}
    />
  );
  return (
    <View>
      {STEP_LABELS.slice(0, -1).map((_, i) => segment(i))}
      <View style={{ flexDirection: 'row' }}>
        {STEP_LABELS.map((label, i) => {
          const doneStep = i < step;
          const current = i === step;
          return (
            <View key={label} style={{ flex: 1, alignItems: 'center' }}>
              <View
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: doneStep || current ? c.primary : c.surface2,
                  borderWidth: doneStep || current ? 0 : 1,
                  borderColor: c.line,
                }}
              >
                {doneStep ? <Ionicons name="checkmark" size={16} color="#FFF" /> : <Text style={{ color: current ? '#FFF' : c.muted, fontWeight: '800', fontSize: 13 }}>{String(i + 1)}</Text>}
              </View>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ marginTop: 5, fontSize: n > 3 ? 11 : 12.5, fontWeight: current ? '800' : '600', color: current ? c.primary : c.text }}>
                {label}
              </Text>
              <View style={{ marginTop: 3, height: 3, width: 44, borderRadius: 2, backgroundColor: current ? c.primary : 'transparent' }} />
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** A footer button in the design's shape: red pill (gradient) or white pill. */
function WizardButton({
  title,
  primary,
  disabled,
  onPress,
  icon,
  iconAfter,
  style,
}: {
  title: string;
  primary?: boolean;
  disabled?: boolean;
  onPress: () => void;
  icon?: ReactNode;
  iconAfter?: ReactNode;
  style?: { flex: number };
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: 52,
          borderRadius: radius.pill,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingHorizontal: space(4),
          backgroundColor: primary ? c.primary : c.surface,
          borderWidth: primary ? 0 : 1,
          borderColor: c.line,
          opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
          shadowColor: '#000',
          shadowOpacity: primary ? 0.16 : 0.08,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 4 },
          elevation: primary ? 4 : 2,
        },
        style,
      ]}
    >
      {primary ? <LinearGradient pointerEvents="none" colors={[c.primaryTop, c.primaryBottom]} style={[StyleSheet.absoluteFill, { borderRadius: radius.pill }]} /> : null}
      {icon}
      <Text style={{ color: primary ? c.onPrimary : c.text, fontSize: 15.5, fontWeight: '800' }}>{title}</Text>
      {iconAfter}
    </Pressable>
  );
}

/** Step 1 — Match Details: the title and the two teams, face to face like the design. */
function StepDetails({
  c,
  title,
  onTitle,
  slots,
  error,
  onPickSlot,
  onSwap,
}: {
  c: Colors;
  title: string;
  onTitle: (v: string) => void;
  slots: [Slot, Slot];
  error: string | null;
  onPickSlot: (i: 0 | 1) => void;
  onSwap: () => void;
}) {
  return (
    <View style={{ gap: space(3) }}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: space(3) }}>
        <Ionicons name="trophy" size={24} color="#D9A400" />
        <Text style={{ fontSize: 17, fontWeight: '800', color: c.text }}>Create New Match</Text>
      </Card>

      <View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
          <Ionicons name="pencil" size={14} color={NAVY} />
          <Text style={{ fontSize: 13, fontWeight: '700', color: c.text }}>Match Title</Text>
          <Text style={{ fontSize: 12, color: c.muted }}>(optional)</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.lg, paddingHorizontal: 12 }}>
          <TextInput placeholder="Enter match title..." placeholderTextColor={c.muted} value={title} onChangeText={onTitle} maxLength={60} style={{ flex: 1, paddingVertical: 12, color: c.text, fontSize: 15 }} />
        </View>
      </View>

      <View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <Ionicons name="people" size={15} color={NAVY} />
          <Text style={{ fontSize: 13, fontWeight: '700', color: c.text }}>Select Teams</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 8 }}>
          <SlotCard c={c} slot={slots[0]} label="Team 1" error={!!error && !slots[0].name.trim()} onPress={() => onPickSlot(0)} />
          <View style={{ alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Text style={{ fontSize: 15, fontWeight: '900', color: c.muted }}>VS</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Swap teams" onPress={onSwap} style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: c.line, backgroundColor: pressed ? c.surface2 : c.surface, alignItems: 'center', justifyContent: 'center' })}>
              <Ionicons name="swap-horizontal" size={16} color={c.text} />
            </Pressable>
          </View>
          <SlotCard c={c} slot={slots[1]} label="Team 2" error={!!error && !slots[1].name.trim()} onPress={() => onPickSlot(1)} />
        </View>
        {error ? (
          <Text style={{ color: c.danger, fontSize: 12.5, marginTop: 6 }}>{error}</Text>
        ) : (
          <Text style={{ color: c.muted, fontSize: 12, marginTop: 6 }}>Teams come from My Teams — or type a new name in the picker and it is saved there.</Text>
        )}
      </View>
    </View>
  );
}

/** One side of the VS row: the team's badge and name, or an invitation to pick. */
function SlotCard({ c, slot, label, error, onPress }: { c: Colors; slot: Slot; label: string; error: boolean; onPress: () => void }) {
  const picked = !!slot.name.trim();
  const src = logoImageSource(slot.logoUrl);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={picked ? `${label}: ${slot.name}. Tap to change` : `Select ${label}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        alignItems: 'center',
        gap: 6,
        paddingVertical: space(3),
        paddingHorizontal: space(2),
        borderRadius: radius.lg,
        borderWidth: 1.5,
        borderStyle: picked ? 'solid' : 'dashed',
        borderColor: error ? c.danger : picked ? c.line : c.muted,
        backgroundColor: pressed ? c.surface2 : c.surface,
      })}
    >
      <View style={{ width: 54, height: 54, borderRadius: 27, overflow: 'hidden', backgroundColor: picked ? slot.colour : c.surface2, alignItems: 'center', justifyContent: 'center' }}>
        {src ? (
          <Image source={src} style={{ width: '100%', height: '100%' }} cachePolicy="memory-disk" contentFit="cover" />
        ) : picked ? (
          <Text style={{ color: readableOn(slot.colour), fontWeight: '900', fontSize: 17 }}>{shortName(slot.name)}</Text>
        ) : (
          <Ionicons name="shield-outline" size={26} color={c.muted} />
        )}
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ fontSize: 14, fontWeight: '800', color: picked ? c.text : c.muted, maxWidth: '100%' }}>
        {picked ? slot.name : 'Select Team'}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
        <Text style={{ fontSize: 11.5, color: c.muted }}>{picked ? (slot.players.length ? `${String(slot.players.length)} players` : 'New team') : label}</Text>
        <Ionicons name="chevron-down" size={13} color={c.muted} />
      </View>
    </Pressable>
  );
}

/** The team picker: saved teams from My Teams, a typed new name, or off to create one. */
function TeamPickerSheet({
  visible,
  slotLabel,
  teams,
  selectedName,
  otherName,
  draftName,
  onDraftName,
  onClose,
  onPick,
  onUseTyped,
  onCreateTeam,
}: {
  visible: boolean;
  slotLabel: string;
  teams: StoredTeam[];
  selectedName: string;
  otherName: string;
  draftName: string;
  onDraftName: (v: string) => void;
  onClose: () => void;
  onPick: (t: StoredTeam) => void;
  onUseTyped: () => void;
  onCreateTeam: () => void;
}) {
  const c = useColors();
  const typed = draftName.trim();
  const typedClash = !!typed && typed.toLowerCase() === otherName.trim().toLowerCase();
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={{ gap: space(3) }}>
        <Text style={{ fontWeight: '800', fontSize: 18, color: c.text }}>{`Choose ${slotLabel}`}</Text>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: typedClash ? c.danger : c.line, backgroundColor: c.surface, borderRadius: radius.lg, paddingHorizontal: 12 }}>
            <Ionicons name="pencil" size={15} color={c.muted} />
            <TextInput placeholder="Or type a new team name..." placeholderTextColor={c.muted} value={draftName} onChangeText={onDraftName} maxLength={40} style={{ flex: 1, paddingVertical: 11, color: c.text, fontSize: 14.5 }} />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Use typed team name"
            disabled={!typed || typedClash}
            onPress={onUseTyped}
            style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 12, borderRadius: radius.lg, backgroundColor: c.primary, opacity: !typed || typedClash ? 0.4 : pressed ? 0.85 : 1 })}
          >
            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 14 }}>Use</Text>
          </Pressable>
        </View>
        {typedClash ? <Text style={{ color: c.danger, fontSize: 12.5 }}>{otherName} is already the other team.</Text> : null}

        {teams.length ? (
          <ScrollView style={{ maxHeight: 264 }} keyboardShouldPersistTaps="handled">
            <View style={{ gap: 8 }}>
              {teams.map((t) => {
                const on = selectedName.trim().toLowerCase() === t.name.toLowerCase();
                const clash = t.name.toLowerCase() === otherName.trim().toLowerCase() && otherName.trim() !== '';
                const src = logoImageSource(t.logoUrl);
                return (
                  <Pressable
                    key={t.id}
                    accessibilityRole="button"
                    accessibilityLabel={clash ? `${t.name}, already the other team` : `Use saved team ${t.name}`}
                    accessibilityState={{ selected: on, disabled: clash }}
                    disabled={clash}
                    onPress={() => onPick(t)}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                      borderRadius: radius.lg,
                      borderWidth: 1,
                      borderColor: on ? c.primary : c.line,
                      backgroundColor: on ? c.primarySoft : pressed ? c.surface2 : c.surface,
                      opacity: clash ? 0.45 : 1,
                    })}
                  >
                    <View style={{ width: 36, height: 36, borderRadius: 18, overflow: 'hidden', backgroundColor: t.colour, alignItems: 'center', justifyContent: 'center' }}>
                      {src ? (
                        <Image source={src} style={{ width: '100%', height: '100%' }} cachePolicy="memory-disk" contentFit="cover" />
                      ) : (
                        <Text style={{ color: readableOn(t.colour), fontWeight: '800', fontSize: 12 }}>{shortName(t.name)}</Text>
                      )}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text }} numberOfLines={1}>
                        {t.name}
                      </Text>
                      <Text style={{ fontSize: 12, color: c.muted }}>{clash ? 'Already the other team' : `${String(t.players.length)} players`}</Text>
                    </View>
                    {on ? <Ionicons name="checkmark-circle" size={20} color={c.primary} /> : null}
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        ) : (
          <Text style={{ color: c.muted, fontSize: 13 }}>No saved teams yet — type a name above, or create a team with its players and logo.</Text>
        )}

        <Pressable accessibilityRole="button" accessibilityLabel="Create a new team instead" onPress={onCreateTeam} style={{ alignSelf: 'center', padding: 6 }}>
          <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>+ Create a new team instead</Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

/** Step 2 — Format: one tap picks the overs; Custom (last) opens the overs
    scale for any number in between. Test is parked (FAISAL's ruling). */
function StepFormat({
  c,
  formatIdx,
  onFormat,
  customOn,
  customOvers,
  onCustom,
  onCustomOvers,
}: {
  c: Colors;
  formatIdx: number;
  onFormat: (i: number) => void;
  customOn: boolean;
  customOvers: number;
  onCustom: () => void;
  onCustomOvers: (overs: number) => void;
}) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const [scaleDragging, setScaleDragging] = useState(false);
  useEffect(() => {
    if (customOn) {
      const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [customOn]);
  const row = (on: boolean) =>
    ({
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: on ? c.primarySoft : c.surface,
      borderWidth: 1,
      borderColor: on ? c.primary : c.line,
      borderRadius: radius.lg,
      paddingHorizontal: 14,
      paddingVertical: 12,
    }) as const;
  const radio = (on: boolean) => (
    <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: on ? c.primary : c.line, alignItems: 'center', justifyContent: 'center' }}>
      {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.primary }} /> : null}
    </View>
  );
  return (
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1 }}
      contentContainerStyle={{ gap: space(3), paddingBottom: space(3) }}
      scrollEnabled={!scaleDragging}
      showsVerticalScrollIndicator={false}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Ionicons name="baseball" size={26} color={NAVY} />
        <View>
          <Text style={{ fontSize: 17, fontWeight: '800', color: c.text }}>Match Format</Text>
          <Text style={{ fontSize: 12.5, color: c.muted }}>How long is the match?</Text>
        </View>
      </View>
      <View style={{ gap: 8 }}>
        {FORMATS.map((f, i) => {
          const on = !customOn && i === formatIdx;
          return (
            <Pressable
              key={f.key}
              accessibilityRole="radio"
              accessibilityLabel={`${f.label}, ${f.sub}`}
              accessibilityState={{ selected: on }}
              onPress={() => onFormat(i)}
              style={({ pressed }) => ({ ...row(on), opacity: pressed ? 0.85 : 1 })}
            >
              {radio(on)}
              <Text style={{ flex: 1, fontSize: 16, fontWeight: on ? '800' : '700', color: c.text }}>{f.label}</Text>
              <Text style={{ fontSize: 13, color: c.muted }}>{f.sub}</Text>
            </Pressable>
          );
        })}
        {/* Custom goes LAST (FAISAL): any overs, picked on the scale below. */}
        <Pressable
          accessibilityRole="radio"
          accessibilityLabel={`Custom, ${String(customOvers)} overs a side`}
          accessibilityState={{ selected: customOn }}
          onPress={onCustom}
          style={({ pressed }) => ({ ...row(customOn), opacity: pressed ? 0.85 : 1 })}
        >
          {radio(customOn)}
          <Text style={{ flex: 1, fontSize: 16, fontWeight: customOn ? '800' : '700', color: c.text }}>Custom</Text>
          <Text style={{ fontSize: 13, color: c.muted }}>{customOn ? `${String(customOvers)} overs a side` : 'Any overs — you pick'}</Text>
        </Pressable>
      </View>
      {customOn ? <OversScale value={customOvers} onChange={onCustomOvers} onDragChange={setScaleDragging} /> : null}
      <Text style={{ color: c.muted, fontSize: 12.5, textAlign: 'center' }}>Test matches are not in the app yet — they will come as their own format.</Text>
    </ScrollView>
  );
}

/** Step 4 — Ground & Time: everything optional; a future date parks the match in Future Events. */
function StepSchedule({
  disabled,
  c,
  venue,
  onVenue,
  grounds,
  day,
  time,
  onOpenDate,
  onOpenTime,
}: {
  disabled?: boolean;
  c: Colors;
  venue: string;
  onVenue: (v: string) => void;
  /** Grounds saved from earlier matches — one tap fills the field. */
  grounds: string[];
  day: number | null;
  time: string | null;
  onOpenDate: () => void;
  onOpenTime: () => void;
}) {
  const row = (icon: keyof typeof Ionicons.glyphMap, label: string, value: string, set: boolean, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: pressed ? c.surface2 : c.surface,
        borderWidth: 1,
        borderColor: c.line,
        borderRadius: radius.lg,
        paddingHorizontal: 14,
        paddingVertical: 13,
      })}
    >
      <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#E8EEF7', alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={19} color={NAVY} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14.5, fontWeight: '700', color: c.text }}>{label}</Text>
        <Text style={{ fontSize: 13, color: set ? c.text : c.muted }}>{value}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={c.muted} />
    </Pressable>
  );

  const [groundsOpen, setGroundsOpen] = useState(false);

  return (
    <View style={{ gap: space(3) }}>
      <View>
        {row('location', 'Ground Name', venue.trim() ? venue : 'Select ground', !!venue.trim(), () => setGroundsOpen(true))}
        <Text style={{ color: c.muted, fontSize: 12, marginTop: 8 }}>Pick a saved ground, or type a new one — a new ground is saved for next time.</Text>
      </View>
      <GroundsSheet key={String(groundsOpen)} visible={groundsOpen} grounds={grounds} value={venue} onClose={() => setGroundsOpen(false)} onPick={(g) => { onVenue(g); markBack(); setGroundsOpen(false); }} />

      {row('calendar', 'Match Date', day != null ? dayText(day) : 'Select date', day != null, onOpenDate)}
      {row('time', 'Match Time', time ? time12(time) : 'Select time', time != null, onOpenTime)}

      <View style={{ flexDirection: 'row', gap: 10, backgroundColor: '#E8EEF7', borderRadius: radius.lg, padding: space(3) }}>
        <Ionicons name="calendar-outline" size={22} color={NAVY} />
        <Text style={{ flex: 1, fontSize: 12.5, color: c.text, lineHeight: 18 }}>
          All optional. Leave them empty to play right away — or pick a future date and the match waits in Future Events until you start it. Starting it makes it live with that day&apos;s date.
        </Text>
      </View>
    </View>
  );
}

/**
 * Saved grounds in a sheet, however many there are: a search box on top (typing a
 * name that is not saved offers it as a new ground — it is remembered on creation,
 * exactly as typing in the old field was), the saved grounds as one clean list
 * under it. Replaces the wrapping chips under the field, which became a wall of
 * pills once a phone had a dozen grounds saved.
 */
function GroundsSheet({
  visible,
  grounds,
  value,
  onClose,
  onPick,
}: {
  visible: boolean;
  grounds: string[];
  value: string;
  onClose: () => void;
  onPick: (g: string) => void;
}) {
  const c = useColors();
  // The parent remounts this sheet on every open (key change), so the query
  // starts empty each time without an effect.
  const [query, setQuery] = useState('');
  const typed = query.trim().replace(/\s+/g, ' ');
  const shown = typed ? grounds.filter((g) => g.toLowerCase().includes(typed.toLowerCase())) : grounds;
  const exact = !!typed && grounds.some((g) => g.toLowerCase() === typed.toLowerCase());
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={{ gap: space(3) }}>
        <Text style={{ fontWeight: '800', fontSize: 18, color: c.text }}>Choose ground</Text>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.lg, paddingHorizontal: 12 }}>
            <Ionicons name="search" size={15} color={c.muted} />
            <TextInput placeholder="Search, or type a new ground..." placeholderTextColor={c.muted} value={query} onChangeText={setQuery} maxLength={60} style={{ flex: 1, paddingVertical: 11, color: c.text, fontSize: 14.5 }} />
          </View>
          {typed && !exact ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Use new ground ${typed}`}
              onPress={() => onPick(typed)}
              style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 12, borderRadius: radius.lg, backgroundColor: c.primary, opacity: pressed ? 0.85 : 1 })}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 14 }}>Use</Text>
            </Pressable>
          ) : null}
        </View>

        {shown.length ? (
          <ScrollView style={{ maxHeight: 264 }} keyboardShouldPersistTaps="handled">
            <View style={{ gap: 8 }}>
              {shown.map((g) => {
                const on = value.trim().toLowerCase() === g.toLowerCase();
                return (
                  <Pressable
                    key={g}
                    accessibilityRole="button"
                    accessibilityLabel={`Ground ${g}`}
                    accessibilityState={{ selected: on }}
                    onPress={() => onPick(g)}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: radius.lg,
                      borderWidth: 1,
                      borderColor: on ? c.primary : c.line,
                      backgroundColor: on ? c.primarySoft : pressed ? c.surface2 : c.surface,
                    })}
                  >
                    <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#E8EEF7', alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="location" size={17} color={NAVY} />
                    </View>
                    <Text style={{ flex: 1, fontSize: 14.5, fontWeight: '700', color: c.text }} numberOfLines={1}>
                      {g}
                    </Text>
                    {on ? <Ionicons name="checkmark-circle" size={20} color={c.primary} /> : null}
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        ) : (
          <Text style={{ color: c.muted, fontSize: 13 }}>{typed ? `No saved ground matches “${typed}” — tap Use to add it as a new ground.` : 'No saved grounds yet — type a name above to use a new one.'}</Text>
        )}
      </View>
    </BottomSheet>
  );
}

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** A one-month calendar in a sheet: tap a day to pick it. Past days cannot be picked. */
function DateSheet({
  visible,
  value,
  view,
  onMove,
  onClose,
  onPick,
  onClear,
}: {
  visible: boolean;
  value: number | null;
  view: { y: number; m: number; today: number };
  onMove: (delta: number) => void;
  onClose: () => void;
  onPick: (ms: number) => void;
  onClear: () => void;
}) {
  const c = useColors();
  const today = view.today;
  const first = new Date(view.y, view.m, 1);
  const offset = (first.getDay() + 6) % 7; // Monday-first
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array<null>(offset).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7 !== 0) cells.push(null);
  const canPrev = view.y > new Date().getFullYear() || (view.y === new Date().getFullYear() && view.m > new Date().getMonth());
  const move = onMove;

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={{ gap: space(3) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous month" disabled={!canPrev} onPress={() => move(-1)} hitSlop={8} style={{ padding: 4, opacity: canPrev ? 1 : 0.3 }}>
            <Ionicons name="chevron-back" size={22} color={c.text} />
          </Pressable>
          <Text style={{ flex: 1, textAlign: 'center', fontWeight: '800', fontSize: 16.5, color: c.text }}>{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => move(1)} hitSlop={8} style={{ padding: 4 }}>
            <Ionicons name="chevron-forward" size={22} color={c.text} />
          </Pressable>
        </View>

        <View style={{ flexDirection: 'row' }}>
          {WEEKDAYS.map((w, i) => (
            <Text key={i} style={{ flex: 1, textAlign: 'center', fontSize: 11.5, fontWeight: '700', color: c.muted }}>
              {w}
            </Text>
          ))}
        </View>
        {Array.from({ length: cells.length / 7 }, (_, r) => (
          <View key={r} style={{ flexDirection: 'row' }}>
            {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
              if (d === null) return <View key={i} style={{ flex: 1, height: 40 }} />;
              const ms = new Date(view.y, view.m, d).getTime();
              const selected = value === ms;
              const past = ms < today;
              return (
                <Pressable
                  key={i}
                  accessibilityRole="button"
                  accessibilityLabel={`${String(d)} ${first.toLocaleDateString(undefined, { month: 'long' })}`}
                  accessibilityState={{ selected, disabled: past }}
                  disabled={past}
                  onPress={() => onPick(ms)}
                  style={{ flex: 1, height: 40, alignItems: 'center', justifyContent: 'center' }}
                >
                  <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? c.primary : 'transparent', borderWidth: ms === today && !selected ? 1.5 : 0, borderColor: c.primary }}>
                    <Text style={{ fontSize: 14, fontWeight: selected ? '800' : '600', color: selected ? '#FFF' : past ? c.line : c.text }}>{String(d)}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}

        {value != null ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear date" onPress={onClear} style={{ alignSelf: 'center', padding: 4 }}>
            <Text style={{ color: c.danger, fontWeight: '700', fontSize: 13.5 }}>Clear date</Text>
          </Pressable>
        ) : null}
      </View>
    </BottomSheet>
  );
}

/** A simple time picker in a sheet: hour chips, quarter-hour minutes, AM/PM. */
function TimeSheet({
  visible,
  hasValue,
  hour,
  minute,
  pm,
  onHour,
  onMinute,
  onPm,
  onClose,
  onPick,
  onClear,
}: {
  visible: boolean;
  hasValue: boolean;
  hour: number;
  minute: number;
  pm: boolean;
  onHour: (h: number) => void;
  onMinute: (m: number) => void;
  onPm: (pm: boolean) => void;
  onClose: () => void;
  onPick: (t: string) => void;
  onClear: () => void;
}) {
  const c = useColors();
  const setHour = onHour;
  const setMinute = onMinute;
  const setPm = onPm;

  const chip = (label: string, on: boolean, onPress: () => void, flex = 1) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => ({ flex, alignItems: 'center', paddingVertical: 9, borderRadius: radius.md, backgroundColor: on ? c.primary : pressed ? c.surface2 : c.surface, borderWidth: 1, borderColor: on ? c.primary : c.line })}
    >
      <Text style={{ fontSize: 14, fontWeight: '800', color: on ? '#FFF' : c.text }}>{label}</Text>
    </Pressable>
  );

  const confirm = () => {
    const h24 = pm ? (hour % 12) + 12 : hour % 12;
    onPick(`${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={{ gap: space(3) }}>
        <Text style={{ fontWeight: '800', fontSize: 18, color: c.text, textAlign: 'center' }}>
          {`${String(hour)}:${String(minute).padStart(2, '0')} ${pm ? 'PM' : 'AM'}`}
        </Text>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[1, 2, 3, 4, 5, 6].map((h) => chip(String(h), hour === h, () => setHour(h)))}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[7, 8, 9, 10, 11, 12].map((h) => chip(String(h), hour === h, () => setHour(h)))}
          </View>
        </View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}><Text style={{color:c.text}}>Exact minute</Text>{chip('−1',false,()=>setMinute((minute+59)%60))}{chip('+1',false,()=>setMinute((minute+1)%60))}</View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[0, 15, 30, 45].map((m) => chip(`:${String(m).padStart(2, '0')}`, minute === m, () => setMinute(m)))}
          <View style={{ flex: 2, flexDirection: 'row', gap: 8 }}>
            {chip('AM', !pm, () => setPm(false))}
            {chip('PM', pm, () => setPm(true))}
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          {hasValue ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear time" onPress={onClear} style={{ padding: 8 }}>
              <Text style={{ color: c.danger, fontWeight: '700', fontSize: 13.5 }}>Clear</Text>
            </Pressable>
          ) : null}
          <WizardButton title="Set Time" primary onPress={confirm} style={{ flex: 1 }} />
        </View>
      </View>
    </BottomSheet>
  );
}

/**
 * The success screen (FAISAL's design, at the app's 390dp width): green tick,
 * both teams face to face, the format / venue / date / time, and the REAL match
 * code with copy + QR. Buttons as he ruled: Create Another on the LEFT in white,
 * Start Now on the RIGHT in red.
 */
function SuccessView({
  c,
  m,
  formatLabel,
  copied,
  starting,
  onCopy,
  onPoster,
  onCreateAnother,
  onStartNow,
}: {
  c: Colors;
  m: StoredMatch;
  formatLabel: string;
  copied: boolean;
  starting: boolean;
  onCopy: () => void;
  onPoster: () => void;
  onCreateAnother: () => void;
  onStartNow: () => void;
}) {
  const teamBlock = (i: 0 | 1) => {
    const t = m.setup.teams[i];
    const colour = m.teamColours[i];
    const src = logoImageSource(t.logoUrl);
    return (
      <View style={{ flex: 1, alignItems: 'center', gap: 6 }}>
        <View style={{ width: 60, height: 60, borderRadius: 30, overflow: 'hidden', backgroundColor: colour, alignItems: 'center', justifyContent: 'center' }}>
          {src ? (
            <Image source={src} style={{ width: '100%', height: '100%' }} cachePolicy="memory-disk" contentFit="cover" />
          ) : (
            <Text style={{ color: readableOn(colour), fontWeight: '900', fontSize: 18 }}>{t.short}</Text>
          )}
        </View>
        <Text numberOfLines={2} style={{ fontSize: 13.5, fontWeight: '700', color: c.text, textAlign: 'center' }}>
          {t.name}
        </Text>
      </View>
    );
  };

  const infoRow = (icon: keyof typeof Ionicons.glyphMap, label: string, value: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Ionicons name={icon} size={17} color="#D9A400" />
      <Text style={{ width: 58, fontSize: 13.5, fontWeight: '700', color: c.text }}>{label}</Text>
      <Text style={{ fontSize: 13.5, color: c.muted }}>:</Text>
      <Text style={{ flex: 1, fontSize: 13.5, fontWeight: '600', color: c.text }} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );

  return (
    <View style={{ flex: 1, marginTop: space(4) }}>
      <View style={{ alignItems: 'center' }}>
        <View style={{ width: 74, height: 74, borderRadius: 37, backgroundColor: '#22A447', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 5 }}>
          <Ionicons name="checkmark" size={42} color="#FFF" />
        </View>
        <Text style={{ marginTop: space(3), fontSize: 26, fontWeight: '900', color: NAVY, textAlign: 'center', lineHeight: 32 }}>
          Match Created{'\n'}Successfully!
        </Text>
        <Text style={{ marginTop: 4, fontSize: 13.5, color: c.muted }}>Your match is ready to start.</Text>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: space(4), paddingHorizontal: space(2) }}>
        {teamBlock(0)}
        <Text style={{ fontSize: 15, fontWeight: '900', color: c.muted, marginTop: 20 }}>VS</Text>
        {teamBlock(1)}
      </View>

      <View style={{ gap: 9, marginTop: space(4), paddingHorizontal: space(2) }}>
        {infoRow('trophy', 'Format', `${formatLabel} · ${String(m.setup.overs)} overs`)}
        {infoRow('location', 'Ground', m.venue ?? 'Not set')}
        {infoRow('calendar', 'Date', m.scheduledDay != null ? dayText(m.scheduledDay) : 'Today')}
        {infoRow('time', 'Time', m.scheduledTime ? time12(m.scheduledTime) : 'Not set')}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), marginTop: space(4), backgroundColor: c.surface2, borderRadius: radius.lg, padding: space(3) }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 12, color: c.muted, fontWeight: '600' }}>Match Code</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontSize: 23, fontWeight: '900', color: NAVY, letterSpacing: 2 }}>{m.liveCode}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={copied ? 'Code copied' : 'Copy match code'} disabled={starting} onPress={onCopy} hitSlop={8} style={({ pressed }) => ({ width: 30, height: 30, borderRadius: 15, backgroundColor: pressed ? c.line : c.surface, alignItems: 'center', justifyContent: 'center' })}>
              <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={16} color={copied ? '#22A447' : c.text} />
            </Pressable>
          </View>
          <Text style={{ fontSize: 11.5, color: c.muted }}>{copied ? 'Copied — send it to your scorer.' : 'Share it, or let them scan the QR.'}</Text>
        </View>
        <QrCode value={liveUrl(m.liveCode)} size={92} />
      </View>

      <View style={{ flex: 1 }} />

      {/* The poster for this match: the face-off with the code + QR, ready to download or share. */}
      <View style={{ marginBottom: 10 }}>
        <WizardButton title="Match Poster" disabled={starting} icon={<Ionicons name="image" size={18} color={c.text} />} onPress={onPoster} />
      </View>

      {/* FAISAL's ruling: Start Now on the RIGHT, highlighted; Create Another on the LEFT, plain. */}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <WizardButton title="Create Another" disabled={starting} onPress={onCreateAnother} style={{ flex: 1 }} />
        <WizardButton title={starting ? 'Starting…' : 'Start Now'} disabled={starting} primary iconAfter={<Ionicons name="chevron-forward" size={18} color="#FFF" />} onPress={onStartNow} style={{ flex: 1 }} />
      </View>
    </View>
  );
}
