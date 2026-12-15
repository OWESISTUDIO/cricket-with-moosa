# Cricket with Moosa 1.0.46

Base main 9a2442e132f772b9d55ab45f5915ab7224147f07. Poll removal preserved. Use the same version on all phones.

## Files and reasons

- app.json increments Android build and app version.
- src/accounts/ingest.ts and src/camera/CameraStudio.tsx refresh rejected YouTube credentials once, discard stale status responses, warn on ended broadcasts, retain the clock during brief verification gaps, and honor a new transport with a reused URL. Key-only and joined-camera YouTube publication still require independent verification.
- src/live/sync.ts, src/store/matches.ts, src/team/host.ts, src/team/protocol.ts and src/team/useHelper.ts add a score revision to catch delayed ball and undo requests even after a same-count replacement. Older helpers still use counts.
- src/team/link.ts and src/team/replayReceipts.ts reuse the result of one replay tap when the answer is lost. A deliberate second tap gets its own ID.
- src/pro/trial.ts, src/pro/license.ts and src/app/pro.tsx check subscriptions, read back new trial records, verify server time, serialize updates, recheck expiration and avoid false success. A new trial can be delayed when a mirror is down. Public retained messages cannot guarantee permanent one-trial enforcement. A trusted persistent backend is still needed.
- tests/matches-save.test.ts, tests/replayReceipts.test.ts, tests/trialSync.test.ts and tests/youtubeIngest.test.ts cover the above failure cases using synthetic data.

## Phone checks

1. Test QR and code. Score, undo and replace a ball while a second scorer is behind. Reject the stale order. Rejoin and score again.
2. Start two separate YouTube broadcasts for the same match. Check distinct video IDs, live motion and archive duration on a second phone. Repeat with ads, background and return, airplane mode and a session over an hour.
3. Test front and ultra-wide, mic off, score a boundary during an ad, stop ad, replay twice, then Hide. Check clean play and timing on the viewer.
4. On a test device try trial, reinstall with the same signing key, expiration, offline start, one unavailable relay, paused account and paid Pro. Do not clear real match data.
5. Typecheck and offline tests do not verify Android hardware or real delivery. No Kotlin source changes in this patch.
