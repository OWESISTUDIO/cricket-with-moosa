export type Ingest = 'checking' | 'live' | 'waiting' | 'inactive' | 'bad' | 'ended' | 'unknown';
type Broadcast = { status?: {lifeCycleStatus?: string}; contentDetails?: {boundStreamId?: string} };
type Stream = { status?: {streamStatus?: string; healthStatus?: {status?: string}} };

// RTMP accepted and YouTube publishing are independent. Always resolve the
// stream bound to THIS broadcast, never the channel's first live video.
//
// FAISAL, 2026-12-19: normal match live kept showing "YT unverified" even
// though it was sending/live as before. That label was our own ingest
// state, not Google app verification. The old rule was too strict: it
// demanded lifeCycleStatus=live AND streamStatus=active AND health
// good/ok on every 15-second API read. YouTube can report health=noData
// (or omit health/boundStreamId on a read) for a broadcast that is already
// live, and a quota/token/network failure also became "unknown". A live
// broadcast with an active bound stream is proof enough; only a definite
// bad health is a poor feed, and only inactive/ready input is no-input.
export async function checkIngest(id: string, token: string, signal: AbortSignal, request = fetch): Promise<Ingest> {
  const read = async <T>(resource: string, part: string, target: string): Promise<T | undefined> => {
    const response = await request('https://www.googleapis.com/youtube/v3/' + resource +
      '?part=' + part + '&id=' + encodeURIComponent(target), { signal, headers: {Authorization: 'Bearer ' + token} });
    if (!response.ok) throw new Error('YouTube status ' + response.status);
    const data = await response.json() as {items?: T[]};
    return data.items?.[0];
  };
  const broadcast = await read<Broadcast>('liveBroadcasts', 'status,contentDetails', id);
  const life = broadcast?.status?.lifeCycleStatus;
  if (life === 'complete' || life === 'revoked') return 'ended';
  if (!life) return 'unknown';
  const bound = broadcast?.contentDetails?.boundStreamId;
  // The broadcast itself being live is stronger proof than a bound-stream
  // field that a particular API read omitted.
  if (!bound) return life === 'live' ? 'live' : isWaitingLife(life) ? 'waiting' : 'unknown';
  const stream = await read<Stream>('liveStreams', 'status', bound);
  const status = stream?.status?.streamStatus;
  const health = stream?.status?.healthStatus?.status;
  if (status === 'inactive' || status === 'ready') return 'inactive';
  if (status === 'error') return 'bad';
  if (status !== 'active') return isWaitingLife(life) ? 'waiting' : 'unknown';
  if (health === 'bad') return 'bad';
  if (life !== 'live') return 'waiting';
  return 'live';
}

function isWaitingLife(life: string): boolean {
  return life === 'created' || life === 'ready' || life === 'testStarting' || life === 'testing' || life === 'liveStarting';
}

export const ingestLabel: Record<Ingest,string> = {
  checking: 'YT checking', live: 'YT LIVE', waiting: 'YT starting',
  inactive: 'YT no input', bad: 'YT poor feed', ended: 'YT ended', unknown: 'YT checking',
};

/**
 * A transient API-check failure must not erase a broadcast YouTube already
 * confirmed live. Definite states (no input, poor feed, starting, ended)
 * still replace it immediately.
 */
export function mergeIngest(previous: Ingest, checked: Ingest): Ingest {
  return previous === 'live' && (checked === 'unknown' || checked === 'checking') ? 'live' : checked;
}

export interface YouTubeUiState {
  /** Native RTMP destination reports connected/sending. */
  nativeLive: boolean;
  /** Account-created broadcast id; null for stream-key and joined-camera lives. */
  broadcastId: string | null;
  ingest: Ingest;
}

/**
 * What every camera surface should treat as live. A stream-key/joined live
 * has no broadcast id for this phone to probe, and an account live whose
 * status read is merely pending/unavailable is still sending over RTMP.
 * Neither is an "unverified" error. Definite YouTube states still stop the
 * UI claiming live: starting, no input, poor feed, or ended.
 */
export function youtubeUiLive({ nativeLive, broadcastId, ingest }: YouTubeUiState): boolean {
  if (!nativeLive) return false;
  if (!broadcastId) return true;
  return ingest === 'live' || ingest === 'checking' || ingest === 'unknown';
}

export function youtubeStatusLabel(state: YouTubeUiState): string {
  if (!state.nativeLive) return 'YT disconnected';
  if (!state.broadcastId) return 'YT sending';
  if (state.ingest === 'checking' || state.ingest === 'unknown') return 'YT sending';
  return ingestLabel[state.ingest];
}

// Long matches can outlive the Google session. Only retry authentication,
// never a quota failure, and never revive an abandoned transport.
export async function probeYouTube(
  id: string, getToken: (forceRefresh?: boolean) => Promise<string>,
  signal: AbortSignal, request = fetch,
): Promise<Ingest> {
  for (const force of [false, true]) {
    if (signal.aborted) return 'unknown';
    try {
      const token = await getToken(force);
      if (signal.aborted) return 'unknown';
      return await checkIngest(id, token, signal, request);
    } catch (error) {
      if (force || !(error instanceof Error) || error.message !== 'YouTube status 401') return 'unknown';
    }
  }
  return 'unknown';
}
