import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Text } from '@/ui/Text';
import { watchTeamPage, type TeamPage } from '@/live/teamPage';
import { matchTeams, watchTeamDirectory } from '@/live/teamSearch';
import { alertPermissionGranted, requestAlertPermission } from '@/live/LiveAlertWatcher';
import { setFollowTeam, setLiveAlerts, setMyName, useViewerPrefs } from '@/store/role';
import { Card, Screen, Section } from '@/ui/kit';
import { useOpenClaim } from '@/ui/MatchCards';
import { markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * Viewer mode — My Team (phase 8): the followed team's PUBLISHED page.
 * The viewer finds his team by searching its name (item 87 — every
 * published team that fits what he typed) or, as the fallback, by its
 * code; following is stored on this phone only. The page shows the
 * record, results, fixtures, squad and top players the organizer's app
 * published; the viewer can pick his own name from the squad ("Ye main
 * hoon"), see his numbers, open his own stats card (item 91), and get a
 * live alert when his team's match starts (item 89).
 */
export default function ViewerTeam() {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: stats-card double-push
  const prefs = useViewerPrefs();
  // Every published team page (for the name search), while this screen is open.
  const [directory, setDirectory] = useState<TeamPage[]>([]);
  const [dirConnected, setDirConnected] = useState(false);
  useEffect(() => watchTeamDirectory(setDirectory, setDirConnected), []);

  // A team picked from the search results, previewed before it is followed.
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  // 49C: hardware back peels the preview (the Back-to-search tap's
  // markBack) instead of exiting this tab root.
  useBackLayer(() => {
    if (!previewCode) return false;
    markBack();
    setPreviewCode(null);
    return true;
  });
  const activeCode = previewCode ?? (prefs.followCode || null);
  // A fetched page, tagged with the code that fetched it — the tag decides
  // whether it is still the page this screen means to show, so a stale page
  // from a previous follow is never rendered for the new one.
  const [found, setFound] = useState<{ key: string; page: TeamPage } | null>(null);
  const [connected, setConnected] = useState(false);
  const [codeDraft, setCodeDraft] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  // Item 89: whether the OS will actually let an alert through.
  const [permGranted, setPermGranted] = useState<boolean | null>(null);
  useEffect(() => {
    void alertPermissionGranted().then(setPermGranted);
  }, []);

  useEffect(() => {
    if (!activeCode) return;
    const key = `code:${activeCode}`;
    return watchTeamPage(activeCode, (p) => setFound({ key, page: p }), setConnected);
  }, [activeCode]);

  const page = found && found.key === `code:${activeCode ?? ''}` ? found.page : null;
  const results = matchTeams(directory, nameDraft);

  const mine = page && prefs.myName ? page.players.find((p) => p.name === prefs.myName) : undefined;
  const followingThis = !!page && prefs.followCode === page.code;

  // State-only guard: a fast double tap both read the stale pref, so
  // turning alerts on requested permission twice (and off wrote twice).
  const alertsBusyRef = useRef(false);
  // Same stale-pref shape on the squad rows: a fast double tap on
  // "Ye main hoon" read the old myName twice and set the name twice
  // instead of setting then clearing it.
  const nameBusyRef = useRef(false);
  const pickMyName = async (name: string) => {
    if (nameBusyRef.current) return;
    nameBusyRef.current = true;
    try {
      await setMyName(prefs.myName === name ? '' : name);
    } finally {
      nameBusyRef.current = false;
    }
  };
  const [alertsBusy, setAlertsBusy] = useState(false);
  const onToggleAlerts = async () => {
    if (alertsBusyRef.current) return;
    alertsBusyRef.current = true;
    setAlertsBusy(true);
    try {
      if (prefs.liveAlerts) {
        await setLiveAlerts(false);
        return;
      }
      await setLiveAlerts(true);
      setPermGranted(await requestAlertPermission());
    } finally {
      alertsBusyRef.current = false;
      setAlertsBusy(false);
    }
  };

  const stat = (label: string, value: string) => (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
      <Text style={{ color: c.text, fontWeight: '900', fontSize: 20 }}>{value}</Text>
      <Text style={{ color: c.muted, fontWeight: '700', fontSize: 10.5, letterSpacing: 0.6 }}>{label}</Text>
    </View>
  );

  return (
    <Screen nav="myteam">
      <Stack.Screen options={{ headerShown: false }} />
      {/* A tab root now (the My Team tab), so no back arrow — the bottom bar is the way around. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>My Team</Text>
      </View>

      {!page ? (
        <View style={{ gap: space(3) }}>
          <Text style={{ color: c.muted, fontSize: 14.5 }}>
            {prefs.followCode && !previewCode
              ? connected
                ? `Looking for your team's page (code ${prefs.followCode})… it appears when the organizer has published it.`
                : 'Connecting…'
              : 'Follow your team: search its name below — or use the team code if you have it.'}
          </Text>
          <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: space(3) }}>
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }}>Find your team by name</Text>
            <TextInput
              value={nameDraft}
              onChangeText={setNameDraft}
              placeholder="Start typing the team name…"
              placeholderTextColor={c.muted}
              style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingHorizontal: 12, paddingVertical: 10, color: c.text, fontSize: 15 }}
            />
            {nameDraft.trim() ? (
              results.length ? (
                <View style={{ gap: 4 }}>
                  {results.map((p) => (
                    <Pressable
                      key={p.code}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${p.name}`}
                      onPress={() => setPreviewCode(p.code)}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.line }}
                    >
                      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: p.colour }} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: c.text, fontWeight: '700', fontSize: 14.5 }} numberOfLines={1}>
                          {p.name}
                        </Text>
                        <Text style={{ color: c.muted, fontSize: 12 }}>
                          Played {String(p.record.played)} · Won {String(p.record.won)} · Lost {String(p.record.lost)} · Code {p.code}
                        </Text>
                      </View>
                      <Text style={{ color: c.primary, fontWeight: '800', fontSize: 13 }}>Open</Text>
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Text style={{ color: c.muted, fontSize: 13 }}>
                  {dirConnected
                    ? 'No published team with that name yet. Check the spelling — or use the team code below.'
                    : 'Connecting to the team list…'}
                </Text>
              )
            ) : (
              <Text style={{ color: c.muted, fontSize: 13 }}>Only teams an organizer has published can be found — a team appears here once its page is published.</Text>
            )}
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 15, marginTop: space(2) }}>Or the team code</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={codeDraft}
                onChangeText={(v) => setCodeDraft(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                placeholder="e.g. K7QX2M"
                placeholderTextColor={c.muted}
                autoCapitalize="characters"
                style={{ flex: 1, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingHorizontal: 12, paddingVertical: 10, color: c.text, fontSize: 16, fontWeight: '700', letterSpacing: 2 }}
              />
              <Pressable
                accessibilityRole="button"
                disabled={codeDraft.length<4}
                accessibilityLabel="Follow this code"
                onPress={() => {
                  if (codeDraft.length < 4) return;
                  markBack(); // 35C: view-swap fallthrough
                  setPreviewCode(null);
                  void setFollowTeam(codeDraft);
                }}
                style={{ opacity:codeDraft.length<4?0.45:1,backgroundColor: '#D62828', borderRadius: radius.lg, paddingHorizontal: 16, justifyContent: 'center' }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800' }}>Follow</Text>
              </Pressable>
            </View>
          </Card>
          {previewCode ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Back to search" onPress={() => { markBack(); setPreviewCode(null); }} style={{ alignItems: 'center', paddingVertical: 8 }}>
              <Text style={{ color: c.primary, fontWeight: '700', fontSize: 13.5 }}>← Back to the search</Text>
            </Pressable>
          ) : null}
          {prefs.followCode ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop following"
              onPress={() => {
                markBack(); // 35C: view-swap fallthrough
                setPreviewCode(null);
                void setFollowTeam('');
              }}
              style={{ alignItems: 'center', paddingVertical: 8 }}
            >
              <Text style={{ color: c.danger, fontWeight: '700', fontSize: 13.5 }}>Stop following this team</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: space(4) }}>
          {previewCode ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Back to search" onPress={() => { markBack(); setPreviewCode(null); }} style={{ paddingVertical: 2 }}>
              <Text style={{ color: c.primary, fontWeight: '700', fontSize: 13.5 }}>← Back to the search</Text>
            </Pressable>
          ) : null}
          <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: space(3) }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: page.colour }} />
              <Text style={{ flex: 1, color: c.text, fontWeight: '900', fontSize: 20 }} numberOfLines={1}>
                {page.name}
              </Text>
              <Text style={{ color: c.muted, fontSize: 11.5, fontWeight: '700' }}>{page.code}</Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
              {stat('PLAYED', String(page.record.played))}
              {stat('WON', String(page.record.won))}
              {stat('LOST', String(page.record.lost))}
              {stat('TIED', String(page.record.tied))}
              {page.record.noResult ? stat('NO RESULT', String(page.record.noResult)) : null}
            </View>
            {page.topScorer ? (
              <Text style={{ color: c.muted, fontSize: 13 }}>
                Most runs · <Text style={{ color: c.text, fontWeight: '700' }}>{page.topScorer.name}</Text> — {page.topScorer.runs} runs
              </Text>
            ) : null}
            {page.topBowler ? (
              <Text style={{ color: c.muted, fontSize: 13 }}>
                Most wickets · <Text style={{ color: c.text, fontWeight: '700' }}>{page.topBowler.name}</Text> — {page.topBowler.wickets} wickets
              </Text>
            ) : null}
            {followingThis ? (
              <Text style={{ color: '#1E7A4C', fontWeight: '700', fontSize: 12.5 }}>✓ You follow this team</Text>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Follow this team"
                onPress={() => {
                  markBack(); // 35C: view-swap fallthrough
                  void setFollowTeam(page.code);
                  setPreviewCode(null);
                }}
                style={{ backgroundColor: '#D62828', borderRadius: radius.lg, paddingVertical: 10, alignItems: 'center' }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800' }}>Follow this team</Text>
              </Pressable>
            )}
          </Card>

          {followingThis ? (
            <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: space(2) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }}>Live alerts</Text>
                  <Text style={{ color: c.muted, fontSize: 12.5 }}>
                    {prefs.liveAlerts
                      ? permGranted === false
                        ? 'On, but notifications are blocked in system settings — allow them for this app or alerts cannot arrive.'
                        : `On — a notification arrives when ${page.name} goes live.`
                      : 'Off — no notification when a match starts.'}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="Live alerts"
                  accessibilityState={{ checked: prefs.liveAlerts, disabled: alertsBusy }}
                  disabled={alertsBusy}
                  onPress={() => void onToggleAlerts()}
                  style={{ width: 52, height: 30, borderRadius: 15, backgroundColor: prefs.liveAlerts ? '#1E7A4C' : c.line, justifyContent: 'center', paddingHorizontal: 3 }}
                >
                  <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFF', alignSelf: prefs.liveAlerts ? 'flex-end' : 'flex-start' }} />
                </Pressable>
              </View>
              <Text style={{ color: c.muted, fontSize: 12 }}>
                Sach ye hai: alerts tab aati hain jab app khuli ho ya background mein chal rahi ho. App poori band ho to koi server nahi jo use jagaye — is liye band app mein alert nahi aata.
              </Text>
            </Card>
          ) : null}

          {mine ? (
            <Card style={{ backgroundColor: '#101B3A', borderColor: '#101B3A', borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: space(2) }}>
              <Text style={{ color: '#FFC93C', fontWeight: '800', fontSize: 12, letterSpacing: 1 }}>MY STATS · {mine.name.toUpperCase()}</Text>
              <Text style={{ color: '#FFF', fontSize: 14.5 }}>
                {mine.matches} matches · {mine.runs} runs · {mine.wickets} wickets · Highest {mine.highest}
                {mine.bestBowling ? ` · Best bowling ${mine.bestBowling}` : ''}
              </Text>
              {mine.form ? <Text style={{ color: '#C9D2E8', fontSize: 13 }}>Last 5 innings: {mine.form}</Text> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open my stats card"
                onPress={() => { if (claimOpen()) router.push('/viewer/card' as never); }}
                style={{ backgroundColor: '#D62828', borderRadius: radius.lg, paddingVertical: 10, alignItems: 'center', marginTop: space(2) }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800' }}>My stats card — download / share</Text>
              </Pressable>
            </Card>
          ) : (
            <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: space(2) }}>
              <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }}>Ye main hoon — pick your name</Text>
              <Text style={{ color: c.muted, fontSize: 13 }}>Tap your name in the squad below and your stats will stay pinned here.</Text>
            </Card>
          )}

          {page.nextFixture ? (
            <>
              <Section title="Next match" />
              <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: 4 }}>
                <Text style={{ color: c.text, fontSize: 14.5, fontWeight: '700' }}>{page.nextFixture.text}</Text>
                {page.nextFixture.when ? <Text style={{ color: c.muted, fontSize: 13 }}>{page.nextFixture.when}</Text> : null}
              </Card>
            </>
          ) : null}

          {page.fixtures.length ? (
            <>
              <Section title="Fixtures" />
              <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: 6 }}>
                {page.fixtures.map((f, i) => (
                  <Text key={i} style={{ color: c.text, fontSize: 13.5 }}>
                    {f}
                  </Text>
                ))}
              </Card>
            </>
          ) : null}

          {page.results.length ? (
            <>
              <Section title="Results" />
              <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: 6 }}>
                {page.results.map((r, i) => (
                  <Text key={i} style={{ color: c.text, fontSize: 13.5 }}>
                    {r}
                  </Text>
                ))}
              </Card>
            </>
          ) : null}

          <Section title="Squad" />
          <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: 4 }}>
            {page.squad.length ? (
              page.squad.map((name) => (
                <Pressable
                  key={name}
                  accessibilityRole="button"
                  accessibilityLabel={`${name}${prefs.myName === name ? ', this is me' : ', this is me'}`}
                  onPress={() => void pickMyName(name)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5 }}
                >
                  <Text style={{ flex: 1, color: c.text, fontSize: 14.5, fontWeight: prefs.myName === name ? '800' : '500' }}>{name}</Text>
                  {prefs.myName === name ? (
                    <Text style={{ color: '#1E7A4C', fontWeight: '800', fontSize: 12 }}>✓ YE MAIN HOON</Text>
                  ) : (
                    <Text style={{ color: c.muted, fontSize: 11.5 }}>Ye main hoon</Text>
                  )}
                </Pressable>
              ))
            ) : (
              <Text style={{ color: c.muted, fontSize: 13.5 }}>No squad published yet.</Text>
            )}
          </Card>
          <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center' }}>
            Page updated by the organizer · {new Date(page.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}{' '}
            {new Date(page.updatedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
          </Text>
          {followingThis ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop following"
              onPress={() => {
                markBack(); // 35C: view-swap fallthrough
                setPreviewCode(null);
                void setFollowTeam('');
              }}
              style={{ alignItems: 'center', paddingVertical: 6 }}
            >
              <Text style={{ color: c.danger, fontWeight: '700', fontSize: 13.5 }}>Stop following this team</Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </Screen>
  );
}
