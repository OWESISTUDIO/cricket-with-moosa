# Android Recents swipe • 1.0.51

This section supersedes the 1.0.50 limits below. **Enable notifications and the Live stream notification channel** before starting the broadcast. Start while the app is visible. Check moving video and current sound on an independent device before removing the app task.

### Operation

- Home or Minimize keeps the full studio mounted. Use this for active scoring and graphics.
- When Android delivers the task removal callback, an already running foreground service can retain its native broadcast session. Removing the React screen does not by itself stop that session. The camera and selected audio can remain on after you swipe.
- Tap the **Background live** notification, or **Background stream · View or stop** after opening the app, to view the existing stream. The native monitor shows local preview and RTMP connection indications. It does not verify public playback or archive duration.
- Minimize closes only the monitor. **Stop sending → Stop** shuts down the local sender, recorder and camera. Check the destination separately. This control cannot run the studio's account-specific broadcast ending flow.
- If the service or live channel is unavailable when the task is removed, the app will stop rather than leave capture running without a visible control. If Android kills the process or the user explicitly stops the app, it cannot keep sending or silently restart the camera.

### Limits after a swipe

This preserves native transport, not the full React UI. Existing score graphics can stay at their last state. Remote orders, new scoreboard graphics, ad scheduling, replay bookkeeping, gallery exports, team signalling, YouTube status checks and signed Mirror URL renewal depend on the original React screen. They may stop when it is destroyed. A continuing native Mirror player can retry its current source URL. A new or expired source can still require a fresh studio session. Use Minimize to retain the full controls.

### Device tests before match use

1. Run a short private test on a spare destination. Note the broadcast ID, show a clock and clap. Verify sound, motion and sync using a second device.
2. Swipe the app from Recents while live. Check camera and mic indicators and notification. Wait 10 minutes without reopening. Check remote playback throughout and confirm the same ID.
3. Tap the notification twice. Confirm one preview, no second publisher. Minimize again, screen lock, unlock and open from the launcher. Try a network outage and recovery.
4. Confirm Stop sending twice, check notification and camera/mic indicators disappear. Verify the archive and start another innings. Repeat with notifications disabled. No unattended camera should remain after a swipe without a usable notification.
5. Repeat on OnePlus 9 with front and ultra-wide, mic off, a Mirror input and on mobile data. Test a full innings for heat, dropped frames and battery. Test remote score changes separately. A local timer is insufficient evidence.

### Changes from 1.0.50

- app.json sets 1.0.51 and Android versionCode 51.
- StudioHost.kt and LiveStudioView.kt separate the Expo presentation and event callbacks from the native camera and encoder session.
- LiveService.kt owns the active session and handles task removal, notification availability, a short teardown grace period and competing owners.
- AndroidManifest.xml and LiveMonitorActivity.kt declare task removal behavior and a non-exported monitor with a confirmed Stop action.
- LiveStudioModule.kt routes props to the active host only. BackgroundLiveControl.tsx and src/app/_layout.tsx expose monitor access from a new launcher session.
- BACKGROUND-LIVE.md records controls, limits and the phone checklist.

# Android background live • 1.0.50

Start live while the camera screen is visible. Wait for an actual moving picture at the destination. Tap **Minimize** or use Android Back from the main live view. Close an open panel first. Home also backgrounds the phone. Keep the live notification enabled to return. Use Stop → End match live to finish.

The local camera and microphone can remain active while minimized. The previous Mirror controls still determine which picture and sound are sent. Remember to end the broadcast when finished. Video ads are cleared when leaving the foreground to avoid leaving a frozen ad. This update does not add background ad playback.

### Limits

The stream is still owned by the mounted camera view. Keep the task in Recents. Swiping it away, closing the app, a process kill or Force stop can end the stream. A wake lock can increase battery use. It cannot override thermal shutdown, Android camera restrictions, interruptions by other camera apps, network failures or a platform ending a broadcast.

### Changes since 1.0.49

- app.json sets 1.0.50 and Android versionCode 50.
- src/camera/CameraStudio.tsx keeps the live route mounted on Back and changes the live button label to Minimize. Outside live, Back retains its previous behavior.
- modules/live-studio/index.ts and LiveStudioModule.kt request moving the task to the background on Android's main queue after foreground service startup. A failed request leaves the camera screen open.
- LiveService.kt and the module AndroidManifest.xml add a timed partial wake lock renewed while the foreground service runs, with cleanup on destruction or startup failure. A notification returns to the app.
- tests/backgroundLive.test.ts covers the JS bridge with simulated native responses. These tests do not start Android or transmit video.

### OnePlus 9 device checks

1. Check an independent viewer before and after each step. Verify moving video and fresh sound, not only the LIVE timer.
2. Minimize for five minutes, use another app, return from the live notification and verify the same broadcast ID. Repeat with the hardware Back gesture and Home.
3. Lock the screen for 20 minutes. Repeat with Mirror, Camera 2 and a video ad. Check that the ad clears and normal video returns.
4. Change network and recover. Repeat for a full innings. Monitor temperature, battery, audio sync and archived duration.
5. End the stream and check that the notification disappears. Start the second innings and repeat the tests on both platforms.

Android prebuild succeeded. The Gradle wrapper could not download Gradle 9.4.1 in this environment. The changed native code needs release compilation and real phone tests.
