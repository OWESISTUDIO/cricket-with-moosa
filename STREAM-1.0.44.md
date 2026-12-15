# Cricket with Moosa 1.0.44 · Android live reliability

Based on the previous full UI/UX source. Build a new Android app from this source. Version code 44. An OTA JavaScript update alone cannot install the native changes. Use the same build on linked phones.

## What changed

- src/camera/CameraStudio.tsx — Repeated live attempts get fresh RTMP clients and encoder headers. Stop locks the match while the previous account broadcast is being rebuilt and ended. An older end cannot clear a different saved session. The current camera screen retains the most recent YouTube link in Settings after Stop. Copy the link before leaving the camera. It does not prove that an archive exists.
- src/accounts/ingest.ts — For the local signed-in YouTube account, resolve the current broadcast's bound stream and verify both life cycle and ingest health. Poll approximately every 15 seconds. Network, access or quota failures are unverified. On a YouTube-only session with persistent confirmed inactive input, the foreground camera attempts one fresh connection to the same address after at least 30 seconds. It can try again after recovery. A simultaneous Facebook stream is left running. An ended broadcast needs a new live.
- modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt — End the video ad on surface loss and clear it on Android backgrounding. Check playback progress, release a stuck ad and request a key frame on return or connection. The break slate remains intentional. A surface switch can cause a picture gap. No promise of uninterrupted Android background capture.
- CleanTapFilter.kt and CleanRecorder.kt in the same directory — Track submitted frames separately from written MP4 video samples. Only report REC after written samples. Distinguish no camera input, EGL failure and no codec output. A failed zero-frame piece enables a smaller recording profile on retry, up to 960×540 at 30 fps. Do not switch the main lens solely because an encoder with input produced no output. A new camera view resets this fallback. The clean tap still precedes ads and graphics.
- app.json — Version and Android build number. tests/youtubeIngest.test.ts covers publication states and current stream binding. replayPass30a, replayPass31a and replayPass31c track the additional guarded reattachment and Stop lock.

## Why there was a risk

RootEncoder 2.8.1 disconnects asynchronously. A full disconnect clears H.264 configuration in the RTMP packetizer. Camera2Base can keep the video encoder running during record-only operation and request only an IDR on a new stream. The app previously reused this pipeline and promoted RTMP connection success to LIVE without checking the broadcast. This is a code-level failure path. No historic ingestion logs or private channel data were available for the reported 29:35 or 44-second sessions.

## Match se pehle test

1. YouTube account mode aur unlisted test use karein. Key-only ya joined camera mein YT unverified aa sakta hai. Doosre phone par exact watch link check karein. YT LIVE ke liye YouTube ka broadcast live aur input active, health good ya ok honi chahiye. Viewer count akela kaafi nahi.
2. OnePlus par front, phir working ultra-wide test karein. Mic OFF, replay ON. REC ka intezar karein. Stopwatch aur hand signal dikhayein. Sponsor ad aur graphic ke dauran signal repeat karein, phir replay teen dafa. Clean video mein signal hona chahiye.
3. Video ad ke dauran YouTube par 10 seconds ke liye jayein aur wapas aayein. Ad end ho, live camera move kare, mic state same ho. Doosre phone par motion aur audio verify karein. Phir break slate ko 10 minutes chala kar hata dein.
4. Stop, confirmation ka intezar, pehla URL save. Usi match par fresh Go Live karein. Doosra URL alag ho. 44 seconds, 2 minutes, 10 minutes aur 30 minutes par moving signal doosre phone se dekhein. Stop ke baad Studio mein dono IDs, visibility, processing aur durations check karein.
5. Same test 2 hours, network OFF/ON, phir next day repeat karein. Resume sirf existing open broadcast ke liye. Naya link chahiye to new live choose karein. Test ke liye main lens kisi working device par check karein.
6. Agar YT no input, YT ended, poor feed ya unverified rahe to match ko confirmed live na samjhein. Exact video ID, device, camera lens, time, Studio health, privacy aur app warning note karein. Stream key ya access token share na karein.

Also see UI-UX-CHANGES.md and REPLAY-ONEPLUS.md for earlier work.
