# YouTube aur Facebook connect (bina stream key) — setup guide

Maqsad: app mein "YouTube se connect karein" / "Facebook se connect karein" dabayein, login karein,
aur app khud live broadcast bana kar shuru kar de — Prism Live / Streamlabs ki tarah.

Is ke liye do developer app banane hain, **aap ke apne accounts par** (Google aur Meta). Yeh muft
hain. Code main likhunga; aap ko sirf neeche wali cheezein bana kar mujhe 2–3 IDs deni hain.

> Ahem: jab tak Google aur Meta in apps ko review nahi karte, sirf woh log connect kar sakenge jinke
> email/account aap "test users" mein daalenge. Aam logon ke liye review zaroori hai (aam tor par
> 1–4 hafte). Apne match ke liye test user hi kaafi hai.

---

## 1. YouTube (Google Cloud)

1. https://console.cloud.google.com par jayein → naya project: `cricket-with-moosa`.
2. **APIs & Services → Library** → "YouTube Data API v3" → **Enable**.
3. **OAuth consent screen**:
   - User type: **External**
   - App name: Cricket with Moosa, support email: aap ka email
   - Scopes: `.../auth/youtube` (live broadcast banane ke liye zaroori)
   - **Test users**: apna (aur scorer ka) Gmail daalein
4. **Credentials → Create credentials → OAuth client ID**:
   - Type **Android**: package `com.owesistudio.cricketwithmoosa`, aur SHA-1 (main aap ko de dunga — release key se)
   - Type **Web application** bhi ek: web version ke liye (redirect URL main dunga)
5. Mujhe dein: **Android client ID** aur **Web client ID** (yeh secret nahi hote).

YouTube channel par ek dafa live streaming on karni hoti hai (studio.youtube.com → Go live). Pehli
dafa on karne mein **24 ghante** lag sakte hain — isay pehle se kar lein.

App kya karegi: login → `liveBroadcasts.insert` (title: "Team A vs Team B") → `liveStreams.insert`
→ `bind` → stream address khud mil jata hai → camera wahan bhejti hai → `transition` se "live".

## 2. Facebook (Meta for Developers)

1. https://developers.facebook.com → **My Apps → Create App** → type: Business (ya "Other").
2. **Facebook Login for Business** add karein.
3. Permissions (Live Video API ke liye — Meta inhein waqt ke saath badalta hai, setup ke waqt check karein):
   - Page par live: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`
   - Camera phone par Facebook comments (FB Chat panel, stream mein NAHI jata): `pages_read_user_content` (comment likhne walon ke naam), `pages_manage_engagement` (Page ki taraf se reply). Yeh dono Login-for-Business configuration mein bhi add karne hain, phir Facebook reconnect karna hai — warna naam nahi aayenge aur reply refuse hoga (panel saaf bata dega).
   - Profile par live ka API Meta ne mehdood kar diya hai — **Page par live** hi pakka raasta hai.
4. **Roles → Testers**: apna Facebook account daalein.
5. Mujhe dein: **App ID** (secret nahi). App Secret kabhi app mein nahi jata.

App kya karegi: login → aap ke Pages ki list → Page chunein → `POST /{page-id}/live_videos`
(status LIVE_NOW) → `stream_url` khud mil jata hai → camera wahan bhejti hai.

## 3. Jab tak yeh tayyar nahi

Stream key wala raasta "Advanced" mein rahega aur bilkul kaam karta rahega.

## 4. Mehfooz rakhna

Login ke tokens phone ke secure storage mein rakhe jayenge (doosri apps nahi parh saktin). Koi
password ya secret app ke code mein nahi hoga.

## Status (19 Nov 2026)

- Google Cloud project "cricket-with-moosa" and Meta app "Cricket with Moosa" (App ID 1442839851358172) are set up, both in **testing** mode. Public IDs live in `src/accounts/config.ts`.
- In the app: camera, then **Jagah**. For each of YouTube and Facebook choose *Band*, *Account se* (connect once, no stream key) or *Stream key* (with a link to where the key is).
- Facebook Login for Business: create a configuration (User access token; publish_video, pages_manage_posts, pages_manage_engagement, pages_read_engagement, pages_read_user_content, pages_show_list, public_profile) and put its ID in `META.configId`. Until then the classic scope list is sent.
- Redirect for Facebook: `fb1442839851358172://authorize` (registered as an app scheme).
- Next APK needs `npx expo prebuild` first (new native modules: Google sign-in, secure store).
- Open for everyone needs the website + privacy policy, then Google verification and Meta business verification + App Review (about 1 to 6 weeks).

## 5. Sign-in expire na ho (token service)

Access token khud hamesha short hota hai; scorer ko dobara sign-in na karna
pare, ye asal goal hai. Is ke liye `backend/token-service/` tayyar hai
(deploy + secrets + `TOKEN_SERVICE.url` lagana baqi hai; guide us folder ke
README mein hai). Facebook Page token phir expire nahi hoga, profile ~60 din;
YouTube access token khamoshi se banta rahega. Meta ka doosra rasta:
Login-for-Business configuration "System-user access token, never expires".
Password change / permission wapis / Page role khatam par ek reconnect phir
bhi lagega — ye provider ka rule hai, app ka bug nahi.

## 6. Facebook: koi bhi connect kar sake — plan aur requirements (2026-12-19)

### Sachai pehle

- Code tayyar hai: Meta App ID aur Login-for-Business `configId` app mein
  hain, redirect `fb1442839851358172://authorize` registered hai, Page/profile
  list, live create/end, comments/reply aur disconnect/revoke wired hain.
- **Abhi koi bhi public user connect nahi kar sakta.** Meta app testing /
  Standard Access par hai: sirf app/business role walay (admin/developer/
  tester) permissions de sakte hain. Public ke liye Advanced Access chahiye.
- "Connect ho gaya" aur "live chalega" alag cheezein hain. Meta ki live
  eligibility phir bhi lagegi: Facebook account kam az kam **60 din** purana,
  Page ya professional-mode profile ke kam az kam **100 followers**, aur Page
  par content banane ki Facebook/task access. Restriction/policy block ho to
  connect ke baad bhi live refuse ho sakta hai.
- Recommended route **Page-first** hai. Profile live `publish_video` se hai
  aur Meta use zyada mehdood rakhta hai; Page route tournament/organizer ke
  liye pakka aur review mein saaf hai. Profile rakhen to usay alag permission
  aur screencast ke sath review karwana hoga.

### FAISAL / business se chahiye

1. Meta Business Portfolio jo app ko own/claim kare, aur **Business
   Verification**. Legal business name/address aur verification documents
   (registration/tax/bank/utility jaisay Meta mange) bilkul match karne
   chahiye; business email/phone par verification code bhi ayega.
2. Public support email, app icon, category, aur live public URLs:
   privacy policy, terms aur data-deletion instructions. App ke andar text
   tayyar hai; publish shuda pages ko Meta dashboard mein lagana aur review
   se pehle khud khol kar check karna hai.
3. Review test ke liye ek asal Facebook account (60+ din) aur Page
   (100+ followers) jahan reviewer ko live create, comments/reply aur end
   dikhaya ja sake. Screencast ke liye phone par poora flow chalana hoga.
4. Faisla: profile live public route mein rakhna hai ya Page-only karna hai.
   Kam permissions = asaan review. Chat names/reply bhi chahiye hon to woh
   permissions bhi review mein jayengi; na chahiye hon to pehle code/config
   se hata kar scope chhota karen.

### Meta dashboard mein karna hai

1. App ko verified business portfolio se connect/claim karen; Basic Settings
   mukammal karen (icon, privacy, terms, data deletion, contact, category).
2. Android platform mein package `com.owesistudio.cricketwithmoosa` aur release
   key hash confirm karen. Login-for-Business configuration mein valid
   redirect `fb1442839851358172://authorize` confirm karen.
3. Configuration ke permissions code ke exact scopes se match karen:
   `public_profile`, `publish_video` (profile), `pages_show_list`,
   `pages_read_engagement`, `pages_read_user_content`, `pages_manage_posts`,
   `pages_manage_engagement`. Khaas tor par `pages_read_user_content` aur
   `pages_manage_engagement` configuration mein add karke reconnect test
   karna baqi hai — warna commenter names/replies refuse honge.
4. **Live Video API feature** aur har permission ke liye Advanced Access
   App Review submit karen. Har permission/feature ke liye alag usage
   description aur screencast: logged-out se Facebook login, permission
   grant, Page/profile choose, live create, comments/reply (agar manga hai),
   aur live end. Submit se pehle har permission ki kam az kam ek successful
   API call pichhle 30 din mein honi chahiye.
5. Data-handling sawalon ke jawab dein, reviewer instructions/test access
   dein, approval ke baad app ko **Live mode** mein switch karen. Baad mein
   annual Data Use Checkup aur permission/config badalne par re-review ka
   khayal rakhen.

### Token / dobara sign-in

- Aaj token service deploy nahi hai, is liye Facebook sign-in 1–2 ghante ka
  hai. Public launch se pehle `backend/token-service/` deploy karna hoga:
  Meta App Secret sirf server par, short login wahan long-lived mein badle,
  Page token phir expiry date ke baghair. Profile token phir bhi ~60 din.
- Deploy se pehle privacy page update lazmi hai: aaj woh kehta hai token
  hamare server par nahi jata; service lagte hi ye jumla ghalat ho jayega.
- Password change, permission wapis lena, ya Page role khatam honay par ek
  reconnect phir bhi lagega — ye Meta ka rule hai.

### Launch se pehle proof

Ek aisay Facebook account se test karen jiska app/business mein **koi role
na ho**: connect, Page choose, live, comments/reply, end, disconnect/revoke,
dobara connect. Sath declined permission, 100-follower se kam Page, Page
role na hona, aur token expiry ke baad reconnect bhi check karen. Ye proof
na ho to "koi bhi connect kar sakta hai" nahi kehna.


## 7. Normal Facebook sign-in kam az kam 7 din (2026-12-21)

Root cause: normal Connect browser (implicit) login tha, aur Meta us
token ko 1-2 ghante mein khatam kar deta hai. Long sign-in (app secret)
alag step tha. Fix code mein hai: normal Connect ab pehle **native
Facebook SDK** use karta hai — Meta wahan ~60 din ka user token deta
hai aur Page token ki expiry date nahi hoti, secret ki zaroorat nahi.
7 din se kam wala token kabhi long-lived stamp nahi hota
(`isFacebookLongLivedExpiry`, tests pinned).

Client token lag gaya hai (FAISAL ne 2026-12-21 ko diya): dono jagah —
`src/accounts/config.ts` mein `META.clientToken` (runtime) aur
`app.json` ke `react-native-fbsdk-next` plugin mein `clientToken`
(native manifest/plist) — aur test pin hai ke dono hamesha ek hi rahen.
Ye app secret NAHI hai — ye public mobile-client identifier hai jo har
APK ke andar jata hai.

Baqi steps:
2. App settings -> Basic -> Android platform: package
   `com.owesistudio.cricketwithmoosa` aur release **key hash**
   `3qqUvRVFAq1AD0GthkqiMMvG/dk=` confirm/add karna hai.
3. Phir naya APK (FAISAL ke kehne par) -> Facebook Remove -> Connect
   ek dafa. Settings/Live setup mein "sign-in ~60 din baqi" /
   Page par "expire nahi hoga" dikhna chahiye — yehi phone proof hai.
