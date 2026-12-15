/** Why going live through a connected account did not work, said plainly to the scorer. */
export type AccountReason = 'signin' | 'expired' | 'not-enabled' | 'denied' | 'no-target' | 'network' | 'broadcast-ended' | 'pages' | 'quota' | 'blocked' | 'page-public' | 'other';

export class AccountError extends Error {
  constructor(
    readonly reason: AccountReason,
    detail = '',
  ) {
    super(detail || reason);
  }
}

/**
 * The last account problem in full (platform, reason, the service's own words), kept only in
 * memory for Settings → Madad, so a failed live can be understood later. The live screen itself
 * only ever shows the plain line below.
 */
let last: { at: number; text: string } | null = null;
export const lastAccountProblem = () => last;
export const noteProblem = (text: string) => {
  last = { at: Date.now(), text };
};

export function accountText(platform: 'YouTube' | 'Facebook', e: unknown): string {
  last = { at: Date.now(), text: `${platform}: ${e instanceof AccountError ? e.reason : 'error'} — ${e instanceof Error ? e.message : String(e)}` };
  const reason: AccountReason = e instanceof AccountError ? e.reason : e instanceof TypeError ? 'network' : 'other';
  switch (reason) {
    case 'signin':
      return `Could not connect ${platform}. Connect it again in Settings.`;
    case 'expired':
      return `${platform} sign-in has expired. Connect it again in Settings.`;
    case 'not-enabled':
      return platform === 'YouTube'
        ? 'Live is not on for this YouTube channel yet. Turn it on in YouTube Studio (takes up to 24 hours the first time), or use a stream key.'
        : 'Facebook does not allow live here. A profile needs to be 60 days old with 100 followers; try a Page.';
    case 'denied':
      return `${platform} did not give permission. Allow everything when you connect.`;
    case 'no-target':
      return 'Choose where to go live on Facebook (profile or Page) in Settings.';
    case 'network':
      return `Could not reach ${platform}. Check your internet and go live again.`;
    case 'broadcast-ended':
      return `The previous ${platform} broadcast has ended or is unavailable. Start a new live when ready.`;
    case 'quota':
      return `${platform} is limiting this account for a while (too many requests today). Wait some time, or use a stream key.`;
    case 'blocked':
      return 'Facebook has temporarily blocked this account from this action. Wait a while and try again, or use a stream key.';
    case 'page-public':
      return 'Facebook Page live is always public. Set Facebook audience to Public, or choose your profile for Friends / Only me.';
    case 'pages':
      return 'Facebook Pages could not be loaded. Check your connection or reconnect Facebook — only your profile is shown.';
    default:
      return `Could not start the ${platform} live. Try again, or use a stream key.`;
  }
}
