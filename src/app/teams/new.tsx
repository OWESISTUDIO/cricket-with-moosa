import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState, type ReactNode } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { allTeams, createTeam, getTeam, transferPlayer, teamKey, updateTeam } from '@/team/teams';
import { recordPlayerMove } from '@/team/playerLinks';
import { unpublishTeamNameAlias } from '@/live/teamPage';
import { pickTeamLogo } from '@/team/logoPicker';
import { DEFAULT_LOGO_KEYS, defaultLogoKey, defaultLogoValue, sanitizeLogoUrl, type DefaultLogoKey } from '@/team/teamLogo';
import { logoImageSource } from '@/team/defaultLogos';
import { readableOn, TEAM_COLOURS } from '@/design/themes';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Card, Screen } from '@/ui/kit';
import { ColorPicker } from '@/ui/ColorPicker';
import { Text, TextInput } from '@/ui/Text';
import { radius, space, useColors, type Colors } from '@/ui/tokens';

const NAVY = '#101B3A';
const STEP_LABELS = ['Team Info', 'Logo', 'Players', 'Captain'] as const;

/**
 * Create a team — or edit one (`?id=`) — as the 4-step wizard from FAISAL's Gemini
 * design: 1 Team Info (name + colour), 2 Logo (a gallery photo or one of the
 * twelve built-in logos, in its own step by FAISAL's order), 3 Players (add /
 * edit / remove, one at a time), 4 Captain (picked from the players — captain
 * only, no wicket keeper here; an existing keeper survives an edit untouched).
 * The screen itself never scrolls: each step fits the phone, and only the
 * player / captain lists scroll, inside their own area.
 */
function TeamWizard() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = id ? getTeam(id) : undefined;

  const [step, setStep] = useState(0);
  const [name, setName] = useState(existing?.name ?? '');
  const [logo, setLogo] = useState(existing?.logoUrl ?? '');
  const [colour, setColour] = useState(existing?.colour ?? TEAM_COLOURS[0] ?? '#D62828');
  const [players, setPlayers] = useState<string[]>(existing?.players ?? []);
  const [captain, setCaptain] = useState(existing?.captain ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Synchronous twin of saving: a fast double tap created the team twice.
  const savingRef = useRef(false);
  // 49C: hardware back eats while saving, else steps the wizard back
  // with the footer claim.
  useBackLayer(() => {
    if (savingRef.current) return true;
    if (step === 0) return false;
    if (claimBack()) setStep(step - 1);
    return true;
  });

  const logoSource = logoImageSource(logo);
  const chosenDefault = defaultLogoKey(logo);

  // Plain Pressable, no Button guard: a fast double tap launched two
  // gallery pickers, the second result overwriting the first pick.
  const pickingLogoRef = useRef(false);
  const pickLogo = async () => {
    if (pickingLogoRef.current) return;
    pickingLogoRef.current = true;
    try {
      const res = await pickTeamLogo();
      if (res.ok) setLogo(res.uri);
      else if (res.reason === 'denied') Alert.alert('Gallery permission', 'Allow gallery access in the phone settings to choose a team logo.', [{ text: 'OK', onPress: () => markBack() }]); // 35C
      else if (res.reason === 'failed') Alert.alert('Could not pick a logo', 'Try again.', [{ text: 'OK', onPress: () => markBack() }]);
    } finally {
      pickingLogoRef.current = false;
    }
  };

  const goLogo = () => {
    const n = name.trim();
    if (!n) {
      setNameError('A name is needed.');
      return;
    }
    if (allTeams().some((t) => t.id !== existing?.id && teamKey(t.name) === teamKey(n))) {
      setNameError('A team with this name already exists.');
      return;
    }
    if (!claimBack()) return;
    setNameError(null);
    setStep(1);
  };

  /**
   * Move a player to another saved team (item 71): he leaves this team's
   * list, joins the other team's, and the move is recorded as an identity
   * link so his career (rankings, stats card) follows him. Only in edit
   * mode — a team that does not exist yet has nowhere to move from.
   */
  const movePlayer = async (playerName: string, targetId: string) => {
    if (!existing) return;
    const target = getTeam(targetId);
    if (!target) return;
    if(savingRef.current)return;
    savingRef.current=true;setSaving(true);setSaveError(null);
    try {
      await transferPlayer(existing.id,target.id,playerName);
      setPlayers(prev=>prev.filter(p=>p!==playerName));
      if(captain===playerName)setCaptain('');
      await recordPlayerMove(playerName,existing.name,target.name).catch(()=>setSaveError('Transferred. Career link could not be saved.'));
    } catch(e){setSaveError(e instanceof Error?e.message:'Transfer failed.');}
    finally{savingRef.current=false;setSaving(false);}
  };

  // While saving, Back/captain are locked (below): leaving mid-save
  // then the finishing router.back() popped the screen underneath,
  // and a captain picked mid-save was silently not the one saved.
  const save = async () => {
    if (savingRef.current || !claimBack()) return;
    savingRef.current = true;
    setSaveError(null);
    setSaving(true);
    try {
      const input = {
        name: name.trim(),
        colour,
        logoUrl: sanitizeLogoUrl(logo) ?? undefined,
        players,
        captain: captain || undefined,
        // The wizard has no keeper step (FAISAL's ruling): an existing keeper is kept as-is.
        wicketKeeper: existing?.wicketKeeper,
      };
      if (existing) {
        await updateTeam(existing.id, input);
        // Issue 44: a rename keeps the follow code — only the old
        // name alias comes down, followers stay connected.
        if (teamKey(existing.name) !== teamKey(input.name)) unpublishTeamNameAlias(existing.name);
      } else await createTeam(input);
      markBack();
      if (router.canGoBack()) router.back(); else router.replace('/teams' as never); // 51C: no-stack save left saving=true forever
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save the team.');
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Screen scroll={false}>
      <View style={{ flex: 1 }}>

        {/* Back + title, like the design: the title centred on the row. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space(4), marginBottom: space(2) }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={saving} onPress={() => { if (savingRef.current || !claimBack()) return; if (step > 0) setStep(step - 1); else if (router.canGoBack()) router.back(); else router.replace('/teams' as never); }} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="arrow-back" size={24} color={c.text} />
          </Pressable>
          <Text style={{ flex: 1, textAlign: 'center', color: c.text, fontSize: 21, fontWeight: '800' }}>{existing ? 'Edit Team' : 'Create Team'}</Text>
          <View style={{ width: 38 }} />
        </View>

        <Stepper step={step} />

        <View style={{ flex: 1, marginTop: space(3) }}>
          {step === 0 ? (
            <StepInfo
              c={c}
              name={name}
              onName={(v) => {
                setName(v);
                if (nameError) setNameError(null);
              }}
              nameError={nameError}
              colour={colour}
              onColour={setColour}
            />
          ) : step === 1 ? (
            <StepLogo
              c={c}
              gallerySource={chosenDefault ? undefined : logoSource}
              hasLogo={!!logo}
              onPickLogo={() => void pickLogo()}
              onRemoveLogo={() => setLogo('')}
              chosenDefault={chosenDefault}
              onChooseDefault={(key) => setLogo(defaultLogoValue(key))}
            />
          ) : step === 2 ? (
            <StepPlayers
              c={c}
              colour={colour}
              players={players}
              moveTargets={existing ? allTeams().filter((t) => t.id !== existing.id).map((t) => ({ id: t.id, name: t.name })) : []}
              onMove={(playerName, targetId) => void movePlayer(playerName, targetId)}
              onPlayers={(next, removedName) => {
                setPlayers(next);
                if (removedName && captain === removedName) setCaptain('');
              }}
              onRename={(oldName, newName) => {
                if (captain === oldName) setCaptain(newName);
              }}
            />
          ) : (
            <StepCaptain c={c} colour={colour} players={players} captain={captain} disabled={saving} onCaptain={setCaptain} />
          )}
        </View>

        {existing && teamKey(name)!==teamKey(existing.name)?<Text style={{color:c.danger}}>Renaming changes the follower code. Share the new code after saving.</Text>:null}
        {saveError ? (
          <Text style={{ color: c.danger, fontWeight: '600', fontSize: 13, textAlign: 'center', marginBottom: space(2) }}>{saveError}</Text>
        ) : null}

        {/* Footer: Back + Next, as in the design — red Next, white Back. */}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {step > 0 ? (
            <WizardButton title="Back" disabled={saving} icon={<Ionicons name="chevron-back" size={18} color={c.text} />} onPress={() => { if (!savingRef.current && claimBack()) setStep(step - 1); }} style={{ flex: 1 }} />
          ) : null}
          {step === 0 ? (
            <WizardButton title="Next" primary iconAfter={<Ionicons name="chevron-forward" size={18} color="#FFF" />} onPress={goLogo} style={{ flex: 1 }} />
          ) : step === 1 ? (
            <WizardButton title="Next" primary iconAfter={<Ionicons name="chevron-forward" size={18} color="#FFF" />} onPress={() => { if (!savingRef.current && claimBack()) setStep(2); }} style={{ flex: 2 }} />
          ) : step === 2 ? (
            <WizardButton title="Next" primary iconAfter={<Ionicons name="chevron-forward" size={18} color="#FFF" />} onPress={() => { if (!savingRef.current && claimBack()) setStep(3); }} style={{ flex: 2 }} />
          ) : (
            <WizardButton title={existing ? 'Save Team' : 'Create Team'} primary disabled={saving} onPress={() => void save()} style={{ flex: 2 }} />
          )}
        </View>
      </View>
    </Screen>
  );
}

/** The numbered step header: done steps get a red tick, the current one is red and underlined. */
function Stepper({ step }: { step: number }) {
  const c = useColors();
  // Equal columns (one per step) with the joining line laid behind the circles —
  // each segment runs from one circle's centre to the next (centres sit at
  // (i + ½) / n of the width), so the row can never overflow the screen and
  // every label gets its full column, never truncated.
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
          const done = i < step;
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
                  backgroundColor: done || current ? c.primary : c.surface2,
                  borderWidth: done || current ? 0 : 1,
                  borderColor: c.line,
                }}
              >
                {done ? <Ionicons name="checkmark" size={16} color="#FFF" /> : <Text style={{ color: current ? '#FFF' : c.muted, fontWeight: '800', fontSize: 13 }}>{String(i + 1)}</Text>}
              </View>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ marginTop: 5, fontSize: 12.5, fontWeight: current ? '800' : '600', color: current ? c.primary : c.text }}>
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

/** Step 1 — Team Info: the name and the colour, nothing else (the logo has its own step). */
function StepInfo({
  c,
  name,
  onName,
  nameError,
  colour,
  onColour,
}: {
  c: Colors;
  name: string;
  onName: (v: string) => void;
  nameError: string | null;
  colour: string;
  onColour: (v: string) => void;
}) {
  return (
    <Card style={{ gap: space(3), padding: space(4) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <MaterialCommunityIcons name="crown" size={30} color={NAVY} />
        <View>
          <Text style={{ fontSize: 17, fontWeight: '800', color: c.text }}>Team Information</Text>
          <Text style={{ fontSize: 12.5, color: c.muted }}>Create your team identity</Text>
        </View>
      </View>

      <View>
        <Text style={{ fontSize: 13, fontWeight: '700', color: c.text, marginBottom: 6 }}>
          Team Name <Text style={{ color: c.primary }}>*</Text>
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: nameError ? c.danger : c.line, backgroundColor: c.surface, borderRadius: radius.lg, paddingHorizontal: 12 }}>
          <Ionicons name="people" size={18} color={c.muted} />
          <TextInput placeholder="Enter team name..." placeholderTextColor={c.muted} value={name} onChangeText={onName} maxLength={40} style={{ flex: 1, paddingVertical: 12, color: c.text, fontSize: 15 }} />
        </View>
        {nameError ? <Text style={{ color: c.danger, fontSize: 12.5, marginTop: 4 }}>{nameError}</Text> : null}
      </View>

      <View>
        <Text style={{ fontSize: 13, fontWeight: '700', color: c.text, marginBottom: 6 }}>Colour</Text>
        <ColorPicker value={colour} presets={TEAM_COLOURS} onChange={onColour} />
      </View>
    </Card>
  );
}

/**
 * Step 2 — Logo, its own step (FAISAL's order): the gallery upload box on top,
 * then ALL twelve built-in logos below it — 4 in a row, 3 rows, even gaps.
 * Uploading a photo and picking a built-in are alternatives: choosing one clears
 * the other (the wizard keeps a single logo value). Everything fits one screen;
 * nothing here scrolls.
 */
function StepLogo({
  c,
  gallerySource,
  hasLogo,
  onPickLogo,
  onRemoveLogo,
  chosenDefault,
  onChooseDefault,
}: {
  c: Colors;
  gallerySource: number | { uri: string } | undefined;
  hasLogo: boolean;
  onPickLogo: () => void;
  onRemoveLogo: () => void;
  chosenDefault: DefaultLogoKey | undefined;
  onChooseDefault: (key: DefaultLogoKey) => void;
}) {
  const rows: DefaultLogoKey[][] = [];
  for (let i = 0; i < DEFAULT_LOGO_KEYS.length; i += 4) rows.push([...DEFAULT_LOGO_KEYS.slice(i, i + 4)]);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: space(3) }}>
        <MaterialCommunityIcons name="shield-crown" size={26} color={NAVY} />
        <View>
          <Text style={{ fontSize: 17, fontWeight: '800', color: c.text }}>
            Team Logo <Text style={{ color: c.muted, fontWeight: '600', fontSize: 13 }}>(Optional)</Text>
          </Text>
          <Text style={{ fontSize: 12.5, color: c.muted }}>Upload your own or pick a built-in logo</Text>
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gallerySource ? 'Change logo from gallery' : 'Upload logo from gallery'}
        onPress={onPickLogo}
        style={({ pressed }) => ({
          borderWidth: 1.5,
          borderStyle: 'dashed',
          borderColor: c.line,
          borderRadius: radius.lg,
          backgroundColor: pressed ? c.surface2 : c.surface,
          height: 84,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 2,
        })}
      >
        {gallerySource ? (
          <>
            <Image source={gallerySource} style={{ width: 42, height: 42, borderRadius: 21 }} cachePolicy="memory-disk" contentFit="cover" />
            <Text style={{ fontSize: 13, fontWeight: '700', color: c.text }}>Tap to change</Text>
            <Text style={{ fontSize: 11.5, color: c.muted }}>from the gallery</Text>
          </>
        ) : (
          <>
            <MaterialCommunityIcons name="shield-crown" size={34} color={NAVY} />
            <Text style={{ fontSize: 13.5, fontWeight: '700', color: c.text }}>Tap to Upload</Text>
            <Text style={{ fontSize: 11.5, color: c.muted }}>or choose from gallery</Text>
          </>
        )}
      </Pressable>
      {hasLogo ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Remove logo" onPress={onRemoveLogo} hitSlop={6} style={{ alignSelf: 'flex-end', marginTop: 4 }}>
          <Text style={{ color: c.danger, fontWeight: '700', fontSize: 12.5 }}>Remove logo</Text>
        </Pressable>
      ) : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: hasLogo ? 2 : space(3) }}>
        <View style={{ flex: 1, height: 1, backgroundColor: c.line }} />
        <Text style={{ fontSize: 11.5, fontWeight: '700', color: c.muted }}>OR</Text>
        <View style={{ flex: 1, height: 1, backgroundColor: c.line }} />
      </View>
      <Text style={{ textAlign: 'center', fontSize: 12.5, fontWeight: '600', color: c.text, marginTop: 6, marginBottom: 10 }}>Choose Default Logo</Text>

      <View style={{ gap: 12 }}>
        {rows.map((row) => (
          <View key={row.join('-')} style={{ flexDirection: 'row', gap: 12 }}>
            {row.map((key) => {
              const on = chosenDefault === key;
              const src = logoImageSource(defaultLogoValue(key));
              return (
                <Pressable
                  key={key}
                  accessibilityRole="radio"
                  accessibilityLabel={`${key} logo`}
                  accessibilityState={{ selected: on }}
                  onPress={() => onChooseDefault(key)}
                  style={{ flex: 1, aspectRatio: 1, borderRadius: 999, borderWidth: on ? 3 : 1, borderColor: on ? c.primary : c.line }}
                >
                  <Image source={src} style={{ width: '100%', height: '100%', borderRadius: 999 }} cachePolicy="memory-disk" contentFit="cover" />
                  {on ? (
                    <View style={{ position: 'absolute', top: -4, right: -4, width: 20, height: 20, borderRadius: 10, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: c.surface }}>
                      <Ionicons name="checkmark" size={11} color="#FFF" />
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

/** Step 3 — Players: add one by one; the list (and only the list) scrolls. */
function StepPlayers({
  c,
  colour,
  players,
  onPlayers,
  onRename,
  moveTargets,
  onMove,
}: {
  c: Colors;
  colour: string;
  players: string[];
  onPlayers: (next: string[], removedName?: string) => void;
  onRename: (oldName: string, newName: string) => void;
  /** Other saved teams a player can be moved to (edit mode only). */
  moveTargets: { id: string; name: string }[];
  onMove: (playerName: string, targetId: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  // 49C: the move panel is the innermost layer — hardware back peels
  // it (the Cancel-move tap's markBack) before the wizard step-back.
  useBackLayer(() => {
    if (!moving) return false;
    markBack();
    setMoving(null);
    return true;
  });
  // 41C: instant-remove double tap — removing a player slides the
  // next player's trash into the same spot, so the second tap removed
  // a second player. One shared 400 ms stamp (see voice clips).
  const lastRemoveAt = useRef(0);

  const commit = () => {
    const n = draft.trim();
    if (!n) {
      setError('Type a player name first.');
      return;
    }
    if (players.some((p, i) => i !== editing && p.toLowerCase() === n.toLowerCase())) {
      setError('This player is already in the team.');
      return;
    }
    if (editing !== null) {
      const old = players[editing];
      onPlayers(players.map((p, i) => (i === editing ? n : p)));
      if (old && old !== n) {
        onRename(old, n);
        // 42C: the move panel held the old name — moving him then
        // added the old name to the target as a ghost duplicate.
        if (moving === old) setMoving(n);
      }
      setEditing(null);
    } else {
      onPlayers([...players, n]);
    }
    setDraft('');
    setError(null);
  };

  const remove = (i: number) => {
    if (Date.now() - lastRemoveAt.current < 400) return;
    lastRemoveAt.current = Date.now();
    const gone = players[i];
    onPlayers(players.filter((_, k) => k !== i), gone);
    // 42C: the move panel outlived its player — moving a removed
    // name resurrected him in the target team.
    if (moving === gone) setMoving(null);
    if (editing === i) {
      setEditing(null);
      setDraft('');
    } else if (editing !== null && i < editing) {
      setEditing(editing - 1);
    }
  };

  const startEdit = (i: number) => {
    setEditing(i);
    setDraft(players[i] ?? '');
    setError(null);
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: space(3) }}>
        <Ionicons name="people" size={26} color={NAVY} />
        <View>
          <Text style={{ fontSize: 17, fontWeight: '800', color: c.text }}>Add Players</Text>
          <Text style={{ fontSize: 12.5, color: c.muted }}>Add players to your team</Text>
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: error ? c.danger : c.line, backgroundColor: c.surface, borderRadius: radius.lg, paddingHorizontal: 12 }}>
        <Ionicons name="person" size={18} color={c.muted} />
        <TextInput
          placeholder="Enter player name..."
          placeholderTextColor={c.muted}
          value={draft}
          onChangeText={(v) => {
            setDraft(v);
            if (error) setError(null);
          }}
          onSubmitEditing={commit}
          returnKeyType="done"
          maxLength={40}
          style={{ flex: 1, paddingVertical: 12, color: c.text, fontSize: 15 }}
        />
        {draft ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear player name" hitSlop={8} onPress={() => setDraft('')}>
            <Ionicons name="close-circle" size={18} color={c.muted} />
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={{ color: c.danger, fontSize: 12.5, marginTop: 4 }}>{error}</Text> : null}

      <View style={{ flexDirection: 'row', gap: 10, marginTop: space(3) }}>
        {editing !== null ? (
          <WizardButton
            title="Cancel"
            onPress={() => {
              setEditing(null);
              setDraft('');
              setError(null);
            }}
            style={{ flex: 1 }}
          />
        ) : null}
        <WizardButton title={editing !== null ? 'Save Player' : 'Add Player'} primary icon={<Ionicons name={editing !== null ? 'checkmark' : 'add'} size={18} color="#FFF" />} onPress={commit} style={{ flex: 2 }} />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space(4), marginBottom: space(2) }}>
        <Ionicons name="people" size={18} color={NAVY} />
        <Text style={{ fontSize: 14.5, fontWeight: '800', color: c.text }}>{`Team Players (${String(players.length)})`}</Text>
      </View>

      {moving ? (
        <View style={{ backgroundColor: c.surface2, borderRadius: radius.lg, padding: 10, marginBottom: space(2), gap: 8 }}>
          <Text style={{ fontSize: 12.5, fontWeight: '700', color: c.text }}>
            {`Move ${moving} to… (both teams update immediately)`}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {moveTargets.map((t) => (
              <Pressable
                key={t.id}
                accessibilityRole="button"
                accessibilityLabel={`Move ${moving} to ${t.name}`}
                onPress={() => {
                  // 42C: moving removes him from this list like the
                  // trash does — share its stamp (the list slides up
                  // under the second tap) and adjust the edit index
                  // remove() already adjusts, or Save Player renamed
                  // whoever slid into the edited spot.
                  if (Date.now() - lastRemoveAt.current < 400) return;
                  lastRemoveAt.current = Date.now();
                  const idx = players.indexOf(moving);
                  onMove(moving, t.id);
                  setMoving(null);
                  if (editing !== null && idx >= 0) {
                    if (editing === idx) { setEditing(null); setDraft(''); }
                    else if (idx < editing) setEditing(editing - 1);
                  }
                }}
                style={{ backgroundColor: NAVY, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 }}
              >
                <Text style={{ color: '#FFF', fontSize: 12.5, fontWeight: '700' }}>{t.name}</Text>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel move" onPress={() => { markBack(); setMoving(null); }} style={{ borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: c.line }}>
              <Text style={{ color: c.text, fontSize: 12.5, fontWeight: '700' }}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {players.length ? (
        <FlatList
          data={players}
          keyExtractor={(p, i) => `${String(i)}:${p}`}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
          renderItem={({ item, index }) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.surface, borderWidth: 1, borderColor: editing === index ? c.primary : c.line, borderRadius: radius.lg, paddingHorizontal: 12, paddingVertical: 8 }}>
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colour, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: readableOn(colour), fontWeight: '800', fontSize: 14 }}>{item.trim()[0]?.toUpperCase() ?? '?'}</Text>
              </View>
              <Text style={{ flex: 1, fontSize: 14.5, fontWeight: '600', color: c.text }} numberOfLines={1}>
                {item}
              </Text>
              {moveTargets.length ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`Move ${item} to another team`} onPress={() => setMoving(moving === item ? null : item)} style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: c.line, backgroundColor: pressed ? c.surface2 : c.surface, alignItems: 'center', justifyContent: 'center' })}>
                  <Ionicons name="swap-horizontal" size={15} color={c.text} />
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${item}`} onPress={() => startEdit(index)} style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: c.line, backgroundColor: pressed ? c.surface2 : c.surface, alignItems: 'center', justifyContent: 'center' })}>
                <Ionicons name="pencil" size={15} color={c.text} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item}`} onPress={() => remove(index)} style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, backgroundColor: pressed ? c.danger : c.dangerSoft, alignItems: 'center', justifyContent: 'center' })}>
                <Ionicons name="trash" size={15} color={c.danger} />
              </Pressable>
            </View>
          )}
        />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: c.muted, fontSize: 13.5, textAlign: 'center' }}>No players yet — type a name above and tap Add Player.</Text>
        </View>
      )}
    </View>
  );
}

/** Step 4 — Captain: one pick from the players (captain only, per FAISAL's ruling). */
function StepCaptain({
  c,
  colour,
  players,
  captain,
  disabled,
  onCaptain,
}: {
  c: Colors;
  colour: string;
  players: string[];
  captain: string;
  disabled?: boolean;
  onCaptain: (v: string) => void;
}) {
  const row = (label: string, value: string, initial?: string) => {
    const on = captain === value;
    return (
      <Pressable
        key={value || '__none'}
        accessibilityRole="radio"
        accessibilityLabel={label}
        accessibilityState={{ selected: on, disabled: !!disabled }}
        disabled={disabled}
        onPress={() => onCaptain(value)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          backgroundColor: on ? c.primarySoft : c.surface,
          borderWidth: 1,
          borderColor: on ? c.primary : c.line,
          borderRadius: radius.lg,
          paddingHorizontal: 12,
          paddingVertical: 10,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: on ? c.primary : c.line, alignItems: 'center', justifyContent: 'center' }}>
          {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.primary }} /> : null}
        </View>
        {initial ? (
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colour, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: readableOn(colour), fontWeight: '800', fontSize: 13 }}>{initial}</Text>
          </View>
        ) : null}
        <Text style={{ flex: 1, fontSize: 14.5, fontWeight: on ? '800' : '600', color: c.text }} numberOfLines={1}>
          {label}
        </Text>
        {on ? <MaterialCommunityIcons name="crown" size={18} color={c.primary} /> : null}
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: space(3) }}>
        <MaterialCommunityIcons name="crown" size={26} color={NAVY} />
        <View>
          <Text style={{ fontSize: 17, fontWeight: '800', color: c.text }}>Choose Captain</Text>
          <Text style={{ fontSize: 12.5, color: c.muted }}>Select a captain from your players</Text>
        </View>
      </View>

      {players.length ? (
        <FlatList
          data={['', ...players]}
          keyExtractor={(p, i) => `${String(i)}:${p}`}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
          renderItem={({ item }) => (item === '' ? row('No captain', '') : row(item, item, item.trim()[0]?.toUpperCase() ?? '?'))}
        />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space(6) }}>
          <Text style={{ color: c.muted, fontSize: 13.5, textAlign: 'center', lineHeight: 20 }}>No players yet — go back to the Players step and add players first. A captain is picked from them.</Text>
        </View>
      )}
    </View>
  );
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function TeamWizardRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <TeamWizard key={params.id ?? ''} />;
}
