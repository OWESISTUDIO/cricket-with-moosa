import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, View } from 'react-native';
import {
  connectFacebook,
  connectYouTube,
  disconnectFacebook,
  disconnectYouTube,
  facebookNativeLoginConfigured,
  facebookSaved,
  youTubeAccount,
  type LivePlan,
} from '@/accounts/auth';
import { markBack } from '@/ui/backClaim';
import { useOpenClaim } from '@/ui/MatchCards';
import { KEY_PAGES } from '@/accounts/config';
import { tokenServiceConfigured } from '@/accounts/tokenService';
import { accountText, AccountError } from '@/accounts/errors';
import { planProblem } from '@/accounts/plan';
import { fbSignInLeftText, type FbTarget } from '@/accounts/facebookApi';
import type { StreamKeys } from '@/store/streamKeys';
import { Choices, Group, Row, RowButton, Toggle } from '@/ui/SettingsKit';
import { Text, TextInput } from '@/ui/Text';
import { useColors } from '@/ui/tokens';

/**
 * Where the live goes: for YouTube and Facebook each, off / through the connected account (no
 * stream key) / with a stream key. Accounts connect here and are remembered on the phone.
 */
export function LiveSetup({
  keys,
  plan,
  title,
  onSave,
  onClose,
  onBusyChange,
}: {
  keys: StreamKeys;
  plan: LivePlan;
  title: string;
  onSave: (keys: StreamKeys, plan: LivePlan, title: string) => Promise<void>;
  onClose: () => void;
  /** Lets the host Modal's onRequestClose honour the same lock as Close. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const [p, setP] = useState(plan);
  const [yt, setYt] = useState(keys.youtube);
  const [fb, setFb] = useState(keys.facebook);
  const [name, setName] = useState(title);
  const [ytEmail, setYtEmail] = useState<string | null>(null);
  const [ytLoaded, setYtLoaded] = useState(false);
  const [targets, setTargets] = useState<FbTarget[]>([]);
  const [targetsLoaded, setTargetsLoaded] = useState(false);
  const [busy, setBusy] = useState<'yt' | 'fb' | null>(null);
  const [saving, setSaving] = useState(false);
  // Synchronous twins of busy/saving: state lands after render, so a fast
  // double tap ran two OAuth connects / two saves before the spinner or
  // the disabled Save button appeared (the Videos busyRef lesson).
  const busyRef = useRef<'yt' | 'fb' | null>(null);
  // 42C: Remove→Connect same-spot swap. Disconnect is a fast local
  // delete, so the busy claim released almost at once and Remove
  // flipped to Connect in the same right-hand spot — the second tap
  // of a double tap opened the OAuth sign-in the user had just
  // removed. Connect refuses for 1 s after a remove lands.
  const removedAt = useRef<{ yt: number; fb: number }>({ yt: 0, fb: 0 });
  // Set by any connect/remove tap: the mount-time account load resolving
  // afterwards must not resurrect a removed account (or clear a fresh one).
  const accountTouchedRef = useRef(false);
  const savingRef = useRef(false);
  // While Save is in flight the whole sheet locks: it saves the snapshot
  // taken at the tap and closes on success, so an edit, toggle, connect
  // or remove during the await was silently lost (or, for a remove, left
  // the saved plan pointing at an account that no longer exists).
  const [note, setNote] = useState<string | null>(null);
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: privacy-link double-push (busy guard first)
  // The locked Close button is not the only way out: the host Modal's
  // Android-back onRequestClose closed the sheet mid-OAuth/save anyway,
  // exactly what the Close lock exists to prevent. Report busy up.
  useEffect(() => {
    onBusyChange?.(saving || !!busy);
  }, [saving, busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  // Save used to fire-and-forget the host's onSave: a rejected write left the sheet sitting
  // there with no word about why, and nothing saved. Now a failure is said out loud here,
  // and a destination that could never stream (key route, no key) is refused with its reason.
  const save = async () => {
    if (savingRef.current) return;
    if (busyRef.current) {
      setNote('Wait for the account change to finish, then Save.');
      return;
    }
    const problem = planProblem(p, { youtube: yt, facebook: fb });
    if (problem) {
      setNote(problem);
      return;
    }
    // Account route with no Page/profile behind it saved fine and only failed
    // at go-live ("choose where to go live"). Say it here, where it is fixed.
    // Same trap on YouTube: Account route with nothing connected saved
    // fine and only failed at go-live. (Only once the load has landed —
    // before that, "no email yet" proves nothing.)
    if (p.youtube === 'account' && ytLoaded && !ytEmail) {
      setNote('Connect YouTube first, or switch YouTube to Key / off.');
      return;
    }
    if (p.facebook === 'account' && targetsLoaded && !targets.some((t) => t.id === p.fbTargetId)) {
      setNote(targets.length ? 'Choose which Facebook Page/profile to go live on.' : 'Connect Facebook first, or switch Facebook to Key / off.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setNote(null);
    // Stamp before the host closes the sheet on save (35C): only the
    // camera host stamped its close, so from Accounts/Owner panel the
    // Save double tap fell through to whatever sat under the sheet.
    markBack();
    try {
      await onSave({ youtube: yt, facebook: fb }, p, name);
    } catch (e) {
      setNote(`Could not save: ${e instanceof Error ? e.message : 'something went wrong on this phone. Try again.'}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  useEffect(() => {
    void youTubeAccount().then((email) => {
      setYtLoaded(true);
      if (!accountTouchedRef.current) setYtEmail(email);
    });
    void facebookSaved().then((list) => {
      setTargetsLoaded(true);
      if (accountTouchedRef.current) return;
      setTargets(list);
      // A saved pick that is no longer connected (removed, different account)
      // falls back to the first Page instead of failing at go-live.
      setP((x) => (list.length && !list.some((t) => t.id === x.fbTargetId) ? { ...x, fbTargetId: (list.find((t) => t.kind === 'page') ?? list[0]).id } : x));
      if (list.some((t) => fbSignInLeftText(t) === 'sign-in expired')) setNote(accountText('Facebook', new AccountError('expired')));
    });
  }, []);

  const linkYouTube = async () => {
    if (busyRef.current || savingRef.current || Date.now() - removedAt.current.yt < 1000) return;
    accountTouchedRef.current = true;
    busyRef.current = 'yt';
    setBusy('yt');
    setNote(null);
    try {
      const email = await connectYouTube();
      if (email) setYtEmail(email);
    } catch (e) {
      setNote(accountText('YouTube', e));
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const linkFacebook = async () => {
    if (busyRef.current || savingRef.current || Date.now() - removedAt.current.fb < 1000) return;
    accountTouchedRef.current = true;
    busyRef.current = 'fb';
    setBusy('fb');
    setNote(null);
    try {
      const result = await connectFacebook();
      if (result) {
        const list = result.targets;
        setTargets(list);
        const pick = list.find((t) => t.id === p.fbTargetId) ?? list.find((t) => t.kind === 'page') ?? list[0];
        setP((x) => ({ ...x, fbTargetId: pick.id }));
        if (result.pagesError) setNote(accountText('Facebook', result.pagesError));
        else if (result.longTokenError) setNote('Facebook connected, lekin long sign-in nahi bana: ' + result.longTokenError);
        else if (result.missingChatPermissions?.length) setNote('Facebook connected, but commenter names/replies need ' + result.missingChatPermissions.join(' + ') + ' in the Meta app login configuration — add them there, then reconnect.');
      }
    } catch (e) {
      setNote(accountText('Facebook', e));
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  // Remove shares the connect claim (AccountsCard already did; this sheet
  // did not): Remove-then-Reconnect raced the delete/sign-out against the
  // fresh sign-in, which then vanished from storage while the sheet still
  // showed it connected.
  const removeYouTube = async () => {
    if (busyRef.current || savingRef.current) return;
    accountTouchedRef.current = true;
    busyRef.current = 'yt';
    setBusy('yt');
    try {
      await disconnectYouTube();
      removedAt.current.yt = Date.now();
      setYtEmail(null);
      setYtLoaded(true);
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const removeFacebook = async () => {
    if (busyRef.current || savingRef.current) return;
    accountTouchedRef.current = true;
    busyRef.current = 'fb';
    setBusy('fb');
    try {
      await disconnectFacebook();
      removedAt.current.fb = Date.now();
      setTargets([]);
      setTargetsLoaded(true);
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const fbOn = p.facebook !== 'off';
  const ytOn = p.youtube !== 'off';

  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <View style={{ width: '100%', maxWidth: 520, maxHeight: '100%', backgroundColor: c.bg, borderRadius: 24, overflow: 'hidden' }}>
        {/* Header: what this is, and a way out. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: c.line, backgroundColor: c.surface }}>
          <Text style={{ flex: 1, fontWeight: '800', fontSize: 19, color: c.text }}>Go live to</Text>
          {/* Close locks while an account connect/remove runs too, not
              only Save: closing mid-OAuth left the flow finishing into
              an unmounted sheet, and reopening showed the stale account. */}
          <Pressable accessibilityLabel="Close" disabled={saving || !!busy} onPress={() => { markBack(); onClose(); }} hitSlop={10} style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface2 }}>
            <Ionicons name="close" size={20} color={c.text} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          <Group title="Video">
            <Row first icon="text-outline" colour="#2F6FE4" title="Title" below={<TextInput value={name} onChangeText={setName} editable={!saving} placeholder="Team A vs Team B" placeholderTextColor={c.muted} style={[input, { color: c.text, borderColor: c.line, backgroundColor: c.surface2 }]} />} />
          </Group>

          <Group title="YouTube">
            <Row first icon="logo-youtube" colour="#FF0000" title="Live on YouTube" right={<Toggle value={ytOn} disabled={saving} onChange={(on) => setP({ ...p, youtube: on ? (ytEmail ? 'account' : 'key') : 'off' })} />} />
            {ytOn ? <Row icon="swap-horizontal-outline" colour="#8A8A93" title="Using" right={<Choices disabled={saving} value={p.youtube === 'key' ? 'key' : 'account'} options={[['account', 'Account'], ['key', 'Key']]} onChange={(v) => setP({ ...p, youtube: v })} />} /> : null}
            {p.youtube === 'account' ? (
              ytEmail ? (
                <>
                  <Row icon="person-circle-outline" colour="#1E7A4C" title={ytEmail} sub="Connected" right={busy === 'yt' ? <ActivityIndicator color={c.primary} /> : <RowButton tone="plain" label="Remove" onPress={() => void removeYouTube()} />} />
                  <Row icon="eye-outline" colour="#2F6FE4" title="Who can watch" right={<Choices disabled={saving} value={p.privacy === 'unlisted' ? 'unlisted' : 'public'} options={[['public', 'Public'], ['unlisted', 'Link']]} onChange={(v) => setP({ ...p, privacy: v })} />} />
                </>
              ) : (
                <Row icon="link-outline" colour="#FF0000" title="Connect YouTube" sub="Sign in once, no stream key" right={busy === 'yt' ? <ActivityIndicator color={c.primary} /> : <RowButton label="Connect" onPress={() => void linkYouTube()} />} />
              )
            ) : null}
            {p.youtube === 'key' ? <Row icon="key-outline" colour="#B98A1E" title="Stream key" sub="YouTube Studio mein Auto-stop ON rakhen — key wali live app band nahi kar sakti, warna live ghanton chalta rahega" below={<KeyField editable={!saving} value={yt} onChange={setYt} link={KEY_PAGES.youtube} linkLabel="Get it from YouTube Studio" />} /> : null}
          </Group>

          <Group title="Facebook">
            <Row first icon="logo-facebook" colour="#1877F2" title="Live on Facebook" right={<Toggle value={fbOn} disabled={saving} onChange={(on) => setP({ ...p, facebook: on ? (targets.length ? 'account' : 'key') : 'off' })} />} />
            {fbOn ? <Row icon="swap-horizontal-outline" colour="#8A8A93" title="Using" right={<Choices disabled={saving} value={p.facebook === 'key' ? 'key' : 'account'} options={[['account', 'Account'], ['key', 'Key']]} onChange={(v) => setP({ ...p, facebook: v })} />} /> : null}
            {p.facebook === 'account' ? (
              targets.length ? (
                <>
                  {targets.map((t) => {
                    const on = p.fbTargetId === t.id;
                    return (
                      <Row
                        key={t.id}
                        icon={t.kind === 'page' ? 'flag-outline' : 'person-outline'}
                        colour={on ? '#1877F2' : '#B5B5BC'}
                        title={t.name}
                        sub={`${t.kind === 'page' ? 'Page' : 'Profile — limited live'}${fbSignInLeftText(t) ? ` · ${fbSignInLeftText(t)}` : ''}`}
                        onPress={() => { if (!savingRef.current) setP({ ...p, fbTargetId: t.id }); }}
                        right={<Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? c.primary : c.muted} />}
                      />
                    );
                  })}
                  {/* Reconnect in place: an expired sign-in (or new comment
                      permissions) used to mean Remove, then Connect again. */}
                  <Row icon="refresh-outline" colour="#1877F2" title="Reconnect Facebook" sub={facebookNativeLoginConfigured() || tokenServiceConfigured() ? 'Normal sign-in ~60 din chalega; Page expire nahi hoga' : 'Live se pehle fresh sign-in karen — Facebook sign-in 1-2 ghante chalta hai'} onPress={() => void linkFacebook()} right={busy === 'fb' ? <ActivityIndicator color={c.primary} /> : <View />} />
                  <Row icon="log-out-outline" colour="#8A8A93" title="Remove Facebook" onPress={() => void removeFacebook()} right={busy === 'fb' ? <ActivityIndicator color={c.primary} /> : <View />} />
                </>
              ) : (
                <Row icon="link-outline" colour="#1877F2" title="Connect Facebook" sub="Profile or a Page you manage" right={busy === 'fb' ? <ActivityIndicator color={c.primary} /> : <RowButton label="Connect" onPress={() => void linkFacebook()} />} />
              )
            ) : null}
            {p.facebook === 'key' ? <Row icon="key-outline" colour="#B98A1E" title="Stream key" below={<KeyField editable={!saving} value={fb} onChange={setFb} link={KEY_PAGES.facebook} linkLabel="Get it from Live Producer" />} /> : null}
          </Group>

          {note ? (
            <View style={{ backgroundColor: c.primarySoft, borderRadius: 12, padding: 12, marginBottom: 12 }}>
              <Text style={{ color: c.primary, fontWeight: '600' }}>{note}</Text>
            </View>
          ) : null}
          <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center' }}>
            {tokenServiceConfigured() ? 'Keys stay on this phone. Sign-in is extended by our token service so it does not expire mid-match.' : 'Sign-ins and keys stay on this phone.'}{' '}
            <Text style={{ color: c.muted, fontSize: 12, textDecorationLine: 'underline' }} onPress={() => { if (!savingRef.current && !busyRef.current && claimOpen()) router.push('/privacy'); }}>
              Privacy policy
            </Text>
          </Text>
        </ScrollView>

        <View style={{ padding: 14, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.surface }}>
          <Pressable disabled={saving} onPress={() => void save()} style={({ pressed }) => ({ backgroundColor: c.primary, paddingVertical: 14, borderRadius: 999, alignItems: 'center', opacity: saving ? 0.6 : pressed ? 0.85 : 1 })}>
            {saving ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ActivityIndicator color="#FFF" />
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 16 }}>Saving…</Text>
              </View>
            ) : (
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 16 }}>Save</Text>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const input = { borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 15 } as const;

function KeyField({ value, onChange, link, linkLabel, editable }: { value: string; onChange: (v: string) => void; link: string; linkLabel: string; editable?: boolean }) {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 35C: get-a-key link double-open
  return (
    <View style={{ gap: 8 }}>
      <TextInput value={value} onChangeText={onChange} editable={editable} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="Paste the stream key" placeholderTextColor={c.muted} style={[input, { color: c.text, borderColor: c.line, backgroundColor: c.surface2 }]} />
      <Pressable onPress={() => { if (claimOpen()) void Linking.openURL(link); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} hitSlop={6}>
        <Ionicons name="open-outline" size={16} color={c.primary} />
        <Text style={{ color: c.primary, fontWeight: '700', fontSize: 13 }}>{linkLabel}</Text>
      </Pressable>
    </View>
  );
}
