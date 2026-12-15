# Cricket with Moosa 1.0.45 · Joining scorer

Install the same build on all phones. QR and typed join codes share the same scorer. Older cameras may omit graphic, sound, ticker, logo and angle feedback. The link indicator reflects the camera control session. Only the actual stream can establish what viewers received.

## Changes from the supplied 1.0.44 source

| File | Reason |
| --- | --- |
| app.json | Version 1.0.45, Android code 45 |
| src/app/remote/[code].tsx | Remove duplicate score, status and polling. Reset the desk on a new join. |
| src/scoring/ScoreHeader.tsx | Compact spacing for remote scoring only. |
| src/team/BroadcastControls.tsx | Optional compact graphics pills. |
| src/team/RemoteDesk.tsx | Scoring controls, ad selection then Show, corner logo, poll, cameras, ticker and settings sheets. Contextual stop and hide actions. One refresh loop with pending and timeout feedback. |
| src/team/displayState.ts | Match requested changes to the reported camera state. |
| src/team/protocol.ts | Validate and encrypt returned state. Carry graphics sound to the camera and distinguish repeat graphic taps from repeated transport messages. |
| src/team/host.ts | Use main camera reports, expire remote catalogs after 60 seconds and explain when an ad, replay or break hides the requested graphic. |
| src/team/localReplay.ts | Share current owner camera state by match. |
| src/camera/CameraStudio.tsx | Publish state from the main camera only, apply sound and ignore repeated graphic stamps. |
| tests/displayState.test.ts | Offline signed control and encrypted report round trips, stale state, selective hide and transport checks. |
| tests/replayTriggers.test.ts | Check the new scorer error and pending-command handling. |
| tests/replayPass43c.test.ts | Check that changing join resets the new desk. |

## Phone checklist

1. Owner uses Stream + score and opens the main camera. Join by QR, then repeat by code. Verify that owner connection and camera report are separate. Check portrait layout and large text.
2. Score a ball. Try undo, strike, extras, out and replacement player. Verify scorer, owner, and a separate viewer agree.
3. Show each available graphic, tap again to hide, then repeat. Close one on the owner and wait 30 seconds. Check that it stays closed.
4. Add an image and video on the camera. Select without showing, then Show. Close the sheet, score a wicket, stop the ad and replay twice. Check that the original play was recorded without the ad. Repeat with break and skip replay.
5. Show a logo and ticker together. Hide each separately. Try sound, end-of-over, highlights, tournament scores, standard and custom polls, and End poll.
6. Try Score only with a separate main camera. Add Camera 2 on the same Wi-Fi, check the sponsor list stays on the main camera and switch angles. Test disconnection and reconnect.
7. Compare the main camera preview and an independent viewer. Test app switching, network loss and a second innings stream before relying on this build in a match.

The sponsor list uses names and media types. No thumbnails are transmitted. A small scroll may be needed for long overs, player selection, additional active items and large fonts. Tests using synthetic data do not establish device or YouTube delivery.
