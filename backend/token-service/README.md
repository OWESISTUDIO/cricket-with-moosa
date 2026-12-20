# Token service — Facebook/YouTube sign-in expire na ho

Not deployed yet. App config `TOKEN_SERVICE.url` is empty, so current
behaviour is unchanged until this is deployed and the URL is set.

## Sachai (provider rules)
- Access token khud hamesha short hota hai (Facebook 1-2 ghante, Google ~1
  ghanta). Goal ye hai ke scorer ko dobara sign-in na karna pare.
- Facebook: short login ko server par app secret se ~60-day user token mein
  exchange karo, phir Pages parho — Page token ki koi expiry date nahi hoti.
  Profile token ~60 din ka hota hai; profile ke liye kabhi expire na hone
  wala token Meta nahi deta. Doosra rasta: Facebook Login for Business
  configuration ko "System-user access token, never expires" par banao
  (Meta dashboard) — Page assets ke liye woh bhi expire nahi hota.
- YouTube: Google sign-in se serverAuthCode lo, server par client secret se
  refresh token mein exchange karke encrypted store karo; access token
  khamoshi se banta rahega. Phone par bhi Google silent refresh karta hai;
  server wala rasta uska backup hai.
- Koi token kabhi "kabhi khatam nahi" guarantee nahi: password change,
  permission wapis lena, Page role khatam, ya app remove karne se token
  invalid ho sakta hai. Tab ek reconnect lagega — match ke beech nahi,
  kyunke live stream address se chalta rehta hai.

## Deploy (FAISAL ke accounts, secrets sirf server par)
1. Cloudflare account -> Workers. `wrangler deploy` is folder se.
2. Secrets: `wrangler secret put META_APP_SECRET` (Meta app dashboard),
   `GOOGLE_CLIENT_SECRET` (Google Cloud web client),
   `TOKEN_ENCRYPTION_KEY` (base64 mein 32 random bytes).
3. Deploy URL `src/accounts/config.ts` mein `TOKEN_SERVICE.url` par lagao.
4. Facebook aur YouTube ek dafa reconnect karo (purane short token khud
   long-lived nahi bante). Page par "sign-in expire nahi hoga" dikhega.
5. Public scale se pehle: edge rate-limit + Play Integrity check lagao,
   taake koi aur is endpoint ko apne token exchange ke liye istemal na kare.
   (Worker ke andar per-IP rate-limit brake lag chuka hai, aur provider
   calls mein secret/token POST body mein jate hain, URL query mein kabhi
   nahi — lekin ye edge limit ka badal nahi hai.)

## Privacy note
- Facebook: short token sirf exchange ke liye aata hai, server par store
  nahi hota; Page/profile token phone ko wapis jata hai.
- YouTube: refresh token sirf AES-GCM encrypted store hota hai, device
  secret se bandha hua; disconnect par revoke + delete.
- Koi token/code log nahi hota. Deploy se pehle privacy page par is
  service ka zikr lazmi add karo (abhi page kehta hai koi account server
  nahi hai — deploy ke sath wo line badalni hogi).

Secrets kabhi app/repo/chat mein nahi. Token kabhi log nahi hote.
