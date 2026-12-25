import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, View } from 'react-native';
import { applyFacebookLongToken, connectFacebook, connectYouTube, disconnectFacebook, disconnectYouTube, facebookNativeLoginConfigured, facebookSaved, youTubeAccount, youTubeLongSignIn } from '@/accounts/auth';
import { clearFacebookAppSecret, hasFacebookAppSecret, saveFacebookAppSecret } from '@/accounts/fbAppSecret';
import { clearGoogleClientSecret, saveGoogleClientSecret } from '@/accounts/googleRefresh';
import { accountText, AccountError } from '@/accounts/errors';
import { isFbTargetExpired, type FbTarget } from '@/accounts/facebookApi';
import { loadPlan, type LivePlan } from '@/accounts/plan';
import { saveLiveSetup } from '@/accounts/saveSetup';
import { LiveSetup } from '@/camera/LiveSetup';
import { loadStreamKeys, type StreamKeys } from '@/store/streamKeys';
import { Group, Row, RowButton } from '@/ui/SettingsKit';
import { markBack } from '@/ui/backClaim';
import { OpenAbsorb } from '@/ui/Sheet';
import { Text, TextInput } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

const where = (r: LivePlan['youtube']) => (r === 'account' ? 'Account' : r === 'key' ? 'Stream key' : 'Off');

/**
 * Settings: YouTube and Facebook connected or not (connect / remove), and where live goes.
 * The camera's Live settings sheet shows the same group (FAISAL, 2026-12-20:
 * live-related settings must be reachable without leaving the camera) with
 * hideGoLiveTo — the camera sheet has its own "Go live to" row wired to the
 * camera's plan state, and a second one here would save behind its back.
 */
export function AccountsGroup({ hideGoLiveTo = false }: { hideGoLiveTo?: boolean } = {}) {
  const c = useColors();
  const [yt, setYt] = useState<string | null>(null);
  const [fb, setFb] = useState<FbTarget[]>([]);
  const [busy, setBusy] = useState<'yt' | 'fb' | null>(null);
  // Synchronous twin of busy: a fast double tap started two OAuth
  // flows (or connect racing remove) before the spinner replaced the
  // button. One token for both, as in LiveSetup.
  const busyRef = useRef(false);
  // 42C: Remove→Connect same-spot swap (see LiveSetup): disconnect
  // lands fast, so a Remove double tap's second tap hit Connect in
  // the same spot and opened OAuth. Connect refuses 1 s after remove.
  const removedAt = useRef<{ yt: number; fb: number }>({ yt: 0, fb: 0 });
  const [note, setNote] = useState<string | null>(null);
  const [keys, setKeys] = useState<StreamKeys | null>(null);
  const [plan, setPlan] = useState<LivePlan | null>(null);
  const [edit, setEdit] = useState(false);
  const liveSetupBusyRef = useRef(false);
  // Long sign-in secrets (FAISAL 2026-12-20): entered here, secure store only.
  const [fbSecret, setFbSecret] = useState(false);
  const [ytLong, setYtLong] = useState<{ secret: boolean; refresh: boolean }>({ secret: false, refresh: false });
  const [secretFor, setSecretFor] = useState<'fb' | 'yt' | null>(null);
  const [secretText, setSecretText] = useState('');
  const [goodNote, setGoodNote] = useState<string | null>(null);

  const refreshLong = () => {
    void hasFacebookAppSecret().then(setFbSecret).catch(() => undefined);
    void youTubeLongSignIn().then(setYtLong).catch(() => undefined);
  };

  useEffect(() => {
    refreshLong();
    void youTubeAccount().then(setYt);
    void facebookSaved().then((list) => {
      setFb(list);
      if (list.some(isFbTargetExpired)) setNote(accountText('Facebook', new AccountError('expired')));
    });
    void loadStreamKeys().then(async (k) => {
      setKeys(k);
      setPlan(await loadPlan({ youtube: !!k.youtube.trim(), facebook: !!k.facebook.trim() }));
    });
  }, []);

  const run = async (which: 'yt' | 'fb', job: () => Promise<void>, removing = false) => {
    if (busyRef.current) return;
    // eslint-disable-next-line react-hooks/purity -- event handler: the remove-swap stamp check.
    if (!removing && Date.now() - removedAt.current[which] < 1000) return;
    busyRef.current = true;
    setBusy(which);
    setNote(null);
    try {
      await job();
      // eslint-disable-next-line react-hooks/purity -- event handler: the remove-swap stamp itself.
      if (removing) removedAt.current[which] = Date.now();
    } catch (e) {
      setNote(accountText(which === 'yt' ? 'YouTube' : 'Facebook', e));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const action = (which: 'yt' | 'fb', joined: boolean, connect: () => void, remove: () => void) =>
    busy === which ? <ActivityIndicator color={c.primary} /> : joined ? <RowButton label="Remove" tone="plain" onPress={remove} /> : <RowButton label="Connect" onPress={connect} />;

  const saveSecret = async () => {
    if (!secretFor || busyRef.current) return;
    const which = secretFor;
    setSecretFor(null);
    const text = secretText;
    setSecretText('');
    setGoodNote(null);
    await run(which, async () => {
     try {
      if (which === 'fb') {
        if (!(await saveFacebookAppSecret(text))) throw new Error('Ye Facebook app secret nahi lag raha — Meta dashboard se sahi wala copy karo.');
        refreshLong();
        if (fb.length) {
          const result = await applyFacebookLongToken();
          setFb(result.targets);
          setGoodNote('Facebook long sign-in ban gaya — profile ~60 din, Page expire nahi hoga.');
        } else {
          setGoodNote('Secret save ho gaya. Ab Facebook Connect karo, sign-in ~60 din chalega.');
        }
      } else {
        if (!(await saveGoogleClientSecret(text))) throw new Error('Ye Google client secret nahi lag raha — Google Cloud Console se Web client wala copy karo.');
        refreshLong();
        const long = await youTubeLongSignIn();
        setYtLong(long);
        setGoodNote(long.refresh
          ? 'YouTube long sign-in on hai — dobara sign-in nahi mangega.'
          : 'Secret save ho gaya. Ab YouTube Remove karke dobara Connect karo, phir long sign-in ban jayega.');
      }
     } catch (e) {
       // Plain words here (wrong secret, expired sign-in): accountText's
       // generic live line would hide the actual reason.
       setNote(e instanceof AccountError && e.reason === 'expired'
         ? 'Facebook sign-in expire ho chuka hai — pehle Facebook dobara Connect karo, long sign-in khud ban jayega.'
         : e instanceof Error ? e.message : 'Secret save nahi hua. Dobara try karo.');
     }
    });
    refreshLong();
  };

  const removeSecret = async () => {
    if (!secretFor) return;
    const which = secretFor;
    setSecretFor(null);
    setSecretText('');
    if (which === 'fb') await clearFacebookAppSecret();
    else await clearGoogleClientSecret();
    refreshLong();
    setGoodNote(which === 'fb' ? 'Facebook secret hata diya.' : 'Google secret hata diya.');
  };

  /* eslint-disable react-hooks/refs -- run() reads busyRef only inside press handlers, never during render */
  return (
    <>
      <Group title="Accounts">
        <Row
          first
          icon="logo-youtube"
          colour="#FF0000"
          title="YouTube"
          sub={yt ?? 'Not connected'}
          right={action('yt', !!yt, () => void run('yt', async () => setYt(await connectYouTube())), () => void run('yt', async () => {
            await disconnectYouTube();
            setYt(null);
          }, true))}
        />
        <Row
          icon="logo-facebook"
          colour="#1877F2"
          title="Facebook"
          sub={fb.length ? `${fb.map((t) => t.name).join(', ')}${fb.some(isFbTargetExpired) ? ' · sign-in expired, tap to reconnect' : ''}` : 'Not connected'}
          // An expired sign-in reconnects by tapping the row; Remove alone
          // used to be the only way back to a working connection.
          {...(fb.some(isFbTargetExpired)
            ? {
                onPress: () =>
                  void run('fb', async () => {
                    const result = await connectFacebook();
                    if (result) setFb(result.targets);
                    if (result?.pagesError) setNote(accountText('Facebook', result.pagesError));
                    else if (result?.longTokenError) setNote('Facebook connected, lekin long sign-in nahi bana: ' + result.longTokenError);
                    else if (result?.missingChatPermissions?.length) setNote('Facebook connected, but commenter names/replies need ' + result.missingChatPermissions.join(' + ') + ' in the Meta app login configuration — add them there, then reconnect.');
                  }),
              }
            : {})}
          right={action('fb', fb.length > 0, () => void run('fb', async () => {
            const result = await connectFacebook();
            // Null = the person backed out of the login: the saved connection
            // is untouched, so the row must not flip to "Not connected".
            if (result) setFb(result.targets);
            if (result?.pagesError) setNote(accountText('Facebook', result.pagesError));
                    else if (result?.longTokenError) setNote('Facebook connected, lekin long sign-in nahi bana: ' + result.longTokenError);
                    else if (result?.missingChatPermissions?.length) setNote('Facebook connected, but commenter names/replies need ' + result.missingChatPermissions.join(' + ') + ' in the Meta app login configuration — add them there, then reconnect.');
          }), () => void run('fb', async () => {
            await disconnectFacebook();
            setFb([]);
          }, true))}
        />
        {/* Not while an account connect/remove runs here: the sheet
            has its own claim, so opening it mid-OAuth raced two
            connect/remove flows against each other. */}
        <Row
          icon="key-outline"
          colour="#1877F2"
          title="Facebook long sign-in"
          sub={facebookNativeLoginConfigured() ? 'Normal Connect hi ~60 din chalega — secret ki zaroorat nahi' : fbSecret ? 'Secret save hai — sign-in ~60 din, Page expire nahi hoga' : 'App secret lagao, sign-in 1-2 ghante ki jagah ~60 din chalega'}
          onPress={() => { if (!busyRef.current) { setSecretText(''); setSecretFor('fb'); } }}
        />
        <Row
          icon="key-outline"
          colour="#FF0000"
          title="YouTube long sign-in"
          sub={ytLong.refresh ? 'On hai — dobara sign-in nahi mangega' : ytLong.secret ? 'Secret save hai — YouTube Remove karke dobara Connect karo' : 'Client secret lagao, dobara sign-in nahi mangega'}
          onPress={() => { if (!busyRef.current) { setSecretText(''); setSecretFor('yt'); } }}
        />
        {hideGoLiveTo ? null : <Row icon="options-outline" colour="#6C4BD8" title="Go live to" sub={plan ? `YouTube: ${where(plan.youtube)} · Facebook: ${where(plan.facebook)}` : undefined} onPress={() => { if (!busyRef.current) setEdit(true); }} />}
      </Group>
      {note ? (
        <View style={{ marginTop: -space(4), marginBottom: space(6), marginHorizontal: space(1) }}>
          <Text style={{ color: c.danger, fontSize: 13 }}>{note}</Text>
        </View>
      ) : null}
      {goodNote ? (
        <View style={{ marginTop: -space(4), marginBottom: space(6), marginHorizontal: space(1) }}>
          <Text style={{ color: c.good, fontSize: 13, fontWeight: '600' }}>{goodNote}</Text>
        </View>
      ) : null}
      <Modal visible={secretFor !== null} transparent animationType="fade" onRequestClose={() => { markBack(); setSecretFor(null); setSecretText(''); }}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: space(5) }}>
          <View style={{ width: '100%', maxWidth: 420, backgroundColor: c.surface, borderRadius: radius.lg, padding: space(5), gap: space(3) }}>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>{secretFor === 'fb' ? 'Facebook app secret' : 'Google client secret'}</Text>
            <Text style={{ color: c.muted, fontSize: 13, lineHeight: 18 }}>
              {secretFor === 'fb'
                ? 'Meta dashboard → App settings → Basic → App secret. Sirf is phone ke secure store mein save hoga, kahin bheja nahi jayega.'
                : 'Google Cloud Console → Credentials → Web client → Client secret. Sirf is phone ke secure store mein save hoga, kahin bheja nahi jayega.'}
            </Text>
            <TextInput
              value={secretText}
              onChangeText={setSecretText}
              placeholder={secretFor === 'fb' ? 'App secret paste karo' : 'GOCSPX-… paste karo'}
              placeholderTextColor={c.muted}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.md, paddingHorizontal: space(3), paddingVertical: space(3), color: c.text, fontSize: 15, backgroundColor: c.surface2 }}
            />
            <View style={{ flexDirection: 'row', gap: space(2), justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              {(secretFor === 'fb' ? fbSecret : ytLong.secret) ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Secret hatao" onPress={() => void removeSecret()} style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: c.dangerSoft }}>
                  <Text style={{ color: c.danger, fontWeight: '700', fontSize: 13 }}>Secret hatao</Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={() => { setSecretFor(null); setSecretText(''); }} style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: c.surface2 }}>
                <Text style={{ color: c.text, fontWeight: '700', fontSize: 13 }}>Cancel</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Save" onPress={() => void saveSecret()} style={{ paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, backgroundColor: c.primary, opacity: secretText.trim() ? 1 : 0.5 }}>
                <Text style={{ color: c.onPrimary, fontWeight: '700', fontSize: 13 }}>Save</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={edit} transparent animationType="fade" onRequestClose={() => { if (!liveSetupBusyRef.current) { markBack(); setEdit(false); } }}>
        {keys && plan ? (
          <View pointerEvents={edit ? 'auto' : 'none'} style={{ flex: 1 }}>
          {/* 46C: fresh draft per opening (see CameraStudio). */}
          <LiveSetup
            key={edit ? 'open' : 'closed'}
            keys={keys}
            plan={plan}
            title=""
            onClose={() => setEdit(false)}
            onBusyChange={(b) => { liveSetupBusyRef.current = b; }}
            onSave={async (k, pl) => {
              const { keysWarning } = await saveLiveSetup(k, pl);
              setKeys(k);
              setPlan(pl);
              setEdit(false);
              if (keysWarning) setNote(keysWarning);
              void youTubeAccount().then(setYt);
              void facebookSaved().then(setFb);
            }}
          />
          <OpenAbsorb open={edit} />
          </View>
        ) : null}
      </Modal>
    </>
  );
}
