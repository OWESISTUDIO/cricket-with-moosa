/**
 * Public OAuth client IDs for connecting YouTube and Facebook without stream keys. These are not
 * secrets (Google and Meta treat client IDs as public); no client secret ever lives in the app.
 * Both apps are in testing mode: only listed test users can connect until they are verified.
 */
export const GOOGLE = {
  androidClientId: '849339393601-jnalv5lrm3v7fof40uckonjtfbbnv8ve.apps.googleusercontent.com',
  webClientId: '849339393601-mn5tnddav0nv87t368vm01tv78i51v76.apps.googleusercontent.com',
  /** Create, start and end live broadcasts on the signed-in channel. */
  scopes: ['https://www.googleapis.com/auth/youtube'],
};

/** Facebook Graph API version, used by every Meta URL in the app — bump in one place when Meta retires it. */
export const META_GRAPH_VERSION = 'v22.0';

export const META = {
  appId: '1442839851358172',
  /**
   * Meta dashboard -> App settings -> Advanced -> Security -> Client token.
   * This is the public mobile-client identifier the native Facebook SDK
   * needs (it ships inside every APK); it is NOT the app secret. While it
   * is empty the app falls back to the browser login, whose token Meta
   * kills in 1-2 hours. With it, the NORMAL Connect button uses the
   * native Facebook SDK, whose user token lasts ~60 days and whose Page
   * tokens have no expiry date — no secret, no long-sign-in step
   * (FAISAL, 2026-12-21: normal sign-in at least 7 days).
   */
  clientToken: '35d3ec1965a2817a1f3ada44ec6a9cba',
  /**
   * Facebook Login for Business asks for permissions through a saved configuration. While it is
   * empty, the classic scope list is sent instead.
   */
  configId: '1699376455041152',
  // pages_read_user_content: comment author names on the camera screen's Facebook chat
  // panel. pages_manage_engagement: replying to those comments as the Page. NOTE: while
  // configId is set, Meta takes permissions from that saved Login-for-Business
  // configuration, not this list — the same two must be added there in the Meta
  // dashboard, then Facebook reconnected, or names/replies will be refused.
  scopes: ['public_profile', 'publish_video', 'pages_show_list', 'pages_read_engagement', 'pages_read_user_content', 'pages_manage_posts', 'pages_manage_engagement'],
  graph: `https://graph.facebook.com/${META_GRAPH_VERSION}`,
  /** Facebook login dialog, versioned the same way as the Graph API. */
  dialog: `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`,
};

/** Where a person finds their own stream key, for the stream-key route. */
/**
 * Our token service base URL (HTTPS, no trailing path). Empty until deployed:
 * Facebook then keeps the short login token and YouTube relies on Google's
 * silent on-device refresh. Set this only to a service we control — it
 * receives login tokens/codes. Secrets live on that server, never here.
 */
export const TOKEN_SERVICE = { url: '' };

export const KEY_PAGES = {
  youtube: 'https://studio.youtube.com/channel/UC/livestreaming',
  facebook: 'https://www.facebook.com/live/producer',
};
