# Cricket with Moosa · UI and replay changes

Source based on local 54e0d66, app version 1.0.43 unchanged. Rebuild Android to include native changes. Use the same build on linked phones.

## Audit mapping

Items describe code changes and outstanding checks. No handset verification. The remote camera status is a periodic snapshot, not a receipt for an individual order. The original four-second camera timeout applies to stream-stop success, not replay errors.

1. **Live scoring aur match controls** — Vibration after acceptance and quick-tap feedback. (`src/app/match/[id].tsx`)

2. **Run keypad** — 5+ opens completed runs without a boundary. (`src/app/match/[id].tsx`)

3. **Wide aur no-ball** — Extras totals use the match rules. (`src/app/match/[id].tsx`)

4. **Openers aur Undo** — Start and Undo guard feedback. (`src/app/match/[id].tsx`)

5. **OBS link** — Share label matches the platform. (`src/app/match/[id].tsx`)

6. **Camera aur replay readiness** — Native frame and muxer indicator, not a guarantee of a playable file. (`src/app/camera/[id].tsx`)

7. **Replay error** — Last replay failure retained with Retry and Share details. (`src/app/camera/[id].tsx`)

8. **Replay controls** — Cancel preparation and queue replay while playing. (`src/app/camera/[id].tsx`)

9. **Score split** — Preview and Streaming labels replace false connection state. (`src/app/camera/[id].tsx`)

10. **Landscape split fit** — Header shortened. Verify short landscape on device. (`src/app/camera/[id].tsx`)

11. **Ultra-wide** — Native ultra-wide availability and zoom, lens change notice. (`src/app/camera/[id].tsx`)

12. **Truck aur duck** — Phone verification pending. No duplicate draw reproduced in the source review. (`src/app/camera/[id].tsx`)

13. **Graphics duration** — Graphic tiles explain the 10-second hold. (`src/app/camera/[id].tsx`)

14. **Camera permission aur missing match** — Settings, permission recheck and missing-match recovery. (`src/app/camera/[id].tsx`)

15. **Ball delete** — Confirmation inside shared save guard. (`src/app/edit/[id].tsx`)

16. **Run-out correction** — Select the dismissed batter from the pair before this ball. (`src/app/edit/[id].tsx`)

17. **Extra correction** — No-ball source and all-run or boundary choice. (`src/app/edit/[id].tsx`)

18. **Players draft** — Team switch blocked until changes saved. (`src/app/players/[id].tsx`)

19. **Player names** — Named audio and field labels. (`src/app/players/[id].tsx`)

20. **My Matches aur Everyone** — Everyone ignores the private search. (`src/app/matches.tsx`)

21. **Bulk delete** — Selection reset on filtering, visible items only and names in confirmation. (`src/app/matches.tsx`)

22. **Instant replay aur full recording** — Stopping full recording requires confirmation when turning replay off. (`src/app/settings.tsx`)

23. **Settings save aur Pro** — Save before sync, Pro guidance, camera status separate. (`src/app/settings.tsx`)

24. **Score bar size** — Bar height and overall scale labels clarified. (`src/app/settings.tsx`)

25. **Join Match** — Alphanumeric code wording. (`src/app/join.tsx`)

26. **Joining phone** — Invalid code no longer shows connecting. (`src/app/remote/[code].tsx`)

27. **Remote Replay aur Hide** — Order and camera status separated. Polled status can miss brief playback. (`src/app/remote/[code].tsx`)

28. **Owner controls** — Separate recording, locked, off and failure states. (`src/app/remote/[code].tsx`)

29. **Team edit aur player transfer** — Source and destination in one roster write. Career link remains separate. (`src/app/teams/new.tsx`)

30. **Team rename** — Warning before renaming. (`src/app/teams/new.tsx`)

31. **Team match history** — Scheduled label for future matches. (`src/app/teams/[id].tsx`)

32. **Voice clips** — Named clip and confirmation before deleting. (`src/app/voice.tsx`)

33. **Toss** — Manual toss winner alongside digital coin. (`src/app/toss/[id].tsx`)

34. **Playing squad** — Readable team header and save feedback. (`src/app/team-sheet/[id].tsx`)

35. **New match wizard** — Draft exit confirmation and exact minutes. (`src/app/new.tsx`)

36. **Public live score** — Earlier guidance and retry. (`src/app/live/[code].tsx`)

37. **Privacy information** — Live comments and sharing explanation corrected. (`src/app/privacy.tsx`)

38. **Pro aur feature list** — Design count from actual themes. (`src/app/pro.tsx`)

39. **Highlights sharing** — Button explicitly shares text. Video export remains separate. (`src/app/highlights/[id].tsx`)

40. **Highlights list** — Recording metadata label. File validity checked during use. (`src/app/highlights/index.tsx`)

41. **Saved videos** — Local feedback and plan quality estimate. (`src/app/videos.tsx`)

42. **Full scorecard** — Sharing before long match content. (`src/app/scorecard/[id].tsx`)

43. **Individual player** — Pass selected match to player card. (`src/app/player/[name].tsx`)

44. **Player stats card** — Scope player data and surface web sharing errors. (`src/app/player-card/[name].tsx`)

45. **My Teams** — Larger actions, persist before unpublishing, deletion failure feedback. (`src/app/teams.tsx`)

46. **Tournament aur series** — Reject duplicates and report logo failure separately. (`src/app/tournaments/new.tsx`)

47. **Tournament controls** — Identify incomplete fixtures and await visibility save. (`src/app/tournaments/[id].tsx`)

48. **My Tournaments** — Create shortcut with existing list. (`src/app/tournaments/index.tsx`)

49. **Monthly fixture poster** — All matches fallback and page number in share action. (`src/app/fixtures-poster/[id].tsx`)

50. **Scoreboard design** — Search styles and show load/save results. (`src/app/design.tsx`)

51. **Organizer Home** — Consistent push navigation. (`src/app/index.tsx`)

52. **Choose your role** — Invited role guidance and storage warning. (`src/app/role.tsx`)

53. **Today** — Refresh the day every 30 seconds. (`src/app/dashboard.tsx`)

54. **Future events** — Search and new-match shortcut. (`src/app/future.tsx`)

55. **Watch live** — Search and retry. (`src/app/viewer/index.tsx`)

56. **My Team** — Disable incomplete team code. (`src/app/viewer/team.tsx`)

57. **My stats card** — Case-insensitive matching and name guidance. (`src/app/viewer/card.tsx`)

58. **Public tournaments** — Search and separate followed pages. (`src/app/directory/index.tsx`)

59. **Public tournament detail** — Retry and last update time. (`src/app/directory/[code].tsx`)

60. **Player rankings** — Player/team and competition searches. (`src/app/stats.tsx`)

61. **Match poster** — Action-specific progress and web errors. (`src/app/poster/[id].tsx`)

62. **Tournament poster** — Missing tournament recovery and sharing feedback. (`src/app/tournament-poster/[id].tsx`)

63. **OBS overlay** — Transparent while connecting or waiting. (`src/app/overlay/[code].tsx`)

64. **Laptop live test** — Selectable command and copy fallback. (`src/app/test-live.tsx`)

65. **Facebook login return** — Transition message. Verify login cold start on device. (`src/app/authorize.tsx`)

66. **Launch aur error recovery** — Recovery asks to verify last score on owner phone. (`src/app/_layout.tsx`)

## Android checks

Follow REPLAY-ONEPLUS.md. Also check rapid score taps, scoring 5 and running 4, non-striker run-out, unsaved team switch, roster transfer after restart, filtered deletion on dummy matches, time 16:10, large text, dashboard rollover, public page retry and poster sharing.

## Changed files since 54e0d66

- `modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt`

- `modules/live-studio/index.ts`

- `src/accounts/plan.ts`

- `src/app/_layout.tsx`

- `src/app/authorize.tsx`

- `src/app/camera/[id].tsx`

- `src/app/dashboard.tsx`

- `src/app/design.tsx`

- `src/app/directory/[code].tsx`

- `src/app/directory/index.tsx`

- `src/app/edit/[id].tsx`

- `src/app/fixtures-poster/[id].tsx`

- `src/app/future.tsx`

- `src/app/highlights/[id].tsx`

- `src/app/highlights/index.tsx`

- `src/app/index.tsx`

- `src/app/join.tsx`

- `src/app/live/[code].tsx`

- `src/app/match/[id].tsx`

- `src/app/matches.tsx`

- `src/app/new.tsx`

- `src/app/overlay/[code].tsx`

- `src/app/player-card/[name].tsx`

- `src/app/player/[name].tsx`

- `src/app/players/[id].tsx`

- `src/app/poster/[id].tsx`

- `src/app/privacy.tsx`

- `src/app/pro.tsx`

- `src/app/remote/[code].tsx`

- `src/app/role.tsx`

- `src/app/scorecard/[id].tsx`

- `src/app/settings.tsx`

- `src/app/stats.tsx`

- `src/app/team-sheet/[id].tsx`

- `src/app/teams.tsx`

- `src/app/teams/[id].tsx`

- `src/app/teams/new.tsx`

- `src/app/test-live.tsx`

- `src/app/toss/[id].tsx`

- `src/app/tournament-poster/[id].tsx`

- `src/app/tournaments/[id].tsx`

- `src/app/tournaments/index.tsx`

- `src/app/tournaments/new.tsx`

- `src/app/videos.tsx`

- `src/app/viewer/card.tsx`

- `src/app/viewer/index.tsx`

- `src/app/viewer/team.tsx`

- `src/app/voice.tsx`

- `src/camera/CameraStudio.tsx`

- `src/camera/ScoringSplit.tsx`

- `src/design/DesignPicker.tsx`

- `src/design/defaultDesign.ts`

- `src/live/inputLimits.ts`

- `src/live/useDirectory.ts`

- `src/live/useLive.ts`

- `src/scoring/ScoringPanel.tsx`

- `src/store/matches.ts`

- `src/store/role.ts`

- `src/store/tournaments.ts`

- `src/team/BroadcastControls.tsx`

- `src/team/host.ts`

- `src/team/localReplay.ts`

- `src/team/protocol.ts`

- `src/team/teams.ts`

- `tests/remoteStoragePass38.test.ts`

- `tests/replayPass28c.test.ts`

- `tests/replayPass32c.test.ts`

- `tests/replayPass35c.test.ts`

- `tests/replayPass36a.test.ts`

- `tests/replayPass41c.test.ts`

- `tests/replayPass45c.test.ts`

- `tests/replayTriggers.test.ts`

- `tests/teams.test.ts`
