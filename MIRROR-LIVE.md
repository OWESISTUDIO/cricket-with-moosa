# Mirror live (FB ↔ YT, YT → YT, FB → FB) — 2026-12-15

## 1.0.49 update

Use **Switch source** under Graphics → Mirror live to replace an expired direct link or to follow a broadcast with a new ID. Keep Mirror on while pasting. Hide deliberately returns the local camera and previous microphone setting to air.

The previous source stays selected while the new link resolves. Rejected links leave the selection alone. Once a URL is accepted, the native player switches on the same mirror layer. Buffering or a rejected media segment can still interrupt playback. This is a single decoder switch with retries. Check the actual audience feed before relying on it.

### Changes from 1.0.48

- `app.json` sets version 1.0.49 and Android versionCode 49.
- `src/camera/CameraStudio.tsx` adds Switch source. Manual switches take priority over automatic renewals. An older request cannot clear a newer busy state. Show and Switch source share the successful sheet close handler.
- `src/camera/mirror.ts` and `tests/mirror.test.ts` isolate the decision to renew a URL and cover expired, unchanged, late, and short extensions and simulated four-hour timing. The simulation tests decisions only. There was no four-hour video playback.
- `tools/pro-admin/admin.js`, `tools/trial-admin/trial.js`, both corresponding `prepare.mjs` files and `tools/prepare-admin.mjs` use real source dependencies. The Pages build emits inputLimits.js and rewrites imports. Publish each generated output directory as a unit. Neither admin was deployed. No changes to activation or trial duration.
- `.github/workflows/ci.yml` adds both admin builds and a release Kotlin compile job to existing source checks. The job requires GitHub Actions and access to Gradle and Maven repositories. No APK or publishing step.

### 1.0.49 checks

TypeScript passed. All 2,237 offline tests passed across 231 files. ESLint reported 0 errors and 55 warnings. Both admin outputs linked in Node without executing the pages. Expo Android prebuild and Expo module discovery passed. The Gradle wrapper could not download Gradle 9.4.1 in this environment. The Kotlin sources are unchanged from 1.0.48. The added GitHub job has not run here. No APK, production stream or device test.

### Extra device checks

1. While mirroring, paste an invalid link and tap Switch source. Check the old source continues. Tap twice with a valid second live. Verify the destination stays in the same session. Speak near the mirror phone while switching to check for leakage.
2. Start a replacement, dismiss the sheet, then reopen it. A late result should not take over. During a source outage try the new ID without Hide. Verify the new scoreboard, commentary and time at the destination.
3. Verify automatic renewal with a real signed watch link and repeat the routes and long-match checks below. A forced stop, OS process kill, a platform refusing playback or a changed video ID cannot be solved by automatic retries alone.

## What it is
One phone goes live (source). A second phone pastes that live's link in
**Graphics → "Mirror live (doosra phone)"**, taps Show, and the source picture
fills its stream full-screen while it goes live to its own destination.
All four combinations must work: Facebook→YouTube, YouTube→Facebook,
YouTube→YouTube (different account), Facebook→Facebook.
Scoring/graphics happen only on the source phone; the scoreboard is already in
the picture. The mirror phone must paint NOTHING of its own on top (no
scoreboard, graphic, ticker, sponsor bug, truck/duck lane, flip, fallback bar,
ad, replay, break slate) and its mic stays off — source audio only, no echo.

## Where it lives
- `src/camera/mirror.ts` — link parsing (YouTube / Facebook / fb.watch /
  facebook.com/share/v/… / direct HLS-DASH), resolve to a playable URL,
  `isLive` check before manifest, URL expiry parsing (YouTube `expire`,
  Facebook `oe` and legacy `oh`).
- `modules/live-studio/.../MirrorPlayer.kt` — ExoPlayer (media3 HLS/DASH),
  small buffer, ~4s live-edge target, stall/freeze watchdog, reconnect with
  backoff, Facebook progressive MP4 jumps to live edge once on READY.
- `src/camera/CameraStudio.tsx` — UI group, status chip
  (connecting / playing / reconnecting), Hide, guards so graphic/ad/replay/
  break orders (local, remote scorer, end-of-over, break highlights) do not
  apply during mirror; whoosh/horn must not cut mirror audio.
- `tests/mirror.test.ts` — 20 tests (expiry, share link, ended live, …).

## Known limits (by design, shown in UI in Roman Urdu)
- YouTube source live must be **Public**.
- Facebook mirror needs the same Facebook account/Page connected on the mirror
  phone (Facebook gives no playable link without a token).
- Delay is accepted by the owner; keep it as low as possible, stability first.

## Recheck history
First build was rechecked the same day; fixed: reconnect watchdog cancelling
its own retry, Facebook mirror starting from match start instead of live edge,
healthy mirror restarting every 20 min on URL change, own overlays painting
over mirror, ended YouTube live being mirrorable, share links rejected,
double-tap double start, black matte forever if GL surface never arrives,
stretch on quality/orientation change, "Show replay?" prompt over mirror.
Kotlin compile was NOT confirmed in that recheck (Gradle daemon stuck);
it must be confirmed on the next APK build. No phone test yet.

## Phone proof still needed
FB→YT, YT→FB, YT→YT, FB→FB; delay; audio sync; source stop/restart →
mirror reconnects by itself; long live (no 20-min restart, heat);
graphic/ad tap during mirror paints nothing; mirror Hide → own camera back.

## 1.0.48 source update

Base is main db0530e (1.0.47). New Android versionCode is 48. There is no APK in this archive.

### Operation and limits

1. Start an accessible source broadcast. On the second phone choose a separate destination broadcast and stream key. Never mirror the destination back to itself. For Facebook as source, connect an account with access to the source video. For Facebook as destination, verify the selected publishing account before starting.
2. Grant Android audio permission. The encoder uses the Android audio input as a timing source. The app replaces mic samples with source audio or silence while mirroring. Android can still indicate microphone use. The mirror speaker is muted. Check the sound at the destination.
3. Open Graphics → Mirror live, paste the source link, tap Show once and wait for a moving picture. Start the destination live. Hide deliberately returns to the local camera and its previous mic setting. Stop the destination before Hide if that would reveal private video or audio.
4. A public watch page may still fail. The YouTube player endpoint used here depends on the service returning a playable HLS manifest and positive live status. Facebook must return LIVE and a usable source URL for the connected account. A static MP4 cannot provide continuous live coverage. Prefer a working, authorized live HLS or DASH feed when available.
5. Recovery retries the same broadcast. If the platform creates a new video ID, paste the new link. A signed direct playlist needs replacing when it expires. An ended or unavailable source can leave the last picture or black on air during retries. Monitor the actual destination. Phone background restrictions, heat, codecs, platform permissions and network capacity can interrupt playback. The 4-second player target excludes platform delay.

### Changed files and reasons

| File | Reason |
| --- | --- |
| app.json | Distinct 1.0.48 Android build number for testing. |
| src/camera/mirror.ts | Check the actual URL path and live status, reject denied or expired links, time out Facebook share redirects and send tokens in headers. |
| src/camera/CameraStudio.tsx | Guard Show, manual Go Live, stale responses, replay and mic controls. Remember reconnect across buffering, refresh signed links without overlapping requests and ignore old player events. |
| modules/live-studio/index.ts | Identify the mirror session in native events. |
| modules/live-studio/android/src/main/java/expo/modules/livestudio/MirrorPlayer.kt | Detect stalled video even if audio advances. Release old surfaces and decoders, keep audio tokens separate, limit drift and avoid repeating a finished fixed-duration file. |
| modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt | Use silence in reconnect gaps and discard PCM queued before seeks and stream start. |
| modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt | Clear stale overlay pixels, prevent local mic fallback and reuse the mirror layer when renewing a URL. |
| src/team/protocol.ts | Carry the mirror flag in encrypted camera reports. |
| src/team/host.ts | Refuse remote camera controls while the reported camera is mirroring. |
| src/team/displayState.ts | Avoid confirming old display state as a newly applied command. |
| tests/mirror.test.ts | Cover denied player responses, missing status, expiry, redirects and token handling. |
| tests/displayState.test.ts | Check encrypted mirror state and stale command acknowledgements. |
| MIRROR-LIVE.md | Document the changes, build checks and device test plan. |

### Phone test sheet

Use two phones and an independent viewer. For each row record video IDs, wall-clock start and stop, measured delay, sync, reconnect time, and archived duration. Keep stream keys and tokens private.

| Source | Destination | Check |
| --- | --- | --- |
| Facebook | YouTube | Verify the connected Facebook Page and moving picture with fresh commentary. |
| YouTube | Facebook | Verify a public source and the correct destination Page. |
| YouTube | YouTube | Use a separate account and key. Check both watch links. |
| Facebook | Facebook | Use a separate destination. Confirm the source account can still read its video. |

- Show a clock and clap on the source. Compare picture and audio at both destinations at start, 10, 30, 60 and 120 minutes. Check again after reconnect. Speak near the mirror phone during normal playback and outages. Listen for leakage, drift or echo.
- Trigger FOUR, SIX, WICKET, truck 50/100, duck, ticker, logo, ad, break and replay on the source. Check for one scoreboard. Try the same controls on the mirror and from a joined scorer. No extra pixels, whoosh or horn should reach the destination.
- Double tap Show. Edit the link or dismiss the sheet during resolution. Rapidly Hide and Show. Try invalid, private, ended and expired links, missing Facebook login and an account without source access.
- Interrupt the source network for 30 seconds, then the mirror network separately. Restore each. Test a same-ID restart and a new-ID restart. Test beyond signed-link expiry. Verify the viewer sees fresh frames again, including after switching apps, rotating, changing quality and returning from screen lock.
- Run a full innings and start a second broadcast. Compare both archives to elapsed time, check temperature, memory and dropped frames. Confirm no duplicate destination or silent fallback to local mic.
- After Hide check camera, mic, clean recording during ads, repeat replay, scoreboard, Camera 2 on LAN and mobile data, trial, toss and absence of polls.

### 1.0.48 verification record (historical)

- TypeScript noEmit passed. Offline Vitest passed 2,234 tests in 231 files with outbound networking blocked. These tests use simulated responses.
- Additional file `tools/mirror-check/AudioProbe.kt` exercises the actual FileAudioFeed effect with synthetic PCM. Compile alongside FileAudioFeed.kt with Android and RootEncoder on the classpath. Passed on JVM for local mic, silence during a gap, source replacement, old decoder rejection, buffer clearing and Hide.
- Standalone Kotlin CLI compiled the live-studio Android sources against Android 36, Expo and native dependencies with metadata-version checking skipped. Gradle :live-studio:compileReleaseKotlin stopped before compilation while resolving org.gradle.toolchains.foojay-resolver-convention 1.0.0. Release integration is unverified.
- The unprepared repository's ESLint run reported five missing imports and 55 warnings. Preparing both standalone admin tools generates those files, but both generated mqtt.js files import a missing ./inputLimits. Admin output was temporary. The admin scripts, trial logic and app entitlement checks remain unchanged.
- No physical device, production account, real network interruption or full match was tested. No APK was built.

## Reel / recorded video (2026-12-15 night)

FAISAL pasted a Facebook reel link: "jud raha hai" flashed for a few
milliseconds, then the Show button came back. Cause: `/reel/{id}/` was
not parsed at all, and both resolvers rejected anything not live
(YouTube `isLive` required, Facebook `live_status === LIVE` required).

Now live AND recorded video mirror on both platforms:
- Facebook `/reel/{id}/`, `/reels/{id}/`, share/r, watch, videos links;
  Graph `source` accepted for live/reel/video/ended-live, with a
  public-page `playable_url` fallback for a public reel the connected
  token cannot read.
- YouTube watch/live/shorts/youtu.be; HLS manifest, else best muxed
  (audio+video) format <=1080p, never silent adaptive formats.
- Direct .mp4/.webm/.mov/.m4v file links too.
- Resolve result carries `live`: live rides the live edge/reconnects;
  recorded reel/video/shorts starts at the beginning and loops
  (ExoPlayer REPEAT_MODE_ONE) until Hide — it never ends the mirror
  or flips Show back on.
- UI says "Mirror live / video" and that video loops until Hide.

Phone proof still needed when APK is authorised: FAISAL's reel link,
a YouTube shorts/video, FB video, loop restart with audio, Hide.

## YouTube public live said "not public" (2026-12-15 night)

FAISAL: YouTube live public with 200 watching, app said it is not
public. Cause: the first player client context got YouTube's
"Sign in to confirm you're not a bot" refusal, the resolver broke
the client loop on any "sign in" reason, and reported it as a
privacy refusal. Fix: only explicit private/removed stops the loop;
sign-in/bot/age/members refusals try the next client (now IOS,
ANDROID, ANDROID_VR, TVHTML5, MWEB, WEB), then fall back to the
public watch/live page's embedded HLS manifest. The final message
only says "private" for an actual private refusal; a bot check that
defeats every road says so plainly instead of blaming privacy.

## Black screen, "jud raha hai" (2026-12-16, FAISAL's YouTube live link)

FAISAL tested 1.0.53 with an official Windies YouTube live
(`youtube.com/live/hL1z0SplqKg`): black frame, "Mirror jud raha hai"
chip, red alert message overlapping the chip, and the left-rail
"Source audio" label wrapped/clipped with a red mic-off icon.

Causes found in code, all fixed:
- The player fetched segments under ExoPlayer's default identity,
  while the resolver obtained the manifest as a named YouTube client
  (iOS/Android/…). Segment requests under a mismatched identity can
  be refused. The resolver now returns that client's User-Agent and
  it is plumbed through CameraStudio → LiveStudioView → MirrorPlayer's
  HTTP data source (cross-protocol redirects allowed, 15 s timeouts).
- A geo-blocked official live was not reported: the resolver kept
  chasing clients/page manifest and the player sat black. A country
  refusal now stops resolution with "Ye live is mulk mein available
  nahi hai", and a player 401/403 says the source refused this phone
  (geo/account) instead of endless "jud raha hai".
- Track cap was 1920x1080, which excludes a portrait reel/shorts/
  phone live's only video track (1080x1920) — audio-only, black.
  Cap is now 1920x1920. Ready with no selected video track now
  reports plainly and retries instead of silent black.
- Mirror mic tool: volume icon + "Source" label, active gold, never
  mic-off/red (source audio is on, local mic muted by design).
  "Mirror jud raha hai" is guidance (blue info), not a red alert,
  and the dismiss-chip stack sits below any announcement message.

Phone proof still needed when APK is authorised: FAISAL's exact link
(if geo-blocked in Pakistan it must now say so plainly; if playable
it must show picture), a portrait reel/shorts, and the Source tool.

Web test with the exact resolver code (2026-12-16, FAISAL's link
youtube.com/live/hL1z0SplqKg): root cause was retired YouTube
client versions — IOS 19.45.4 / ANDROID 19.44.38 return HTTP 400
"Precondition check failed", so every client failed and only the
watch-page scrape resolved; its manifest/variant fetch 200 but
segments 403 (black screen, "jud raha hai"). ANDROID 20.10.38
(+ androidSdkVersion/os fields, now first) and IOS 20.10.4 fix it:
same code + same link now resolves in ~0.7s via the Android client
and the first segment fetches 200 with real video bytes. Client
versions will retire again — if mirror goes black, re-probe these
first. Phone proof still needed on the next authorised APK.

Web tests with FAISAL's links (2026-12-16, same resolver code):
- Facebook share/r reel (facebook.com/share/r/1EWzoRpidH, public
  Marvel reel): logged-out reel page carries NO playable_url/.mp4,
  so the public-page fallback found nothing and no-token resolve
  failed. The public embed plugin page
  (plugins/video.php?href=.../reel/{id}/) carries hd_src — scrape
  order is now known page HTML, then embed plugin, then page.
  Resolves with no token; 720x1280 + AAC, loops.
- YouTube VOD (youtu.be/wopFrCJjkbU, tape-ball final): ANDROID/IOS
  answer OK but adaptive-only (no HLS, no muxed format); other
  clients bot-check. Resolver now takes best H.264 ≤1080 video +
  best AAC audio as `audioUrl`, CameraStudio passes it through, and
  MirrorPlayer merges the tracks (MergingMediaSource). Adaptive
  googlevideo URLs 403 without a Range request; ExoPlayer's
  progressive source ranges, and range fetches verified 206 with
  real 1920x1080 frames + audio bytes.
Phone proof still needed on the next authorised APK: both links,
loop restart with audio, Hide.

## Frozen frame, WhatsApp-return crash, reconnect black, FB reel account error (2026-12-16, 1.0.54 phone test)

FAISAL mirrored the actual public YouTube live (not geo-blocked):
picture arrived, video did not move. Cause: YouTube live HLS
segments are 5 s (verified on his link's playlist) and the player
target offset was 4 s — playback parked inside the last published
segment, froze at the edge. Fix: target offset 10 s (min 7.5,
max 18), load-control buffers 15/30 s, landscape cap 1280x1920
(720p instead of 1080p60 beside the stream encoder; portrait
1080x1920 still fits).

WhatsApp return crash: mirror decoder kept rendering into the
destroyed SurfaceTexture while backgrounded (ad already ended for
this reason, mirror/replay were left), and JS remounted the whole
native view on foreground return, racing a second camera/decoder
against the wedged ones; MirrorPlayer.stop also released its
decoder via a posted runnable. Fix: surfaceDestroyed suspends the
mirror (params kept, resumes on surfaceChanged) and ends replay
when not streaming; JS skips the remount while a mirror is on;
player release is inline.

Source error -> reconnect -> black: retry released the player,
disconnecting the producer so the GL texture went black for the
whole reconnect. Fix: first two retries re-prepare in place on
the same decoder/surface, paused on the last frame; only a
never-shown or twice-failed player is released for a fresh build.

Facebook public reel said "account connect karen": page/embed
fetches carried the phone's mobile UA, which Facebook answers
with a login wall (no hd_src); reproduced with his share/r link
(no UA resolves, mobile UA fails, desktop UA 400s). Fix:
facebookexternalhit/1.1 identity on share-follow and embed/page
fetches — public reel resolves with no account, verified live.
