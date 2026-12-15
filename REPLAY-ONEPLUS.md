# Cricket with Moosa • Android replay patch

Base `main` at `c76ce281cf39edfd7d9c6e4e7020091e58f32729`, version 1.0.43 (43). Version aur signing settings change nahi ki. Is source se fresh native Android build banayein. Purani APK mein sirf JavaScript update karne se Kotlin fixes nahi aayengi.

## Error kahan se aaya

1.0.43 mein preview dikhna sirf camera ki tasdeeq hai. Broadcast ke encoded frames jaan boojh kar local MP4 mein nahi jaate. Clean recorder pehle camera texture leta hai aur doosre encoder se MP4 banata hai. Is liye ad ke waqt bhi ground record ho sakta hai.

Exact "no recording" cutAndPlay mein history khaali hone par aata tha. File missing ya zero bytes ho to woh history mein add nahi hoti. Video samples parhe na ja sakein to woh list se nikal jaati hai. Is stage par player abhi chala hi nahi. Purane error ne original encoder ya file error kho diya. OnePlus ke us run ke logs ya MP4 available nahi thay, is liye device par pehli failure abhi confirm nahi hai.

Preview ka EGL config MediaCodec ke liye recordable hona guaranteed nahi. Code Java wrapper identity se GL context compare karta tha. Ek hi native context ke naye wrappers par recording window baar baar ban sakti thi. Mic ka format milte hi track add hota tha, chahe audio ka koi packet na ho. Muxer stop ki exception bhi ignore hoti thi. Joined Camera 1 par live se pehle recording disable thi. RootEncoder 2.8.1 mein preview se pehle switchCamera(id) sirf ID select karta hai.

## Badli hui files

Native files ka folder `modules/live-studio/android/src/main/java/expo/modules/livestudio/` hai.

| File | Wajah |
|---|---|
| CleanTapFilter.kt | Camera ka texture broadcast graphics se pehle liya. Recordable shared EGL context aur reusable window lagayi. Failed GL stage ka error rakha. |
| GradeFilterRender.kt | Same native GL context ke wrappers ko barabar samajh kar resources release kiye. |
| GradeSaturationFilter.kt | Purani unused file hatayi. Saturation combined shader mein pehle se hai. |
| CleanRecorder.kt | AAC samples aane par audio track add kiya. Video-only close, buffer offset, actual video writes aur MP4 finalize error handle kiye. |
| LiveStudioView.kt | Recorder start aur stop ke darmiyan race kam ki. Early tap par pehle frames ke liye bounded wait, saved moment ka repeat, specific diagnostics aur playback par live graphic layer hide ki. Public ID se preview start, physical camera ko uske parent se pin, null se unpin aur logical zoom fallback lagaya. |
| ReplayTiming.kt | Waqt ke hisaab se piece chunta hai. Score tap ke aage available footage rakhta hai. |
| Highlights.kt | Replay cut mein usi piece ka video format aur event ke qareeb likha hua sample lazmi hai. Normal highlights ka multi-piece fallback alag rakha. |
| src/camera/CameraStudio.tsx | Joined Camera 1 par owner setting milte hi auto-record, mic permission alag, old file ke late event ka guard, clear errors aur replay badge remove kiya. |
| src/team/BroadcastControls.tsx | Instant replay OFF ki guidance ko remote panel par info colour diya. |
| tests/cleanReplayTimeline.test.ts | Ultra-wide fallback aur event ke end ka check update kiya. |
| tests/replayPass25a.test.ts | Player stage aur finalize exception ka check update kiya. |
| tests/replayPass27a.test.ts, tests/replayPass29a.test.ts | Physical ID clear karne ke liye null ka check. |
| tests/replayPass40a.test.ts, tests/replayPass44a.test.ts, tests/replayPass45a.test.ts | GL handle comparison ke checks. |
| tests/replayReliability.test.ts | Empty history diagnostics aur missing delivery ke checks. |
| tests/replayTriggers.test.ts | Remote camera par owner setting aane ka check. |
| tests/streamStability.test.ts | Repeat aur fallback mein doosri delivery na chalne ka check. |
| tests-manual/ReplayTimingCheck.kt | Android ke baghair Kotlin par repeat, gap, overlap, start aur end boundaries chalata hai. |
| REPLAY-ONEPLUS.md | Ye notes aur phone checklist. |

## OnePlus 9 par test

Owner par existing Pro access, Camera 1 aur ongoing match use karein. Joined Camera 1 owner ki setting ka intezar karta hai. Camera 2 feed-only hai. Local recordings storage leti hain. Test se pehle free space check karein.

1. Front camera, live OFF, Instant replay ON, mic OFF. Camera ke saamne stopwatch chala kar 12 seconds baad haath uthayein aur SIX score karein. Replay mein same stopwatch aur haath nazar aaye. File ki duration aur playback bhi check karein.
2. Usi SIX ko 5 baar dikhayein. Beech mein Skip, Hide aur phir Replay. Har dafa wohi play aaye. Phir doosri ball score karein aur naya moment check karein.
3. Camera khulte hi Replay try karein. Footage abhi bani hi na ho to specific reason aaye. Kuch seconds baad dobara test karein.
4. Sponsor video with sound ke darmiyan camera ke saamne wicket ka signal dein aur wicket score karein. Ad ke baad replay mein signal aaye. Ad ki awaaz, tasveer, bug, scoreboard aur ticker nahi aane chahiye. Image ad, scorecard graphic aur poll ke saath alag repeat karein. Entry/exit transitions alag hain.
5. Live ke saath bhi ye test karein. Doosre phone par broadcast check karein. Ad live par aaye, replay clean ho aur Skip ke baad normal scoreboard wapas aaye.
6. Mic ON, OFF aur ON karein. Android mic permission deny karke camera dobara kholen aur silent recording test karein. Permission wapas dene par camera reopen karein.
7. Ultra Wide 0.6x select karke app dobara kholen. Actual field of view check karein. Front → Ultra → Front ke baad har lens par nayi ball record aur replay karein. Healthy back main lens wala doosra phone bhi test karein. Toota hua sensor software se theek nahi hota.
8. Owner phone par Instant replay OFF karein. Nayi FOUR par prompt na aaye. Manual Replay par blue info aaye. ON kar ke live se pehle hi naya replay try karein. Joined camera aur scorer ke saath bhi yehi test karein.
9. Landscape split scoring aur portrait scoring dono se Replay aur Skip karein. Joining scorer se Replay, Hide, Replay bhejein. Camera 1 par actual video dekh kar confirm karein.
10. 49 se 50 aur zero par wicket score karein. Truck aur duck ki entry, hold aur exit mein sirf ek scoreboard aur ek THIS OVER ho. Is branch mein ScorePainter pehle hi image aur native bar mein se ek draw karta hai. Agar duplicate aaye to design name, orientation aur short screen recording note karein.
11. App background se wapas laayein, live stop karein aur camera khula rakhein. Nayi ball ka replay aur match end ke baad highlights check karein.

Agar failure ho to exact message, lens, mic, live state, event ka waqt aur last action note karein. USB debugging available ho to log capture ke liye ye command use kar sakte hain. Share karne se pehle stream keys aur personal data hata dein.

```sh
adb logcat -v time MoosaReplay:V MediaCodec:W MediaMuxer:W MPEG4Writer:W Camera2ApiManager:W '*:S'
```

## Checks aur limitations

TypeScript typecheck, offline Vitest, Expo lint, direct Kotlin/JVM compile aur ReplayTimingCheck chalaye. Kotlin compiler Android 36, RootEncoder 2.8.1, React Android 0.88.1 aur installed Expo core sources ke saath use hua. Gradle wrapper download network par fail hua. APK, physical camera, GPU, mic, live stream aur paired phones ka result is se establish nahi hota. Vitest mein bohat se native checks source text inspect karte hain. Public broker connection block hone ke baad offline test run mein TCP, WebSocket aur fetch disable thay.

Replay ke liye phone par saved footage chahiye. 1.0.43 ki pehle se empty files recover nahi hoti. Event ka reference scoring time hai. Encoder ke tail ke liye 500 ms tolerance hai. Missing moment ki jagah latest cricket footage dikhane se mana kiya hai. App ki in-memory history 200 finished pieces tak hai. Ek naya moment cut karne par active piece close aur restart hota hai, is liye zero-gap capture ki guarantee nahi. Usi saved moment ke repeat par active piece ko band karne ki zarurat nahi.
