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
