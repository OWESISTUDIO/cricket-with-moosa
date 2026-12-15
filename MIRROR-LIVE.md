# Mirror live (FB ↔ YT, YT → YT, FB → FB) — 2026-12-15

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
  Facebook `oh`).
- `modules/live-studio/.../MirrorPlayer.kt` — ExoPlayer (media3 HLS/DASH),
  small buffer, ~4s live-edge target, stall/freeze watchdog, reconnect with
  backoff, Facebook progressive MP4 jumps to live edge once on READY.
- `src/camera/CameraStudio.tsx` — UI group, status chip
  (connecting / playing / reconnecting), Hide, guards so graphic/ad/replay/
  break orders (local, remote scorer, end-of-over, break highlights) do not
  apply during mirror; whoosh/horn must not cut mirror audio.
- `tests/mirror.test.ts` — 13 tests (expiry, share link, ended live, …).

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
