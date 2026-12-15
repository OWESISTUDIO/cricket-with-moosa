import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, View } from 'react-native';
import { connectFacebook, connectYouTube, disconnectFacebook, disconnectYouTube, facebookSaved, youTubeAccount } from '@/accounts/auth';
import { accountText, AccountError } from '@/accounts/errors';
import { isFbTargetExpired, type FbTarget } from '@/accounts/facebookApi';
import { loadPlan, type LivePlan } from '@/accounts/plan';
import { saveLiveSetup } from '@/accounts/saveSetup';
import { LiveSetup } from '@/camera/LiveSetup';
import { loadStreamKeys, type StreamKeys } from '@/store/streamKeys';
import { Group, Row, RowButton } from '@/ui/SettingsKit';
import { markBack } from '@/ui/backClaim';
import { OpenAbsorb } from '@/ui/Sheet';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

const where = (r: LivePlan['youtube']) => (r === 'account' ? 'Account' : r === 'key' ? 'Stream key' : 'Off');

/** Settings: YouTube and Facebook connected or not (connect / remove), and where live goes. */
export function AccountsGroup() {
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

  useEffect(() => {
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
                    else if (result?.missingChatPermissions?.length) setNote('Facebook connected, but commenter names/replies need ' + result.missingChatPermissions.join(' + ') + ' in the Meta app login configuration — add them there, then reconnect.');
          }), () => void run('fb', async () => {
            await disconnectFacebook();
            setFb([]);
          }, true))}
        />
        {/* Not while an account connect/remove runs here: the sheet
            has its own claim, so opening it mid-OAuth raced two
            connect/remove flows against each other. */}
        <Row icon="options-outline" colour="#6C4BD8" title="Go live to" sub={plan ? `YouTube: ${where(plan.youtube)} · Facebook: ${where(plan.facebook)}` : undefined} onPress={() => { if (!busyRef.current) setEdit(true); }} />
      </Group>
      {note ? (
        <View style={{ marginTop: -space(4), marginBottom: space(6), marginHorizontal: space(1) }}>
          <Text style={{ color: c.danger, fontSize: 13 }}>{note}</Text>
        </View>
      ) : null}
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
